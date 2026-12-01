/**
 * wrong_book 表访问层 + 错题状态机（ARCHITECTURE 6.2）。
 *
 * 答错 → wrong_count+1、consecutive_correct=0、mastered_at=NULL（已掌握再错重新入待复习）
 * 错题重练答对（origin='wrong'）→ consecutive_correct+1，达到 2 次置 mastered_at
 * 普通练习答对 → 不动 wrong_book
 */
import { db } from './index.ts';
import { toExplanation } from './questions.ts';
import { expandTypeFilter, MASTER_CONSECUTIVE_CORRECT } from '../../shared/constants.ts';
import type {
  QuestionType,
  QuestionTypeFilter,
  SubjectId,
  WrongBookState,
  WrongItem,
  WrongStatus,
} from '../../shared/types.ts';
import { nowIso } from '../lib/time.ts';

export interface WrongBookRow {
  user_id: string;
  question_id: string;
  wrong_count: number;
  consecutive_correct: number;
  last_wrong_at: string;
  mastered_at: string | null;
  updated_at: string;
}

const COLUMNS =
  'user_id, question_id, wrong_count, consecutive_correct, last_wrong_at, mastered_at, updated_at';

export function toState(row: WrongBookRow | null): WrongBookState | null {
  if (!row) return null;
  return {
    inWrongBook: true,
    wrongCount: row.wrong_count,
    consecutiveCorrect: row.consecutive_correct,
    masteredAt: row.mastered_at,
    lastWrongAt: row.last_wrong_at,
  };
}

export function get(userId: string, questionId: string): WrongBookRow | null {
  const row = db
    .prepare(`SELECT ${COLUMNS} FROM wrong_book WHERE user_id = ? AND question_id = ?`)
    .get(userId, questionId) as WrongBookRow | undefined;
  return row ?? null;
}

/** 答错：新建或累加，并清零连对、重新入待复习 */
export function upsertWrong(userId: string, questionId: string, at: string = nowIso()): WrongBookRow {
  db.prepare(
    `INSERT INTO wrong_book
      (user_id, question_id, wrong_count, consecutive_correct, last_wrong_at, mastered_at, updated_at)
     VALUES (?, ?, 1, 0, ?, NULL, ?)
     ON CONFLICT(user_id, question_id) DO UPDATE SET
       wrong_count         = wrong_count + 1,
       consecutive_correct = 0,
       last_wrong_at       = excluded.last_wrong_at,
       mastered_at         = NULL,
       updated_at          = excluded.updated_at`,
  ).run(userId, questionId, at, at);
  return get(userId, questionId) as WrongBookRow;
}

/** 错题重练答对：连对 +1，达阈值置 mastered_at（保留历史，wrong_count 不清零） */
export function markCorrect(
  userId: string,
  questionId: string,
  at: string = nowIso(),
): WrongBookRow | null {
  const existing = get(userId, questionId);
  if (!existing) return null;
  db.prepare(
    `UPDATE wrong_book
        SET consecutive_correct = consecutive_correct + 1,
            mastered_at = CASE WHEN consecutive_correct + 1 >= ? THEN ? ELSE mastered_at END,
            updated_at = ?
      WHERE user_id = ? AND question_id = ?`,
  ).run(MASTER_CONSECUTIVE_CORRECT, at, at, userId, questionId);
  return get(userId, questionId);
}

/** 手动标记已掌握 */
export function master(
  userId: string,
  questionId: string,
  at: string = nowIso(),
): WrongBookRow | null {
  const existing = get(userId, questionId);
  if (!existing) return null;
  db.prepare(
    'UPDATE wrong_book SET mastered_at = ?, updated_at = ? WHERE user_id = ? AND question_id = ?',
  ).run(at, at, userId, questionId);
  return get(userId, questionId);
}

export interface WrongFilter {
  userId: string;
  status: WrongStatus | 'all';
  subjectId?: SubjectId;
  type?: QuestionTypeFilter;
  questionId?: string;
  limit: number;
  offset: number;
}

interface WrongItemRow {
  options: string;
  answer: string;
  user_answer: string | null;
  explanation: string | null;
  ai_generated: number;
  manual_note: string | null;
  ai_review_required: number;
  question_id: string;
  type: QuestionType;
  subject_id: SubjectId;
  stem: string;
  passage_id: string | null;
  wrong_count: number;
  consecutive_correct: number;
  last_wrong_at: string;
  mastered_at: string | null;
}

function selection(filter: Omit<WrongFilter, 'limit' | 'offset'>) {
  const where: string[] = ['w.user_id = ?'];
  const params: unknown[] = [filter.userId];
  if (filter.status === 'pending') where.push('w.mastered_at IS NULL');
  if (filter.status === 'mastered') where.push('w.mastered_at IS NOT NULL');
  if (filter.subjectId) {
    where.push('q.subject_id = ?');
    params.push(filter.subjectId);
  }
  const types = expandTypeFilter(filter.type);
  if (types.length) {
    where.push(`q.type IN (${types.map(() => '?').join(', ')})`);
    params.push(...types);
  }
  if (filter.questionId) {
    where.push('w.question_id = ?');
    params.push(filter.questionId);
  }
  return { from: `FROM wrong_book w JOIN questions q ON q.id = w.question_id WHERE ${where.join(' AND ')}`, params };
}

const order = 'ORDER BY w.last_wrong_at DESC, w.question_id';

export function list(filter: WrongFilter): { items: WrongItem[]; total: number } {
  const { from, params } = selection(filter);
  const totalRow = db
    .prepare(`SELECT COUNT(*) AS c ${from}`)
    .get(...params) as { c: number } | undefined;

  const rows = db
    .prepare(
      `SELECT w.question_id AS question_id, q.type AS type, q.subject_id AS subject_id,
              q.options, q.answer, q.explanation, q.ai_generated, q.manual_note, q.ai_review_required,
              (SELECT a.user_answer FROM attempts a
                WHERE a.user_id = w.user_id AND a.question_id = w.question_id
                  AND a.is_correct = 0 AND a.user_answer != '[]'
                ORDER BY a.created_at DESC, a.rowid DESC LIMIT 1) AS user_answer,
              q.stem AS stem, q.passage_id AS passage_id, w.wrong_count AS wrong_count,
              w.consecutive_correct AS consecutive_correct, w.last_wrong_at AS last_wrong_at,
              w.mastered_at AS mastered_at
        ${from} ${order} LIMIT ? OFFSET ?`,
    )
    .all(...params, filter.limit, filter.offset) as WrongItemRow[];

  return {
    items: rows.map((row) => ({
      questionId: row.question_id,
      type: row.type,
      subjectId: row.subject_id,
      stem: row.stem,
      options: JSON.parse(row.options),
      answer: JSON.parse(row.answer),
      userAnswer: JSON.parse(row.user_answer ?? '[]'),
      ...toExplanation({ ...row, id: row.question_id }),
      passageId: row.passage_id,
      wrongCount: row.wrong_count,
      consecutiveCorrect: row.consecutive_correct,
      lastWrongAt: row.last_wrong_at,
      masteredAt: row.mastered_at,
    })),
    total: totalRow?.c ?? 0,
  };
}

export function summary(userId: string): { pendingCount: number; masteredCount: number } {
  const row = db
    .prepare(
      `SELECT
         SUM(CASE WHEN mastered_at IS NULL THEN 1 ELSE 0 END) AS pending,
         SUM(CASE WHEN mastered_at IS NOT NULL THEN 1 ELSE 0 END) AS mastered
       FROM wrong_book WHERE user_id = ?`,
    )
    .get(userId) as { pending: number | null; mastered: number | null } | undefined;
  return { pendingCount: row?.pending ?? 0, masteredCount: row?.mastered ?? 0 };
}

export function listIds(filter: Omit<WrongFilter, 'offset'>): string[] {
  const { from, params } = selection(filter);
  return db.prepare(`SELECT w.question_id ${from} ${order} LIMIT ?`).pluck().all(...params, filter.limit) as string[];
}
