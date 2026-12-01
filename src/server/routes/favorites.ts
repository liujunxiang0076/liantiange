/**
 * 收藏路由（ARCHITECTURE 4.3.5）。
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { QUESTION_TYPES, SUBJECT_IDS } from '../../shared/constants.ts';
import type { QuestionType, SubjectId } from '../../shared/types.ts';
import { parseLimit, parseOffset, queryParam, readJsonBody, requireUserId } from '../context.ts';
import type { AppEnv } from '../context.ts';
import * as favoritesDb from '../db/favorites.ts';
import * as questionsDb from '../db/questions.ts';
import { requireSession } from '../middleware/auth.ts';
import { AppError } from '../middleware/error.ts';
import { ok } from '../respond.ts';

export const favoriteRoutes = new Hono<AppEnv>();

favoriteRoutes.use('*', requireSession);

function parseSubject(raw: string | undefined): SubjectId | undefined {
  if (!raw) return undefined;
  if (!SUBJECT_IDS.includes(raw as SubjectId)) {
    throw new AppError('INVALID_INPUT', `subjectId 非法：${raw}`);
  }
  return raw as SubjectId;
}

/** GET /api/favorites */
favoriteRoutes.get('/', (c) => {
  const userId = requireUserId(c);
  const limit = parseLimit(c);
  const offset = parseOffset(c);
  const subjectId = parseSubject(queryParam(c, 'subjectId') ?? queryParam(c, 'subject'));
  const type = queryParam(c, 'type') as QuestionType | undefined;
  if (type && !QUESTION_TYPES.includes(type)) throw new AppError('INVALID_INPUT', `type 非法：${type}`);
  const { items, total } = favoritesDb.list(userId, limit, offset, subjectId, type);
  return ok(c, { items, total, limit, offset });
});

const addSchema = z.object({ questionId: z.string().min(1) });

/** POST /api/favorites */
favoriteRoutes.post('/', async (c) => {
  const userId = requireUserId(c);
  const body = addSchema.parse(await readJsonBody(c));
  const question = questionsDb.getRow(body.questionId);
  if (!question) throw new AppError('NOT_FOUND', '题目不存在');
  favoritesDb.add(userId, body.questionId);
  return ok(c, { favorited: true }, 201);
});

favoriteRoutes.post('/remove', async (c) => {
  const userId = requireUserId(c);
  const { questionId } = addSchema.parse(await readJsonBody(c));
  favoritesDb.remove(userId, questionId);
  return ok(c, { favorited: false });
});

/** DELETE /api/favorites/:qid */
favoriteRoutes.delete('/:qid', (c) => {
  const userId = requireUserId(c);
  const questionId = c.req.param('qid');
  favoritesDb.remove(userId, questionId);
  return ok(c, { favorited: false });
});
