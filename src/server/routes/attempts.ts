/**
 * POST /api/attempts —— 单题判分（ARCHITECTURE 4.3.4 / 5.2）。
 *
 * 事务内顺序：读题（含 answer）→ grade → INSERT attempts → 错题机 upsert → 推进组计数。
 * 答案只在这里下发。
 */
import { Hono } from 'hono';
import { z } from 'zod';
import type { AttemptResult } from '../../shared/types.ts';
import { readJsonBody, requireUserId } from '../context.ts';
import type { AppEnv } from '../context.ts';
import * as attemptsDb from '../db/attempts.ts';
import { tx } from '../db/index.ts';
import * as practiceGroupsDb from '../db/practice-groups.ts';
import * as questionsDb from '../db/questions.ts';
import * as wrongBookDb from '../db/wrong-book.ts';
import { grade, normalizeAnswer } from '../lib/grading.ts';
import { nowIso } from '../lib/time.ts';
import { requireSession } from '../middleware/auth.ts';
import { AppError } from '../middleware/error.ts';
import { ok } from '../respond.ts';

export const attemptRoutes = new Hono<AppEnv>();

attemptRoutes.use('*', requireSession);

const attemptSchema = z.object({
  questionId: z.string().min(1),
  answer: z.union([z.array(z.string()), z.string()]).optional(),
  groupId: z.string().min(1).optional(),
  elapsedMs: z.number().int().min(0).max(24 * 60 * 60 * 1000).optional(),
});

attemptRoutes.post('/', async (c) => {
  const userId = requireUserId(c);
  const body = attemptSchema.parse(await readJsonBody(c));

  const question = questionsDb.getWithAnswer(body.questionId);
  if (!question) throw new AppError('NOT_FOUND', '题目不存在');

  const group = body.groupId ? practiceGroupsDb.get(body.groupId, userId) : null;
  if (body.groupId && !group) throw new AppError('NOT_FOUND', '题组不存在');
  if (group && group.finished_at) throw new AppError('CONFLICT', '该练习组已结组');
  const groupIndex = group ? practiceGroupsDb.parseQuestionIds(group).indexOf(question.id) : -1;
  if (group && groupIndex < 0) throw new AppError('INVALID_INPUT', '该题不在本组中');

  const userAnswer = normalizeAnswer(body.answer, question.type);
  const correct = grade(question, userAnswer);
  const at = nowIso();

  const result = tx((): AttemptResult => {
    if (group && practiceGroupsDb.answeredQuestionIds(group.id, userId).includes(question.id)) {
      throw new AppError('CONFLICT', '本题已提交，请刷新查看原作答');
    }
    attemptsDb.insert({
      userId,
      questionId: question.id,
      groupId: group?.id ?? null,
      examId: null,
      userAnswer,
      isCorrect: correct,
      mode: group?.origin === 'wrong' ? 'wrong' : 'practice',
      at,
    });

    let wrongRow;
    // 空答案（[]）仍然判错、attemp 照常落库（is_correct=0），但不算「答错」，不进错题本
    if (!correct && userAnswer.length > 0) {
      wrongRow = wrongBookDb.upsertWrong(userId, question.id, at);
    } else if (!correct) {
      wrongRow = wrongBookDb.get(userId, question.id);
    } else if (group?.origin === 'wrong') {
      wrongRow = wrongBookDb.markCorrect(userId, question.id, at);
    } else {
      wrongRow = wrongBookDb.get(userId, question.id);
    }

    let groupState: AttemptResult['group'] = null;
    if (group) {
      const nextCursor = Math.max(group.cursor, groupIndex + 1);
      const answered = group.answered + 1;
      const correctCount = group.correct + (correct ? 1 : 0);
      practiceGroupsDb.touchCursor({
        id: group.id,
        cursor: nextCursor,
        answered,
        correct: correctCount,
        at,
      });
      groupState = {
        id: group.id,
        answered,
        correct: correctCount,
        cursor: nextCursor,
        total: group.total,
      };
    }

    return {
      questionId: question.id,
      correct,
      answer: question.answer,
      explanation: question.explanation,
      aiGenerated: question.aiGenerated,
      notes: question.notes,
      source: question.source,
      wrongBook: wrongBookDb.toState(wrongRow),
      group: groupState,
    };
  });

  return ok(c, result);
});
