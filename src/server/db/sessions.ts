/**
 * sessions 表访问层。id = sha256(token + SESSION_SECRET)，原始 token 只在 cookie。
 */
import { db } from './index.ts';
import { nowIso } from '../lib/time.ts';

export interface SessionRow {
  id: string;
  user_id: string;
  expires_at: string;
  created_at: string;
  user_agent: string | null;
}

const COLUMNS = 'id, user_id, expires_at, created_at, user_agent';

export interface CreateSessionInput {
  id: string;
  userId: string;
  expiresAt: string;
  userAgent: string | null;
}

export function createSession(input: CreateSessionInput): void {
  db.prepare(
    'INSERT INTO sessions (id, user_id, expires_at, created_at, user_agent) VALUES (?, ?, ?, ?, ?)',
  ).run(input.id, input.userId, input.expiresAt, nowIso(), input.userAgent);
}

/** 未过期则返回 */
export function findValid(id: string, now: string = nowIso()): SessionRow | null {
  const row = db
    .prepare(`SELECT ${COLUMNS} FROM sessions WHERE id = ? AND expires_at > ?`)
    .get(id, now) as SessionRow | undefined;
  return row ?? null;
}

export function findById(id: string): SessionRow | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM sessions WHERE id = ?`).get(id) as
    | SessionRow
    | undefined;
  return row ?? null;
}

export function touchSession(id: string, expiresAt: string): void {
  db.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').run(expiresAt, id);
}

export function deleteSession(id: string): number {
  return db.prepare('DELETE FROM sessions WHERE id = ?').run(id).changes;
}

/** 改密码时踢掉其它设备；返回被踢数量 */
export function deleteOtherSessions(userId: string, keepId: string): number {
  return db.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').run(userId, keepId).changes;
}

export function deleteExpired(now: string = nowIso()): number {
  return db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now).changes;
}
