/**
 * 题库对账 / 导入记录（GET /api/banks，只读）。
 */
import { db } from './index.ts';
import { newImportLogId } from '../lib/id.ts';
import { nowIso } from '../lib/time.ts';
import type { ImportLogItem, QuestionType, SubjectId } from '../../shared/types.ts';

export interface TypeCountRow {
  subjectId: SubjectId;
  type: QuestionType;
  total: number;
}

/** 按科目 × 题型统计已导入题量 */
export function countsByType(): TypeCountRow[] {
  return db
    .prepare(
      'SELECT subject_id AS subjectId, type AS type, COUNT(*) AS total FROM questions GROUP BY subject_id, type',
    )
    .all() as TypeCountRow[];
}

/** 答案分布（如判断 T/F、单选 A/B/C/D） */
export function answerDistribution(subjectId: SubjectId, type: QuestionType): Record<string, number> {
  const rows = db
    .prepare('SELECT answer FROM questions WHERE subject_id = ? AND type = ?')
    .all(subjectId, type) as Array<{ answer: string }>;
  const out: Record<string, number> = {};
  for (const row of rows) {
    let keys: string[] = [];
    try {
      const parsed: unknown = JSON.parse(row.answer);
      if (Array.isArray(parsed)) keys = parsed.map((item) => String(item));
    } catch {
      keys = [];
    }
    for (const key of keys) {
      out[key] = (out[key] ?? 0) + 1;
    }
  }
  return out;
}

export function passageCountByType(subjectId: SubjectId, type: QuestionType): number {
  const row = db
    .prepare('SELECT COUNT(*) AS c FROM passages WHERE subject_id = ? AND type = ?')
    .get(subjectId, type) as { c: number } | undefined;
  return row?.c ?? 0;
}

interface ImportLogRow {
  id: string;
  subject_id: string | null;
  file: string;
  question_count: number;
  passage_count: number;
  status: 'ok' | 'failed';
  detail: string | null;
  created_at: string;
}

function toImportLogItem(row: ImportLogRow): ImportLogItem {
  return {
    id: row.id,
    file: row.file,
    subjectId: row.subject_id,
    questionCount: row.question_count,
    passageCount: row.passage_count,
    status: row.status,
    detail: row.detail,
    createdAt: row.created_at,
  };
}

export function importLogs(limit = 20): ImportLogItem[] {
  const rows = db
    .prepare(
      `SELECT id, subject_id, file, question_count, passage_count, status, detail, created_at
         FROM import_logs ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .all(limit) as ImportLogRow[];
  return rows.map(toImportLogItem);
}

export function lastImport(): ImportLogItem | null {
  const rows = importLogs(1);
  return rows[0] ?? null;
}

export interface InsertImportLogInput {
  subjectId: SubjectId | null;
  file: string;
  questionCount: number;
  passageCount: number;
  status: 'ok' | 'failed';
  detail: string | null;
}

export function insertImportLog(input: InsertImportLogInput): ImportLogItem {
  const id = newImportLogId();
  const createdAt = nowIso();
  db.prepare(
    `INSERT INTO import_logs (id, subject_id, file, question_count, passage_count, status, detail, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.subjectId,
    input.file,
    input.questionCount,
    input.passageCount,
    input.status,
    input.detail,
    createdAt,
  );
  return {
    id,
    file: input.file,
    subjectId: input.subjectId,
    questionCount: input.questionCount,
    passageCount: input.passageCount,
    status: input.status,
    detail: input.detail,
    createdAt,
  };
}
