/**
 * GET /api/stats —— 按科目统计 + 今日 + 近 N 天练习量（ARCHITECTURE 4.3.7）。
 */
import { Hono } from 'hono';
import { DEFAULT_TZ_OFFSET, STATS_DEFAULT_DAYS } from '../../shared/constants.ts';
import type { Stats } from '../../shared/types.ts';
import { queryInt, requireUserId } from '../context.ts';
import type { AppEnv } from '../context.ts';
import * as statsDb from '../db/stats.ts';
import { requireSession } from '../middleware/auth.ts';
import { AppError } from '../middleware/error.ts';
import { ok } from '../respond.ts';

export const statsRoutes = new Hono<AppEnv>();

statsRoutes.use('*', requireSession);

statsRoutes.get('/', (c) => {
  const userId = requireUserId(c);
  const days = queryInt(c, 'days') ?? STATS_DEFAULT_DAYS;
  if (days < 1 || days > 90) {
    throw new AppError('INVALID_INPUT', 'days 必须在 1..90 之间');
  }
  const tzOffset = queryInt(c, 'tzOffset') ?? DEFAULT_TZ_OFFSET;
  if (tzOffset < -840 || tzOffset > 840) {
    throw new AppError('INVALID_INPUT', 'tzOffset 必须在 -840..840 之间');
  }

  const payload: Stats = {
    totals: statsDb.totals(userId),
    today: statsDb.today(userId, tzOffset),
    bySubject: statsDb.perSubject(userId),
    daily: statsDb.daily(userId, days, tzOffset),
  };
  return ok(c, payload);
});
