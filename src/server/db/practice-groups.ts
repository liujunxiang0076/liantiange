/**
 * practice_groups 表访问层（断点续练 / 结果页载体）。
 */
import { db } from './index.ts';
import type {
  AttemptMode,
  PracticeGroupDTO,
  PracticeMode,
  QuestionType,
  SubjectId,
} from '../../shared/types.ts';
import { newGroupId } from '../lib/id.ts';
import { nowIso } from '../lib/time.ts';

export interface PracticeGroupRow {
  id: string;
  user_id: string;
  subject_id: SubjectId;
  type: QuestionType | null;
  mode: PracticeMode;
  passage_id: string | null;
  origin: AttemptMode;
  question_ids: string;
  total: number;
  cursor: number;
  answered: number;
  correct: number;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
}

const COLUMNS =
  'id, user_id, subject_id, type, mode, passage_id, origin, question_ids, total, cursor, answered, correct, finished_at, created_at, updated_at';

function parseIds(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map((item) => String(item));
    return [];
  } catch {
    return [];
  }
}

export function parseQuestionIds(row: PracticeGroupRow): string[] {
  return parseIds(row.question_ids);
}

export function toDTO(row: PracticeGroupRow): PracticeGroupDTO {
  return {
    id: row.id,
    subjectId: row.subject_id,
    type: row.type,
    mode: row.mode,
    origin: row.origin,
    passageId: row.passage_id,
    total: row.total,
    cursor: row.cursor,
    answered: row.answered,
    correct: row.correct,
    finishedAt: row.finished_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface CreateGroupInput {
  userId: string;
  subjectId: SubjectId;
  type: QuestionType | null;
  mode: PracticeMode;
  passageId: string | null;
  origin: AttemptMode;
  questionIds: string[];
}

export function create(input: CreateGroupInput): PracticeGroupRow {
  const at = nowIso();
  const row: PracticeGroupRow = {
    id: newGroupId(),
    user_id: input.userId,
    subject_id: input.subjectId,
    type: input.type,
    mode: input.mode,
    passage_id: input.passageId,
    origin: input.origin,
    question_ids: JSON.stringify(input.questionIds),
    total: input.questionIds.length,
    cursor: 0,
    answered: 0,
    correct: 0,
    finished_at: null,
    created_at: at,
    updated_at: at,
  };
  db.prepare(
    `INSERT INTO practice_groups
      (id, user_id, subject_id, type, mode, passage_id, origin, question_ids, total, cursor, answered, correct, finished_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.id,
    row.user_id,
    row.subject_id,
    row.type,
    row.mode,
    row.passage_id,
    row.origin,
    row.question_ids,
    row.total,
    row.cursor,
    row.answered,
    row.correct,
    row.finished_at,
    row.created_at,
    row.updated_at,
  );
  return row;
}

export function get(id: string, userId: string): PracticeGroupRow | null {
  const row = db
    .prepare(`SELECT ${COLUMNS} FROM practice_groups WHERE id = ? AND user_id = ?`)
    .get(id, userId) as PracticeGroupRow | undefined;
  return row ?? null;
}

export function touchCursor(input: {
  id: string;
  cursor: number;
  answered: number;
  correct: number;
  at?: string;
}): void {
  db.prepare(
    'UPDATE practice_groups SET cursor = ?, answered = ?, correct = ?, updated_at = ? WHERE id = ?',
  ).run(
    Math.max(0, Math.trunc(input.cursor)),
    Math.max(0, Math.trunc(input.answered)),
    Math.max(0, Math.trunc(input.correct)),
    input.at ?? nowIso(),
    input.id,
  );
}

export function finish(id: string, at: string = nowIso()): void {
  db.prepare('UPDATE practice_groups SET finished_at = ?, updated_at = ? WHERE id = ?').run(
    at,
    at,
    id,
  );
}

/** 每科最近一个可续答的组，最近活动的科目排在最前。 */
export function latestUnfinishedBySubject(userId: string): PracticeGroupRow[] {
  return db
    .prepare(
      `SELECT ${COLUMNS} FROM (
         SELECT *, rowid AS insertion_order,
                ROW_NUMBER() OVER (PARTITION BY subject_id ORDER BY updated_at DESC, rowid DESC) AS rank
           FROM practice_groups
          WHERE user_id = ? AND finished_at IS NULL AND answered < total
       ) WHERE rank = 1 ORDER BY updated_at DESC, insertion_order DESC`,
    )
    .all(userId) as PracticeGroupRow[];
}

export function latestUnfinished(userId: string): PracticeGroupRow | null {
  return latestUnfinishedBySubject(userId)[0] ?? null;
}

/** 该组已作答的题 id（刷新恢复用） */
export function answeredQuestionIds(groupId: string, userId: string): string[] {
  const rows = db
    .prepare(
      'SELECT DISTINCT question_id AS id FROM attempts WHERE group_id = ? AND user_id = ? ORDER BY created_at',
    )
    .all(groupId, userId) as Array<{ id: string }>;
  return rows.map((row) => row.id);
}
