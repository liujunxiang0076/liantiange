/**
 * 会话工具：签发 / 哈希 / cookie 读写。
 * 原始 token 只出现在 cookie；DB 只存 sha256(token + SESSION_SECRET) 的 hex。
 */
import { createHash } from 'node:crypto';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { SESSION_COOKIE_NAME, SESSION_MAX_AGE_SEC, SESSION_TTL_DAYS } from '../../shared/constants.ts';
import { getEnv } from '../env.ts';
import { newSessionToken } from './id.ts';
import { addDays, nowIso } from './time.ts';

/** token → sessions.id */
export function hashSessionToken(token: string): string {
  const { sessionSecret } = getEnv();
  return createHash('sha256').update(token + sessionSecret).digest('hex');
}

export function issueSessionToken(): string {
  return newSessionToken();
}

/** 会话到期时间（now + 7 天） */
export function sessionExpiryIso(now: string = nowIso()): string {
  return addDays(now, SESSION_TTL_DAYS);
}

export function readSessionToken(c: Context): string | null {
  const token = getCookie(c, SESSION_COOKIE_NAME);
  if (!token) return null;
  const trimmed = token.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function writeSessionCookie(c: Context, token: string): void {
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SEC,
    secure: getEnv().isProduction,
  });
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, SESSION_COOKIE_NAME, {
    path: '/',
    secure: getEnv().isProduction,
  });
}
