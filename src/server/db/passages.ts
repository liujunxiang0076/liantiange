/**
 * passages 表访问层（篇章：完型 / 阅读判断 / 阅读选择）。
 */
import { db } from './index.ts';
import type { PassageDTO, PassageType, QuestionType, SubjectId } from '../../shared/types.ts';

export interface PassageRow {
  id: string;
  subject_id: SubjectId;
  type: PassageType;
  title: string;
  content: string;
  source_note: string | null;
  source: string | null;
  sort_order: number;
}

const COLUMNS = 'id, subject_id, type, title, content, source_note, source, sort_order';

export function toDTO(row: PassageRow): PassageDTO {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    content: row.content,
    sourceNote: row.source_note,
  };
}

export function getRow(id: string): PassageRow | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM passages WHERE id = ?`).get(id) as
    | PassageRow
    | undefined;
  return row ?? null;
}

export function rowsByIds(ids: string[]): PassageRow[] {
  if (ids.length === 0) return [];
  const placeholders = ids.map(() => '?').join(', ');
  const rows = db
    .prepare(`SELECT ${COLUMNS} FROM passages WHERE id IN (${placeholders})`)
    .all(...ids) as PassageRow[];
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.map((id) => byId.get(id)).filter((row): row is PassageRow => Boolean(row));
}

export function toDTOs(ids: string[]): PassageDTO[] {
  return rowsByIds(ids).map(toDTO);
}

/** 按科目 + 篇章类型列出篇 id（顺序稳定） */
export function listIds(subjectId: SubjectId, types: PassageType[]): string[] {
  if (types.length === 0) return [];
  const placeholders = types.map(() => '?').join(', ');
  const rows = db
    .prepare(
      `SELECT id FROM passages WHERE subject_id = ? AND type IN (${placeholders}) ORDER BY sort_order, id`,
    )
    .all(subjectId, ...types) as Array<{ id: string }>;
  return rows.map((row) => row.id);
}

export interface PassageWithCount {
  id: string;
  type: PassageType;
  title: string;
  questionCount: number;
  sortOrder: number;
}

export function listWithCounts(subjectId: SubjectId, types: QuestionType[]): PassageWithCount[] {
  const placeholders = types.map(() => '?').join(', ');
  const rows = db
    .prepare(
      `SELECT p.id AS id, p.type AS type, p.title AS title, p.sort_order AS sortOrder,
              (SELECT COUNT(*) FROM questions q WHERE q.passage_id = p.id) AS questionCount
         FROM passages p
        WHERE p.subject_id = ? AND p.type IN (${placeholders})
        ORDER BY p.sort_order, p.id`,
    )
    .all(subjectId, ...types) as PassageWithCount[];
  return rows;
}

export interface UpsertPassageInput {
  id: string;
  subjectId: SubjectId;
  type: PassageType;
  title: string;
  content: string;
  sourceNote: string | null;
  source: string | null;
  sortOrder: number;
}

/** 幂等 upsert（导入脚本用） */
export function upsertMany(items: UpsertPassageInput[]): number {
  const statement = db.prepare(
    `INSERT INTO passages (id, subject_id, type, title, content, source_note, source, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       subject_id  = excluded.subject_id,
       type        = excluded.type,
       title       = excluded.title,
       content     = excluded.content,
       source_note = excluded.source_note,
       source      = excluded.source,
       sort_order  = excluded.sort_order`,
  );
  for (const item of items) {
    statement.run(
      item.id,
      item.subjectId,
      item.type,
      item.title,
      item.content,
      item.sourceNote,
      item.source,
      item.sortOrder,
    );
  }
  return items.length;
}

export function listAllIds(subjectId: SubjectId): string[] {
  const rows = db
    .prepare('SELECT id FROM passages WHERE subject_id = ?')
    .all(subjectId) as Array<{ id: string }>;
  return rows.map((row) => row.id);
}

export function deleteByIds(ids: string[]): number {
  if (ids.length === 0) return 0;
  const statement = db.prepare('DELETE FROM passages WHERE id = ?');
  let removed = 0;
  for (const id of ids) removed += statement.run(id).changes;
  return removed;
}
