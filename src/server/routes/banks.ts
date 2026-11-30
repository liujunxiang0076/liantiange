/**
 * GET /api/banks —— 对账 + 待补充清单 + 导入记录（只读）。
 * 数据装配统一在 db/banks.ts 的 buildBanksData()，/admin/banks 的 SSR 页复用同一份。
 */
import { Hono } from 'hono';
import { buildBanksData } from '../db/banks.ts';
import { requireUserId } from '../context.ts';
import type { AppEnv } from '../context.ts';
import { requireSession } from '../middleware/auth.ts';
import { ok } from '../respond.ts';

export const bankRoutes = new Hono<AppEnv>();

bankRoutes.use('*', requireSession);

bankRoutes.get('/', (c) => {
  requireUserId(c);
  return ok(c, buildBanksData());
});
