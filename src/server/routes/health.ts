/**
 * GET /api/health —— 唯一不需要鉴权的探针（ARCHITECTURE 4.2 第 5 条）。
 */
import { Hono } from 'hono';
import { pingDatabase } from '../db/index.ts';
import { nowIso } from '../lib/time.ts';
import { ok } from '../respond.ts';
import type { AppEnv } from '../context.ts';

export const healthRoutes = new Hono<AppEnv>();

healthRoutes.get('/', (c) => {
  let dbOk = false;
  let dbError: string | null = null;
  try {
    dbOk = pingDatabase();
  } catch (error) {
    dbError = error instanceof Error ? error.message : String(error);
  }
  return ok(c, {
    ok: dbOk,
    db: dbOk ? 'up' : 'down',
    dbError,
    time: nowIso(),
    version: '1.0.0',
  });
});
