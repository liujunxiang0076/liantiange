/**
 * GET /api/health —— 唯一不需要鉴权的探针（ARCHITECTURE 4.2 第 5 条）。
 */
import { Hono } from 'hono';
import { pingDatabase } from '../db/index.ts';
import { ok } from '../respond.ts';
import type { AppEnv } from '../context.ts';

export const healthRoutes = new Hono<AppEnv>();

healthRoutes.get('/', (c) => {
  c.header('Cache-Control', 'no-store');
  let available = false;
  try {
    available = pingDatabase();
  } catch {
    c.set('errorCategory', 'DATABASE_UNAVAILABLE');
  }
  return ok(c, { ok: available, requestId: c.get('requestId') }, available ? 200 : 503);
});
