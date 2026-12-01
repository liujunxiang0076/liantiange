/**
 * attempts 表访问层（作答流水）。
 */
import { db } from './index.ts';
import type { AttemptMode } from '../../shared/types.ts';
import { newAttemptId } from '../lib/id.ts';
import { nowIso } from '../lib/time.ts';

export interface AttemptRow {
  id: string;
  user_id: string;
  question_id: string;
  group_id: string | null;
  exam_id: string | null;
  user_answer: string;
  is_correct: number;
  mode: AttemptMode;
  created_at: string;
}

const COLUMNS =
  'id, user_id, question_id, group_id, exam_id, user_answer, is_correct, mode, created_at';

function parseAnswer(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map((item) => String(item));
    return [];
  } catch {
    return [];
  }
}

export interface InsertAttemptInput {
  userId: string;
  questionId: string;
  groupId: string | null;
  examId: string | null;
  userAnswer: string[];
  isCorrect: boolean;
  mode: AttemptMode;
  at?: string;
}

export function insert(input: InsertAttemptInput): AttemptRow {
  const row: AttemptRow = {
    id: newAttemptId(),
    user_id: input.userId,
    question_id: input.questionId,
    group_id: input.groupId,
    exam_id: input.examId,
    user_answer: JSON.stringify(input.userAnswer),
    is_correct: input.isCorrect ? 1 : 0,
    mode: input.mode,
    created_at: input.at ?? nowIso(),
  };
  db.prepare(
    `INSERT INTO attempts (id, user_id, question_id, group_id, exam_id, user_answer, is_correct, mode, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.id,
    row.user_id,
    row.question_id,
    row.group_id,
    row.exam_id,
    row.user_answer,
    row.is_correct,
    row.mode,
    row.created_at,
  );
  return row;
}

export function listByGroup(groupId: string, userId: string): AttemptRow[] {
  return db
    .prepare(`SELECT ${COLUMNS} FROM attempts WHERE group_id = ? AND user_id = ? ORDER BY created_at, id`)
    .all(groupId, userId) as AttemptRow[];
}

export function listByExam(examId: string, userId: string): AttemptRow[] {
  return db
    .prepare(`SELECT ${COLUMNS} FROM attempts WHERE exam_id = ? AND user_id = ? ORDER BY created_at, id`)
    .all(examId, userId) as AttemptRow[];
}

export function countByExam(examId: string): number {
  const row = db.prepare('SELECT COUNT(*) AS c FROM attempts WHERE exam_id = ?').get(examId) as
    | { c: number }
    | undefined;
  return row?.c ?? 0;
}

export function answerOf(row: AttemptRow): string[] {
  return parseAnswer(row.user_answer);
}

/** 结果页和结果重练共用。旧记录若同题有多条流水，取最后一次，空答计为跳过。 */
export function resultAnswers(rows: AttemptRow[]) {
  const byQuestion = new Map<string, { userAnswer: string[]; isCorrect: boolean }>();
  for (const row of rows) {
    const userAnswer = answerOf(row);
    if (userAnswer.length) byQuestion.set(row.question_id, { userAnswer, isCorrect: row.is_correct === 1 });
    else byQuestion.delete(row.question_id);
  }
  return byQuestion;
}

/** 最近作答过的题 id（随机练习排除用） */
export function recentQuestionIds(userId: string, limit: number): string[] {
  const rows = db
    .prepare(
      'SELECT DISTINCT question_id AS id FROM attempts WHERE user_id = ? ORDER BY created_at DESC LIMIT ?',
    )
    .all(userId, limit) as Array<{ id: string }>;
  return rows.map((row) => row.id);
}
