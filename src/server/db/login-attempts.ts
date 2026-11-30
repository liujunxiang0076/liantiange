/**
 * login_attempts 表访问层：同 IP 15 分钟内失败 ≥5 次锁定（PRD P0-1）。
 */
import { db } from './index.ts';
import { nowIso } from '../lib/time.ts';

export interface LoginAttemptRow {
  id: number;
  ip: string;
  email: string | null;
  succeeded: number;
  created_at: string;
}

export function recordAttempt(input: {
  ip: string;
  email: string | null;
  succeeded: boolean;
  at?: string;
}): void {
  db.prepare(
    'INSERT INTO login_attempts (ip, email, succeeded, created_at) VALUES (?, ?, ?, ?)',
  ).run(input.ip, input.email, input.succeeded ? 1 : 0, input.at ?? nowIso());
}

/** 统计该 IP 在 sinceIso 之后的失败次数 */
export function countRecentFailures(ip: string, sinceIso: string): number {
  const row = db
    .prepare(
      'SELECT COUNT(*) AS c FROM login_attempts WHERE ip = ? AND succeeded = 0 AND created_at > ?',
    )
    .get(ip, sinceIso) as { c: number } | undefined;
  return row?.c ?? 0;
}

export function cleanup(beforeIso: string): number {
  return db.prepare('DELETE FROM login_attempts WHERE created_at < ?').run(beforeIso).changes;
}

export function listRecent(ip: string, limit = 20): LoginAttemptRow[] {
  return db
    .prepare(
      'SELECT id, ip, email, succeeded, created_at FROM login_attempts WHERE ip = ? ORDER BY id DESC LIMIT ?',
    )
    .all(ip, limit) as LoginAttemptRow[];
}
