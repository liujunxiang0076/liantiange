/**
 * users 表访问层。密码只存哈希（格式见 lib/password.ts）。
 */
import { db } from './index.ts';
import type { UserRecord } from '../../shared/types.ts';
import { newUserId } from '../lib/id.ts';
import { nowIso } from '../lib/time.ts';

export interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

const COLUMNS = 'id, email, password_hash, created_at, updated_at, last_login_at';

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function findByEmail(email: string): UserRow | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM users WHERE email = ?`).get(normalizeEmail(email)) as
    | UserRow
    | undefined;
  return row ?? null;
}

export function findById(id: string): UserRow | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM users WHERE id = ?`).get(id) as UserRow | undefined;
  return row ?? null;
}

export function countUsers(): number {
  const row = db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number } | undefined;
  return row?.c ?? 0;
}

/** 全部账号（单用户站点只在 CLI 里用） */
export function listAll(): UserRow[] {
  return db
    .prepare(`SELECT ${COLUMNS} FROM users ORDER BY created_at`)
    .all() as UserRow[];
}

export function toUserRecord(row: UserRow): UserRecord {
  return {
    id: row.id,
    email: row.email,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastLoginAt: row.last_login_at,
  };
}

export interface InsertUserInput {
  email: string;
  passwordHash: string;
}

export function insertUser(input: InsertUserInput): UserRecord {
  const at = nowIso();
  const row: UserRow = {
    id: newUserId(),
    email: normalizeEmail(input.email),
    password_hash: input.passwordHash,
    created_at: at,
    updated_at: at,
    last_login_at: null,
  };
  db.prepare(
    'INSERT INTO users (id, email, password_hash, created_at, updated_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(row.id, row.email, row.password_hash, row.created_at, row.updated_at, row.last_login_at);
  return toUserRecord(row);
}

/** 存在则更新密码哈希，返回是否新建 */
export function upsertUserPassword(input: InsertUserInput): { created: boolean; user: UserRecord } {
  const existing = findByEmail(input.email);
  if (!existing) {
    return { created: true, user: insertUser(input) };
  }
  updatePassword(existing.id, input.passwordHash);
  const refreshed = findById(existing.id);
  return { created: false, user: toUserRecord(refreshed ?? existing) };
}

export function updatePassword(userId: string, passwordHash: string): void {
  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
    passwordHash,
    nowIso(),
    userId,
  );
}

export function touchLogin(userId: string, at: string): void {
  db.prepare('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?').run(at, at, userId);
}
