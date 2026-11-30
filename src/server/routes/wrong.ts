/**
 * 错题本路由（ARCHITECTURE 4.3.5）：列表 + 汇总、手动标记已掌握。
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { QUESTION_TYPES, SUBJECT_IDS } from '../../shared/constants.ts';
import type { QuestionType, SubjectId, WrongStatus } from '../../shared/types.ts';
import { parseLimit, parseOffset, queryParam, readJsonBody, requireUserId } from '../context.ts';
import type { AppEnv } from '../context.ts';
import * as wrongBookDb from '../db/wrong-book.ts';
import { nowIso } from '../lib/time.ts';
import { requireSession } from '../middleware/auth.ts';
import { AppError } from '../middleware/error.ts';
import { ok } from '../respond.ts';

export const wrongRoutes = new Hono<AppEnv>();

wrongRoutes.use('*', requireSession);

function parseStatus(raw: string | undefined): WrongStatus | 'all' {
  if (raw === 'pending' || raw === 'mastered' || raw === 'all') return raw;
  return 'pending';
}

function parseSubject(raw: string | undefined): SubjectId | undefined {
  if (!raw) return undefined;
  if (!SUBJECT_IDS.includes(raw as SubjectId)) {
    throw new AppError('INVALID_INPUT', `subjectId 非法：${raw}`);
  }
  return raw as SubjectId;
}

function parseType(raw: string | undefined): QuestionType | undefined {
  if (!raw) return undefined;
  if (!QUESTION_TYPES.includes(raw as QuestionType)) {
    throw new AppError('INVALID_INPUT', `type 非法：${raw}`);
  }
  return raw as QuestionType;
}

/** GET /api/wrong?status=pending&subjectId=&type=&limit=20&offset=0 */
wrongRoutes.get('/', (c) => {
  const userId = requireUserId(c);
  const limit = parseLimit(c);
  const offset = parseOffset(c);
  const status = parseStatus(queryParam(c, 'status'));
  const subjectId = parseSubject(queryParam(c, 'subjectId') ?? queryParam(c, 'subject'));
  const type = parseType(queryParam(c, 'type'));

  const { items, total } = wrongBookDb.list({ userId, status, subjectId, type, limit, offset });
  const summary = wrongBookDb.summary(userId);

  return ok(c, {
    pendingCount: summary.pendingCount,
    masteredCount: summary.masteredCount,
    items,
    total,
    limit,
    offset,
  });
});

const masterSchema = z.object({ questionId: z.string().min(1) });

/** POST /api/wrong/master —— 手动标记已掌握 */
wrongRoutes.post('/master', async (c) => {
  const userId = requireUserId(c);
  const body = masterSchema.parse(await readJsonBody(c));
  const row = wrongBookDb.master(userId, body.questionId, nowIso());
  if (!row) throw new AppError('NOT_FOUND', '该题不在错题本中');
  const summary = wrongBookDb.summary(userId);
  return ok(c, { masteredAt: row.mastered_at, pendingCount: summary.pendingCount });
});
