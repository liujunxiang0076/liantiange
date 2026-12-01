/**
 * 统计（ARCHITECTURE 4.3.7）：按科目 / 今日 / 近 N 天。
 * 「当天」按客户端时区切日（tzOffset，UTC+8 为 -480）。
 */
import { db } from './index.ts';
import { DEFAULT_TZ_OFFSET } from '../../shared/constants.ts';
import type {
  DailyPoint,
  StatsBucket,
  SubjectId,
  SubjectStats,
} from '../../shared/types.ts';
import { dayKey, dayStartUtcIso, nextDayStartUtcIso, nowIso, recentDayKeys, todayKey } from '../lib/time.ts';

interface AttemptPointRow {
  created_at: string;
  is_correct: number;
}

function bucketFromAttempts(rows: AttemptPointRow[], wrongPending: number): StatsBucket {
  const attempted = rows.length;
  const correct = rows.reduce((sum, row) => sum + (row.is_correct === 1 ? 1 : 0), 0);
  return {
    attempted,
    correct,
    accuracy: attempted > 0 ? correct / attempted : 0,
    wrongPending,
  };
}

export function wrongPending(userId: string, subjectId?: SubjectId): number {
  const params: unknown[] = [userId];
  let sql = `SELECT COUNT(*) AS c FROM wrong_book w JOIN questions q ON q.id = w.question_id
              WHERE w.user_id = ? AND w.mastered_at IS NULL`;
  if (subjectId) {
    sql += ' AND q.subject_id = ?';
    params.push(subjectId);
  }
  const row = db.prepare(sql).get(...params) as { c: number } | undefined;
  return row?.c ?? 0;
}

function attemptPoints(userId: string, fromIso: string | null, toIso: string | null): AttemptPointRow[] {
  const params: unknown[] = [userId];
  let sql = 'SELECT created_at, is_correct FROM attempts WHERE user_id = ? AND json_array_length(user_answer) > 0';
  if (fromIso) {
    sql += ' AND created_at >= ?';
    params.push(fromIso);
  }
  if (toIso) {
    sql += ' AND created_at < ?';
    params.push(toIso);
  }
  return db.prepare(sql).all(...params) as AttemptPointRow[];
}

export function totals(userId: string): StatsBucket {
  return bucketFromAttempts(attemptPoints(userId, null, null), wrongPending(userId));
}

export function today(userId: string, tzOffset: number = DEFAULT_TZ_OFFSET): StatsBucket {
  const key = todayKey(tzOffset);
  const rows = attemptPoints(userId, dayStartUtcIso(key, tzOffset), nextDayStartUtcIso(key, tzOffset));
  return bucketFromAttempts(rows, wrongPending(userId));
}

interface SubjectAggRow {
  subjectId: SubjectId;
  name: string;
  questionCount: number;
}

export function perSubject(userId: string): SubjectStats[] {
  const subjects = db
    .prepare(
      `SELECT s.id AS subjectId, s.name AS name,
              (SELECT COUNT(*) FROM active_questions q WHERE q.subject_id = s.id) AS questionCount
         FROM subjects s ORDER BY s.sort_order`,
    )
    .all() as SubjectAggRow[];

  return subjects.map((subject) => {
    const agg = db
      .prepare(
        `SELECT COUNT(*) AS attempted, COALESCE(SUM(a.is_correct), 0) AS correct
           FROM attempts a JOIN questions q ON q.id = a.question_id
          WHERE a.user_id = ? AND q.subject_id = ? AND json_array_length(a.user_answer) > 0`,
      )
      .get(userId, subject.subjectId) as { attempted: number; correct: number } | undefined;

    const wrongRow = db
      .prepare(
        `SELECT
           SUM(CASE WHEN w.mastered_at IS NULL THEN 1 ELSE 0 END) AS pending,
           SUM(CASE WHEN w.mastered_at IS NOT NULL THEN 1 ELSE 0 END) AS mastered
         FROM wrong_book w JOIN questions q ON q.id = w.question_id
        WHERE w.user_id = ? AND q.subject_id = ?`,
      )
      .get(userId, subject.subjectId) as { pending: number | null; mastered: number | null } | undefined;

    const attempted = agg?.attempted ?? 0;
    const correct = agg?.correct ?? 0;
    return {
      subjectId: subject.subjectId,
      name: subject.name,
      questionCount: subject.questionCount,
      attempted,
      correct,
      accuracy: attempted > 0 ? correct / attempted : 0,
      wrongPending: wrongRow?.pending ?? 0,
      wrongMastered: wrongRow?.mastered ?? 0,
    };
  });
}

export function daily(
  userId: string,
  days: number,
  tzOffset: number = DEFAULT_TZ_OFFSET,
): DailyPoint[] {
  const keys = recentDayKeys(days, tzOffset);
  const first = keys[0] ?? todayKey(tzOffset);
  const rows = attemptPoints(userId, dayStartUtcIso(first, tzOffset), null);
  const buckets = new Map<string, { attempted: number; correct: number }>();
  for (const key of keys) buckets.set(key, { attempted: 0, correct: 0 });
  for (const row of rows) {
    const key = dayKey(row.created_at, tzOffset);
    const bucket = buckets.get(key);
    if (!bucket) continue;
    bucket.attempted += 1;
    if (row.is_correct === 1) bucket.correct += 1;
  }
  return keys.map((key) => {
    const bucket = buckets.get(key) ?? { attempted: 0, correct: 0 };
    return { date: key, attempted: bucket.attempted, correct: bucket.correct };
  });
}

/** 今日口径统一用同一个 now（避免跨秒不一致） */
export function nowForStats(): string {
  return nowIso();
}
