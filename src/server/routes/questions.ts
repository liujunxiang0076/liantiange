/**
 * GET /api/questions —— 无副作用取题（含篇章成组，**绝不含答案**）。
 *
 * 查询参数：
 *   subject   必填，autocontrol | english4
 *   type      可选，single/multiple/judge/cloze/reading_judge/reading_choice，`reading` 为聚合别名
 *   mode      sequential（默认）| random
 *   passageId 指定篇章时只返回该篇
 *   limit     默认 20，最大 100
 *   offset    按题计数（篇章题型走整篇成组，offset 不生效）
 *
 * 响应字段：
 *   total       本次返回的题数（对齐 ARCHITECTURE 4.3.2 示例）
 *   matchedTotal 该筛选条件下的总题数（分页/进度用）
 *   passages    只含本次涉及到的篇章
 *   questions   已按组内顺序带 index 的 DTO，物理上不含 answer / explanation
 */
import { Hono } from 'hono';
import { z } from 'zod';
import {
  QUESTION_TYPES,
  SUBJECT_IDS,
  expandTypeFilter,
  isPassageType,
} from '../../shared/constants.ts';
import type { QuestionType, QuestionsData, SubjectId } from '../../shared/types.ts';
import { parseLimit, parseOffset, queryParam, readJsonBody, requireUserId } from '../context.ts';
import type { AppEnv } from '../context.ts';
import { canReviewExplanation } from '../db/ai-explanations.ts';
import { explainQuestion } from '../lib/ai-explanations.ts';
import * as passagesDb from '../db/passages.ts';
import * as questionsDb from '../db/questions.ts';
import { requireSession } from '../middleware/auth.ts';
import { AppError } from '../middleware/error.ts';
import { ok } from '../respond.ts';

export const questionRoutes = new Hono<AppEnv>();

questionRoutes.use('*', requireSession);

const explainSchema = z.object({ force: z.boolean().default(false) });

questionRoutes.post('/:id/explain', async (c) => {
  const id = c.req.param('id');
  if (!canReviewExplanation(requireUserId(c), id)) throw new AppError('NOT_FOUND', '提交本题后即可查看解析');
  const { force } = explainSchema.parse(await readJsonBody(c));
  return ok(c, await explainQuestion(id, force));
});

function parseSubject(raw: string | undefined): SubjectId {
  if (!raw || !SUBJECT_IDS.includes(raw as SubjectId)) {
    throw new AppError('INVALID_INPUT', `subject 必须是 ${SUBJECT_IDS.join(' / ')}`, [
      { path: 'subject', message: '缺少或非法' },
    ]);
  }
  return raw as SubjectId;
}

function parseTypes(raw: string | undefined): QuestionType[] {
  if (!raw) return [];
  if (raw === 'reading') return expandTypeFilter('reading');
  if (!QUESTION_TYPES.includes(raw as QuestionType)) {
    throw new AppError('INVALID_INPUT', `type 非法：${raw}`, [{ path: 'type', message: '非法题型' }]);
  }
  return [raw as QuestionType];
}

function matchedTotal(subjectId: SubjectId, types: QuestionType[]): number {
  return questionsDb
    .countByType(subjectId)
    .filter((row) => (types.length === 0 ? true : types.includes(row.type)))
    .reduce((sum, row) => sum + row.total, 0);
}

/** 组装响应：题 DTO（已带 index）+ 涉及的篇章 DTO（去重、保持出现顺序） */
export function buildQuestionsPayload(questionIds: string[]): QuestionsData {
  const questions = questionsDb.toDTOs(questionIds);
  const passageIds: string[] = [];
  const seen = new Set<string>();
  for (const question of questions) {
    if (question.passageId && !seen.has(question.passageId)) {
      seen.add(question.passageId);
      passageIds.push(question.passageId);
    }
  }
  return {
    total: questions.length,
    passages: passagesDb.toDTOs(passageIds),
    questions,
  };
}

questionRoutes.get('/', (c) => {
  const userId = requireUserId(c);
  const subjectId = parseSubject(queryParam(c, 'subject'));
  const types = parseTypes(queryParam(c, 'type'));
  const passageId = queryParam(c, 'passageId') ?? null;
  const mode = queryParam(c, 'mode') === 'random' ? 'random' : 'sequential';
  const limit = parseLimit(c);
  const offset = parseOffset(c);
  const matched = matchedTotal(subjectId, types);

  if (passageId) {
    const questionIds = questionsDb.pickIds({
      subjectId,
      types,
      passageId,
      limit,
      offset,
      mode: 'sequential',
      userId,
    });
    const payload = buildQuestionsPayload(questionIds);
    return ok(c, { ...payload, matchedTotal: payload.total, unit: 'question' as const });
  }

  const allPassageTypes = types.length > 0 && types.every((type) => isPassageType(type));
  // 篇章题型走整篇成组（不会出现半篇）；offset 只在散题模式下生效
  const questionIds = questionsDb.pickIds({
    subjectId,
    types,
    limit,
    offset,
    mode,
    userId,
    excludeRecent: true,
  });
  const payload = buildQuestionsPayload(questionIds);
  return ok(c, {
    ...payload,
    matchedTotal: matched,
    unit: allPassageTypes ? ('passage' as const) : ('question' as const),
  });
});
