/**
 * 认证路由：login / logout / me / change-password（ARCHITECTURE 4.3.1）。
 */
import { Hono } from 'hono';
import { z } from 'zod';
import {
  LOGIN_MAX_FAILURES,
  LOGIN_WINDOW_MINUTES,
  PASSWORD_MIN_LENGTH,
} from '../../shared/constants.ts';
import type { AuthUser } from '../../shared/types.ts';
import { clientIp, readJsonBody, requireUserId } from '../context.ts';
import type { AppEnv } from '../context.ts';
import * as loginAttempts from '../db/login-attempts.ts';
import * as sessions from '../db/sessions.ts';
import * as users from '../db/users.ts';
import { hashPassword, simulateVerify, verifyPassword } from '../lib/password.ts';
import {
  clearSessionCookie,
  hashSessionToken,
  issueSessionToken,
  sessionExpiryIso,
  writeSessionCookie,
} from '../lib/session.ts';
import { addSeconds, nowIso } from '../lib/time.ts';
import { AppError } from '../middleware/error.ts';
import { requireSession } from '../middleware/auth.ts';
import { ok } from '../respond.ts';

const loginSchema = z.object({
  email: z.string().trim().min(1, '请输入邮箱').email('邮箱格式不正确'),
  password: z.string().min(1, '请输入密码'),
});

const changePasswordSchema = z.object({
  oldPassword: z.string().min(1, '请输入旧密码'),
  newPassword: z.string().min(PASSWORD_MIN_LENGTH, `新密码至少 ${PASSWORD_MIN_LENGTH} 位`),
});

function toAuthUser(row: users.UserRow): AuthUser {
  return { id: row.id, email: row.email, lastLoginAt: row.last_login_at };
}

export const authRoutes = new Hono<AppEnv>();

/** POST /api/auth/login */
authRoutes.post('/login', async (c) => {
  const ip = clientIp(c);
  const now = nowIso();
  const windowStart = addSeconds(now, -LOGIN_WINDOW_MINUTES * 60);

  const failures = loginAttempts.countRecentFailures(ip, windowStart);
  if (failures >= LOGIN_MAX_FAILURES) {
    throw new AppError(
      'RATE_LIMITED',
      `尝试次数过多，请 ${LOGIN_WINDOW_MINUTES} 分钟后再试`,
      { retryAfterMin: LOGIN_WINDOW_MINUTES },
    );
  }

  const body = loginSchema.parse(await readJsonBody(c));
  const email = users.normalizeEmail(body.email);
  const user = users.findByEmail(email);

  // 邮箱不存在也跑一次 PBKDF2，保持耗时一致
  const passwordOk = user ? await verifyPassword(body.password, user.password_hash) : false;
  if (!user) {
    await simulateVerify(body.password);
  }

  if (!user || !passwordOk) {
    loginAttempts.recordAttempt({ ip, email, succeeded: false, at: now });
    throw new AppError('UNAUTHORIZED', '邮箱或密码不正确');
  }

  loginAttempts.recordAttempt({ ip, email, succeeded: true, at: now });
  loginAttempts.cleanup(windowStart);
  sessions.deleteExpired(now);

  const token = issueSessionToken();
  sessions.createSession({
    id: hashSessionToken(token),
    userId: user.id,
    expiresAt: sessionExpiryIso(now),
    userAgent: c.req.header('user-agent') ?? null,
  });
  users.touchLogin(user.id, now);
  writeSessionCookie(c, token);

  return ok(c, {
    user: { id: user.id, email: user.email, lastLoginAt: now } satisfies AuthUser,
  });
});

/** POST /api/auth/logout */
authRoutes.post('/logout', requireSession, (c) => {
  const sessionId = c.get('sessionId');
  if (sessionId) sessions.deleteSession(sessionId);
  clearSessionCookie(c);
  return ok(c, { ok: true });
});

/** GET /api/auth/me */
authRoutes.get('/me', requireSession, (c) => {
  const userId = requireUserId(c);
  const user = users.findById(userId);
  if (!user) throw new AppError('UNAUTHORIZED', '账号不存在');
  const sessionId = c.get('sessionId');
  const session = sessionId ? sessions.findById(sessionId) : null;
  return ok(c, {
    user: toAuthUser(user),
    session: { expiresAt: session?.expires_at ?? sessionExpiryIso() },
  });
});

/** POST /api/auth/change-password：改成功后其它设备 session 全部失效 */
authRoutes.post('/change-password', requireSession, async (c) => {
  const userId = requireUserId(c);
  const body = changePasswordSchema.parse(await readJsonBody(c));
  const user = users.findById(userId);
  if (!user) throw new AppError('UNAUTHORIZED', '账号不存在');

  const oldOk = await verifyPassword(body.oldPassword, user.password_hash);
  if (!oldOk) {
    throw new AppError('INVALID_INPUT', '旧密码不正确', [
      { path: 'oldPassword', message: '旧密码不正确' },
    ]);
  }
  if (body.newPassword === body.oldPassword) {
    throw new AppError('INVALID_INPUT', '新密码不能与旧密码相同', [
      { path: 'newPassword', message: '新密码不能与旧密码相同' },
    ]);
  }

  const passwordHash = await hashPassword(body.newPassword);
  users.updatePassword(userId, passwordHash);
  const sessionId = c.get('sessionId');
  const revoked = sessionId ? sessions.deleteOtherSessions(userId, sessionId) : 0;

  return ok(c, { otherSessionsRevoked: revoked });
});
