/**
 * GET /api/banks —— 对账 + 待补充清单 + 导入记录（只读）。
 * 数据装配统一在 db/banks.ts 的 buildBanksData()，/admin/banks 的 SSR 页复用同一份。
 */
import { Hono } from 'hono';
import { db } from '../db/index.ts';
import { readBankSummary } from '../lib/bank-content.ts';
import { buildBanksData } from '../db/banks.ts';
import { isAdmin } from '../lib/page-auth.ts';
import { AppError } from '../middleware/error.ts';
import type { AppEnv } from '../context.ts';
import { requireSession } from '../middleware/auth.ts';
import { ok } from '../respond.ts';

export const bankRoutes = new Hono<AppEnv>();

bankRoutes.use('*', requireSession);

bankRoutes.get('/', (c) => {
  if (!isAdmin(c.get('userEmail'))) throw new AppError('NOT_FOUND', '页面不存在');
  return ok(c, buildBanksData());
});

// 冒烟使用普通账号，只返回总数与摘要。
bankRoutes.get('/version', (c) => {
  const { total, digest } = readBankSummary(db);
  c.header('Cache-Control', 'no-store');
  return ok(c, { total, digest });
});
