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
      `SELECT id FROM active_passages WHERE subject_id = ? AND type IN (${placeholders}) ORDER BY sort_order, id`,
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
              (SELECT COUNT(*) FROM active_questions q WHERE q.passage_id = p.id) AS questionCount
         FROM active_passages p
        WHERE p.subject_id = ? AND p.type IN (${placeholders})
        ORDER BY p.sort_order, p.id`,
    )
    .all(subjectId, ...types) as PassageWithCount[];
  return rows;
}
