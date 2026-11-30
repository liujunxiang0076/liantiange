/**
 * GET /api/subjects —— 科目 + 每科题量 / 已练 / 正确率 / 按题型与篇章细分。
 */
import { Hono } from 'hono';
import { requireUserId } from '../context.ts';
import type { AppEnv } from '../context.ts';
import { listWithCounts } from '../db/subjects.ts';
import { requireSession } from '../middleware/auth.ts';
import { ok } from '../respond.ts';

export const subjectRoutes = new Hono<AppEnv>();

subjectRoutes.use('*', requireSession);

subjectRoutes.get('/', (c) => {
  const userId = requireUserId(c);
  return ok(c, { items: listWithCounts(userId) });
});
