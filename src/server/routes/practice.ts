/**
 * 练习组路由（ARCHITECTURE 4.3.3）：建组 / 断点续练 / 组详情 / 结组 / 结果。
 */
import { Hono } from 'hono';
import { z } from 'zod';
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  MAX_WRONG_RETRY,
  QUESTION_TYPES,
  expandTypeFilter,
} from '../../shared/constants.ts';
import type { AttemptMode, QuestionType, SavedPracticeResult } from '../../shared/types.ts';
import { readJsonBody, requireUserId } from '../context.ts';
import type { AppEnv } from '../context.ts';
import * as attemptsDb from '../db/attempts.ts';
import * as favoritesDb from '../db/favorites.ts';
import * as practiceGroupsDb from '../db/practice-groups.ts';
import * as questionsDb from '../db/questions.ts';
import * as subjectsDb from '../db/subjects.ts';
import * as wrongBookDb from '../db/wrong-book.ts';
import { buildGroupResult } from '../lib/result.ts';
import type { PerQuestionOutcome } from '../lib/result.ts';
import { diffSeconds } from '../lib/time.ts';
import { requireSession } from '../middleware/auth.ts';
import { AppError } from '../middleware/error.ts';
import { ok } from '../respond.ts';
import { buildQuestionsPayload } from './questions.ts';

export const practiceRoutes = new Hono<AppEnv>();

practiceRoutes.use('*', requireSession);

const groupSchema = z.object({
  subjectId: z.enum(['autocontrol', 'english4']),
  type: z.string().optional(),
  mode: z.enum(['sequential', 'random', 'special', 'wrong', 'favorite']),
  passageId: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(MAX_PAGE_SIZE).optional(),
  questionId: z.string().min(1).optional(),
  excludeRecent: z.boolean().optional(),
});

function parseTypes(raw: string | undefined): QuestionType[] {
  if (!raw) return [];
  if (raw === 'reading') return expandTypeFilter('reading');
  if (!QUESTION_TYPES.includes(raw as QuestionType)) {
    throw new AppError('INVALID_INPUT', `type 非法：${raw}`);
  }
  return [raw as QuestionType];
}

/** POST /api/practice/groups —— 建组并一次性返回「组 + 篇章 + 题」 */
practiceRoutes.post('/groups', async (c) => {
  const userId = requireUserId(c);
  const body = groupSchema.parse(await readJsonBody(c));
  const types = parseTypes(body.type);
  const limit =
    body.limit ?? (body.mode === 'wrong' || body.mode === 'favorite' ? MAX_WRONG_RETRY : DEFAULT_PAGE_SIZE);
  const passageId = body.passageId ?? null;

  let questionIds: string[] = [];
  let origin: AttemptMode = 'practice';

  if (body.mode === 'wrong') {
    origin = 'wrong';
    if (body.questionId) {
      if (questionsDb.getRow(body.questionId)?.subject_id !== body.subjectId) {
        throw new AppError('INVALID_INPUT', '该科目中找不到此题');
      }
      questionIds = [body.questionId];
    } else {
      questionIds = wrongBookDb.listPendingIds(userId, limit, body.subjectId);
    }
  } else if (body.mode === 'favorite') {
    origin = 'practice';
    questionIds = favoritesDb.listIds(userId, limit, body.subjectId);
  } else {
    questionIds = questionsDb.pickPracticeIds({
      subjectId: body.subjectId,
      types,
      passageId,
      limit,
      mode: body.mode === 'random' ? 'random' : 'sequential',
      userId,
      excludeRecent: body.excludeRecent ?? true,
    });
  }

  if (questionIds.length === 0) {
    throw new AppError('INVALID_INPUT', '该条件下暂无题目');
  }

  const group = practiceGroupsDb.create({
    userId,
    subjectId: body.subjectId,
    type: types.length === 1 ? (types[0] as QuestionType) : null,
    mode: body.mode,
    passageId,
    origin,
    questionIds,
  });

  const payload = buildQuestionsPayload(questionIds);
  return ok(c, { group: practiceGroupsDb.toDTO(group), ...payload }, 201);
});

/** GET /api/practice/resume —— 最近一组和所有可继续的练习（按最近活动排序） */
practiceRoutes.get('/resume', (c) => {
  const userId = requireUserId(c);
  const groups = practiceGroupsDb.listUnfinished(userId).map(practiceGroupsDb.toDTO);
  return ok(c, { group: groups[0] ?? null, groups });
});

/** GET /api/practice/groups/:id —— 刷新/重回恢复 */
practiceRoutes.get('/groups/:id', (c) => {
  const userId = requireUserId(c);
  const id = c.req.param('id');
  const group = practiceGroupsDb.get(id, userId);
  if (!group) throw new AppError('NOT_FOUND', '题组不存在');

  const questionIds = practiceGroupsDb.parseQuestionIds(group);
  const payload = buildQuestionsPayload(questionIds);
  const results: Record<string, SavedPracticeResult> = {};
  for (const attempt of attemptsDb.listByGroup(group.id, userId)) {
    const question = questionsDb.getWithAnswer(attempt.question_id);
    if (!question) continue;
    results[question.id] = {
      userAnswer: attemptsDb.answerOf(attempt),
      correct: attempt.is_correct === 1,
      answer: question.answer,
      explanation: question.explanation,
      aiGenerated: question.aiGenerated,
      source: question.source,
    };
  }
  return ok(c, {
    results,
    group: practiceGroupsDb.toDTO(group),
    passages: payload.passages,
    questions: payload.questions,
    answeredQuestionIds: Object.keys(results),
  });
});

/** POST /api/practice/groups/:id/finish —— 结组 */
practiceRoutes.post('/groups/:id/finish', (c) => {
  const userId = requireUserId(c);
  const id = c.req.param('id');
  const group = practiceGroupsDb.get(id, userId);
  if (!group) throw new AppError('NOT_FOUND', '题组不存在');
  if (!group.finished_at) {
    practiceGroupsDb.finish(group.id);
  }
  const refreshed = practiceGroupsDb.get(id, userId) ?? group;
  return ok(c, {
    group: practiceGroupsDb.toDTO(refreshed),
    resultUrl: `/result?group=${refreshed.id}`,
  });
});

/** GET /api/practice/groups/:id/result —— 结果页数据（现算） */
practiceRoutes.get('/groups/:id/result', (c) => {
  const userId = requireUserId(c);
  const id = c.req.param('id');
  const group = practiceGroupsDb.get(id, userId);
  if (!group) throw new AppError('NOT_FOUND', '未找到该次练习记录');

  const questionIds = practiceGroupsDb.parseQuestionIds(group);
  const attemptRows = attemptsDb.listByGroup(group.id, userId);
  const attemptByQuestion = new Map(
    attemptRows.map((row) => [row.question_id, { userAnswer: attemptsDb.answerOf(row), isCorrect: row.is_correct === 1 }]),
  );

  const outcomes: PerQuestionOutcome[] = [];
  for (const questionId of questionIds) {
    const question = questionsDb.getWithAnswer(questionId);
    if (!question) continue;
    outcomes.push({
      question,
      attempt: attemptByQuestion.get(questionId) ?? null,
    });
  }

  const subject = subjectsDb.getById(group.subject_id);
  // 未结组的历史记录以最后一次作答为截止，反复看结果不会增加用时。
  const firstAnswer = attemptRows.find((row) => attemptsDb.answerOf(row).length > 0);
  const endAt = group.finished_at ?? attemptRows.at(-1)?.created_at;
  const result = buildGroupResult({
    groupId: group.id,
    subjectId: group.subject_id,
    subjectName: subject?.name ?? group.subject_id,
    total: outcomes.length,
    usedSec: firstAnswer && endAt ? diffSeconds(firstAnswer.created_at, endAt) : 0,
    outcomes,
  });
  if (group.type && group.mode !== 'wrong' && group.mode !== 'favorite') {
    result.nextPractice = {
      type: group.type,
      mode: group.mode,
      limit: Math.min(group.total, MAX_PAGE_SIZE),
    };
  }
  return ok(c, result);
});
