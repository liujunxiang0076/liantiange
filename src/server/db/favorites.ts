/**
 * favorites 表访问层（收藏）。
 */
import { db } from './index.ts';
import type { FavoriteItem, QuestionType, QuestionTypeFilter, SubjectId } from '../../shared/types.ts';
import { expandTypeFilter } from '../../shared/constants.ts';
import { nowIso } from '../lib/time.ts';

export function add(userId: string, questionId: string): boolean {
  db.prepare(
    `INSERT INTO favorites (user_id, question_id, created_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id, question_id) DO NOTHING`,
  ).run(userId, questionId, nowIso());
  return true;
}

export function remove(userId: string, questionId: string): boolean {
  db.prepare('DELETE FROM favorites WHERE user_id = ? AND question_id = ?').run(userId, questionId);
  return false;
}

export function has(userId: string, questionId: string): boolean {
  const row = db
    .prepare('SELECT 1 AS ok FROM favorites WHERE user_id = ? AND question_id = ?')
    .get(userId, questionId) as { ok: number } | undefined;
  return row?.ok === 1;
}

interface FavoriteRow {
  question_id: string;
  type: QuestionType;
  subject_id: SubjectId;
  stem: string;
  passage_id: string | null;
  created_at: string;
}

function selection(userId: string, subjectId?: SubjectId, type?: QuestionTypeFilter) {
  const where: string[] = ['f.user_id = ?'];
  const params: unknown[] = [userId];
  if (subjectId) {
    where.push('q.subject_id = ?');
    params.push(subjectId);
  }
  const types = expandTypeFilter(type);
  if (types.length) {
    where.push(`q.type IN (${types.map(() => '?').join(', ')})`);
    params.push(...types);
  }
  return { from: `FROM favorites f JOIN questions q ON q.id = f.question_id WHERE ${where.join(' AND ')}`, params };
}

const order = 'ORDER BY f.created_at DESC, f.question_id';

export function list(
  userId: string, limit: number, offset: number, subjectId?: SubjectId, type?: QuestionTypeFilter,
): { items: FavoriteItem[]; total: number } {
  const { from, params } = selection(userId, subjectId, type);
  const totalRow = db
    .prepare(`SELECT COUNT(*) AS c ${from}`)
    .get(...params) as { c: number } | undefined;

  const rows = db
    .prepare(
      `SELECT f.question_id AS question_id, q.type AS type, q.subject_id AS subject_id,
              q.stem AS stem, q.passage_id AS passage_id, f.created_at AS created_at
        ${from} ${order} LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, offset) as FavoriteRow[];

  return {
    items: rows.map((row) => ({
      questionId: row.question_id,
      type: row.type,
      subjectId: row.subject_id,
      stem: row.stem,
      passageId: row.passage_id,
      createdAt: row.created_at,
    })),
    total: totalRow?.c ?? 0,
  };
}

/** 收藏题 id（收藏开练组用） */
export function listIds(userId: string, limit: number, subjectId?: SubjectId, type?: QuestionTypeFilter): string[] {
  const { from, params } = selection(userId, subjectId, type);
  return db.prepare(`SELECT f.question_id ${from} ${order} LIMIT ?`).pluck().all(...params, limit) as string[];
}
