/**
 * 鉴权中间件：校验 cookie → 滑动续期 → 注入 userId。
 * 除 /api/auth/login、/api/health 外全部路由都要挂它。
 */
import type { MiddlewareHandler } from 'hono';
import { SESSION_RENEW_THRESHOLD_SEC } from '../../shared/constants.ts';
import { clientIp } from '../context.ts';
import type { AppContext, AppEnv } from '../context.ts';
import { findValid, touchSession } from '../db/sessions.ts';
import { findById } from '../db/users.ts';
import {
  hashSessionToken,
  readSessionToken,
  sessionExpiryIso,
  writeSessionCookie,
} from '../lib/session.ts';
import { diffSeconds, nowIso } from '../lib/time.ts';
import { AppError } from './error.ts';

export const requireSession: MiddlewareHandler<AppEnv> = (c, next) => {
  const token = readSessionToken(c);
  if (!token) {
    throw new AppError('UNAUTHORIZED', '未登录');
  }
  const sessionId = hashSessionToken(token);
  const now = nowIso();
  const session = findValid(sessionId, now);
  if (!session) {
    throw new AppError('UNAUTHORIZED', '登录已过期，请重新登录');
  }
  const user = findById(session.user_id);
  if (!user) {
    throw new AppError('UNAUTHORIZED', '账号不存在');
  }

  // 滑动续期：剩余不足 6 天时才续，避免每个 GET 都写库
  const remainingSec = diffSeconds(now, session.expires_at);
  if (remainingSec < SESSION_RENEW_THRESHOLD_SEC) {
    touchSession(sessionId, sessionExpiryIso(now));
    writeSessionCookie(c, token);
  }

  c.set('userId', user.id);
  c.set('userEmail', user.email);
  c.set('sessionId', sessionId);
  c.set('ip', clientIp(c));
  return next();
};

/** 软鉴权：有合法会话就返回 userId，无则 null（登录页 SSR 重定向用） */
export function tryGetSessionUserId(c: AppContext): string | null {
  const token = readSessionToken(c);
  if (!token) return null;
  const session = findValid(hashSessionToken(token), nowIso());
  return session?.user_id ?? null;
}
