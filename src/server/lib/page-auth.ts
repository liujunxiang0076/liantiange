/**
 * 服务端页面鉴权（T02 新增）。
 *
 * Astro 页面（非 /api）没有 Hono Context，需要自己从 Request 的 cookie 里取会话。
 * 与 middleware/auth.ts 的 requireSession 用同一套「token → sha256(token+SECRET) → sessions」逻辑，
 * 只是不做滑动续期（续期由 /api 请求顺带完成，页面只读）。
 */
import { SESSION_COOKIE_NAME } from '../../shared/constants.ts';
import { findValid } from '../db/sessions.ts';
import { findById } from '../db/users.ts';
import { hashSessionToken } from './session.ts';
import { nowIso } from './time.ts';

export interface PageUser {
  userId: string;
  email: string;
}

/** 从 Cookie 头里取指定名字的值（不依赖框架） */
export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    if (key !== name) continue;
    const value = part.slice(index + 1).trim();
    return value.length > 0 ? value : null;
  }
  return null;
}

/** 当前页面请求的登录用户；未登录返回 null */
export function getPageUser(request: Request): PageUser | null {
  const token = readCookie(request.headers.get('cookie'), SESSION_COOKIE_NAME);
  if (!token) return null;
  const sessionId = hashSessionToken(token);
  const session = findValid(sessionId, nowIso());
  if (!session) return null;
  const user = findById(session.user_id);
  if (!user) return null;
  return { userId: user.id, email: user.email };
}

/** 未登录时的登录页地址（带回跳） */
export function loginUrlFor(url: URL): string {
  const next = `${url.pathname}${url.search}`;
  return `/login?next=${encodeURIComponent(next)}`;
}

export function isAdmin(email: string): boolean {
  return email === 'admin' || email === 'admin@liantiange.local';
}
