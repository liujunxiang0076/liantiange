/**
 * questions 表访问层。
 *
 * 红线 D（答案不下发）：对外一律用 toDTO 的白名单投影，
 * answer / explanation 只能通过 getWithAnswer(id) 单题取出（判分用）。
 */
import { db } from './index.ts';
import { explanationReview } from './explanation-seeds.ts';
import {
  PASSAGE_TYPES,
  RANDOM_EXCLUDE_RECENT,
  isPassageType,
} from '../../shared/constants.ts';
import type {
  ExplanationData,
  Option,
  PassageType,
  QuestionDTO,
  QuestionType,
  SubjectId,
} from '../../shared/types.ts';

export interface QuestionRow {
  id: string;
  subject_id: SubjectId;
  passage_id: string | null;
  type: QuestionType;
  stem: string;
  options: string;
  answer: string;
  explanation: string | null;
  ai_generated: number;
  manual_note: string | null;
  source: string | null;
  sort_order: number;
}

const COLUMNS =
  'id, subject_id, passage_id, type, stem, options, answer, explanation, ai_generated, manual_note, source, sort_order';

function parseOptions(raw: string): Option[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is { key: unknown; text: unknown } => typeof item === 'object' && item !== null)
      .map((item) => ({ key: String(item.key ?? ''), text: String(item.text ?? '') }))
      .filter((item) => item.key.length > 0);
  } catch {
    return [];
  }
}

function parseAnswer(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map((item) => String(item));
    return [];
  } catch {
    return [];
  }
}

/** ★ DTO 白名单：物理上不含 answer / explanation */
export function toDTO(row: QuestionRow, index: number): QuestionDTO {
  return {
    id: row.id,
    type: row.type,
    stem: row.stem,
    options: parseOptions(row.options),
    passageId: row.passage_id,
    sortOrder: row.sort_order,
    index,
  };
}

export function getRow(id: string): QuestionRow | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM questions WHERE id = ?`).get(id) as
    | QuestionRow
    | undefined;
  return row ?? null;
}

export function toExplanation(row: Pick<QuestionRow, 'id' | 'explanation' | 'ai_generated' | 'manual_note'>): ExplanationData {
  const manual = row.manual_note?.trim() || undefined;
  const review = explanationReview.find((entry) => entry.id === row.id)?.issue;
  return {
    explanation: row.explanation?.trim() || null,
    aiGenerated: row.ai_generated === 1,
    ...(manual || review ? { notes: { manual, review } } : {}),
  };
}

export interface QuestionWithAnswer extends ExplanationData {
  id: string;
  type: QuestionType;
  subjectId: SubjectId;
  passageId: string | null;
  stem: string;
  options: Option[];
  answer: string[];
  source: string | null;
}

/** 仅判分链路使用 */
export function getWithAnswer(id: string): QuestionWithAnswer | null {
  const row = getRow(id);
  if (!row) return null;
  return {
    id: row.id,
    type: row.type,
    subjectId: row.subject_id,
    passageId: row.passage_id,
    stem: row.stem,
    options: parseOptions(row.options),
    answer: parseAnswer(row.answer),
    ...toExplanation(row),
    source: row.source,
  };
}

/** 按 id 列表取行，保持入参顺序 */
export function rowsByIds(ids: string[]): QuestionRow[] {
  if (ids.length === 0) return [];
  const placeholders = ids.map(() => '?').join(', ');
  const rows = db
    .prepare(`SELECT ${COLUMNS} FROM questions WHERE id IN (${placeholders})`)
    .all(...ids) as QuestionRow[];
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.map((id) => byId.get(id)).filter((row): row is QuestionRow => Boolean(row));
}

export function listExplanationAnnotations() {
  const manualIds = db.prepare("SELECT id FROM questions WHERE NULLIF(TRIM(manual_note), '') IS NOT NULL ORDER BY id")
    .pluck().all() as string[];
  const ids = new Set([...explanationReview.map((entry) => entry.id), ...manualIds]);
  return rowsByIds([...ids]).map((row) => ({
    id: row.id, stem: row.stem, answer: parseAnswer(row.answer), notes: toExplanation(row).notes,
  }));
}

export function toDTOs(ids: string[], startIndex = 0): QuestionDTO[] {
  return rowsByIds(ids).map((row, offset) => toDTO(row, startIndex + offset));
}

export function countByType(subjectId: SubjectId): Array<{ type: QuestionType; total: number }> {
  const rows = db
    .prepare(
      'SELECT type AS type, COUNT(*) AS total FROM questions WHERE subject_id = ? GROUP BY type',
    )
    .all(subjectId) as Array<{ type: QuestionType; total: number }>;
  return rows;
}

export function countTotal(subjectId: SubjectId): number {
  const row = db
    .prepare('SELECT COUNT(*) AS c FROM questions WHERE subject_id = ?')
    .get(subjectId) as { c: number } | undefined;
  return row?.c ?? 0;
}

export function countAll(): number {
  const row = db.prepare('SELECT COUNT(*) AS c FROM questions').get() as { c: number } | undefined;
  return row?.c ?? 0;
}

// ---------------------------------------------------------------- 取题
export interface PickFilter {
  subjectId: SubjectId;
  types: QuestionType[];
  passageId?: string | null;
  limit: number;
  offset?: number;
}

function buildTypeClause(types: QuestionType[]): { sql: string; params: string[] } {
  if (types.length === 0) return { sql: '', params: [] };
  return { sql: ` AND type IN (${types.map(() => '?').join(', ')})`, params: types };
}

/** 建练习组按未答比例从高到低选；一篇内的小题始终一起进组。 */
export function pickPracticeIds(filter: PickFilter & {
  userId: string;
  mode: 'sequential' | 'random';
  excludeRecent?: boolean;
}): string[] {
  const types = buildTypeClause(filter.types);
  const params: unknown[] = [filter.userId, filter.subjectId, ...types.params];
  let conditions = types.sql;
  if (filter.passageId) {
    conditions += ' AND passage_id = ?';
    params.push(filter.passageId);
  }
  if (filter.mode === 'random' && filter.excludeRecent !== false) {
    // 随机散题沿用最近作答排除规则；按篇抽取时不能排掉篇内的个别题。
    conditions += ` AND (passage_id IS NOT NULL OR id NOT IN (
      SELECT question_id FROM attempts WHERE user_id = ? AND json_array_length(user_answer) > 0
      ORDER BY created_at DESC, rowid DESC LIMIT ?
    ))`;
    params.push(filter.userId, RANDOM_EXCLUDE_RECENT);
  }
  const order = filter.mode === 'random'
    ? 'RANDOM()'
    : 'MAX(a.last_answered), COALESCE(p.sort_order, MIN(q.sort_order)), COALESCE(q.passage_id, q.id)';
  const units = db.prepare(
    `WITH answered AS (
       SELECT question_id, MAX(created_at) AS last_answered FROM attempts
       WHERE user_id = ? AND json_array_length(user_answer) > 0 GROUP BY question_id
     ), candidates AS (
       SELECT id, passage_id, sort_order FROM questions WHERE subject_id = ?${conditions}
     )
     SELECT json_group_array(q.id ORDER BY q.sort_order, q.id) AS ids
     FROM candidates q
     LEFT JOIN answered a ON a.question_id = q.id
     LEFT JOIN passages p ON p.id = q.passage_id
     GROUP BY q.passage_id, COALESCE(q.passage_id, q.id)
     ORDER BY 1.0 * COUNT(a.question_id) / COUNT(*), ${order}
     LIMIT ?`,
  ).all(...params, filter.limit) as Array<{ ids: string }>;

  const ids: string[] = [];
  for (const unit of units) {
    ids.push(...(JSON.parse(unit.ids) as string[]));
    if (ids.length >= filter.limit) break;
  }
  return ids;
}

/** 顺序取题（非篇章题或混题型） */
export function pickSequential(filter: PickFilter): string[] {
  const typeClause = buildTypeClause(filter.types);
  const params: unknown[] = [filter.subjectId, ...typeClause.params];
  let sql = `SELECT id FROM questions WHERE subject_id = ?${typeClause.sql}`;
  if (filter.passageId) {
    sql += ' AND passage_id = ?';
    params.push(filter.passageId);
  }
  sql += ' ORDER BY sort_order, id LIMIT ? OFFSET ?';
  params.push(filter.limit, filter.offset ?? 0);
  const rows = db.prepare(sql).all(...params) as Array<{ id: string }>;
  return rows.map((row) => row.id);
}

/** 随机取题，默认排除该用户最近 120 条作答过的题 */
export function pickRandom(filter: PickFilter & { userId: string | null; excludeRecent?: boolean }): string[] {
  const typeClause = buildTypeClause(filter.types);
  const params: unknown[] = [filter.subjectId, ...typeClause.params];
  let sql = `SELECT id FROM questions WHERE subject_id = ?${typeClause.sql}`;
  if (filter.passageId) {
    sql += ' AND passage_id = ?';
    params.push(filter.passageId);
  }
  const excludeRecent = filter.excludeRecent ?? true;
  if (excludeRecent && filter.userId) {
    sql +=
      ' AND id NOT IN (SELECT question_id FROM (SELECT question_id FROM attempts WHERE user_id = ? ORDER BY created_at DESC LIMIT ?))';
    params.push(filter.userId, RANDOM_EXCLUDE_RECENT);
  }
  sql += ' ORDER BY RANDOM() LIMIT ?';
  params.push(filter.limit);
  const rows = db.prepare(sql).all(...params) as Array<{ id: string }>;
  return rows.map((row) => row.id);
}

/** 整篇取题：按篇章顺序取若干篇，返回篇 id 与题 id（篇内按 sort_order） */
export function pickWholePassages(
  subjectId: SubjectId,
  types: QuestionType[],
  passageLimit: number,
  passageOffset = 0,
): { passageIds: string[]; questionIds: string[] } {
  const passageTypes = types.filter((type) => isPassageType(type)) as PassageType[];
  const effective = passageTypes.length > 0 ? passageTypes : [...PASSAGE_TYPES];
  const placeholders = effective.map(() => '?').join(', ');
  const passageRows = db
    .prepare(
      `SELECT id FROM passages WHERE subject_id = ? AND type IN (${placeholders})
       ORDER BY sort_order, id LIMIT ? OFFSET ?`,
    )
    .all(subjectId, ...effective, passageLimit, passageOffset) as Array<{ id: string }>;
  const passageIds = passageRows.map((row) => row.id);
  const questionIds: string[] = [];
  for (const passageId of passageIds) {
    const rows = db
      .prepare('SELECT id FROM questions WHERE passage_id = ? ORDER BY sort_order, id')
      .all(passageId) as Array<{ id: string }>;
    for (const row of rows) questionIds.push(row.id);
  }
  return { passageIds, questionIds };
}

/** 随机整篇取题（组卷用：英语按篇章整篇抽，不拆散） */
export function pickPassagesRandom(
  subjectId: SubjectId,
  types: QuestionType[],
  passageCount: number,
): { passageIds: string[]; questionIds: string[] } {
  const effective = types.length > 0 ? types : [...PASSAGE_TYPES];
  const placeholders = effective.map(() => '?').join(', ');
  const rows = db
    .prepare(
      `SELECT id FROM passages WHERE subject_id = ? AND type IN (${placeholders}) ORDER BY sort_order, id`,
    )
    .all(subjectId, ...effective) as Array<{ id: string }>;
  const passageIds = shuffle(rows.map((row) => row.id)).slice(0, passageCount);
  const questionIds: string[] = [];
  for (const passageId of passageIds) {
    const questions = db
      .prepare('SELECT id FROM questions WHERE passage_id = ? ORDER BY sort_order, id')
      .all(passageId) as Array<{ id: string }>;
    for (const question of questions) questionIds.push(question.id);
  }
  return { passageIds, questionIds };
}

/**
 * 题库浏览的顺序与分页独立于新练习组的作答优先级。
 * - 有 passageId：该篇全部题
 * - 全是篇章题型：整篇成组（返回完整篇章，不会出现半篇）
 * - 其他：按 sort_order 顺序 / 随机
 */
export function pickIds(
  filter: PickFilter & {
    mode: 'sequential' | 'random';
    userId: string | null;
    excludeRecent?: boolean;
  },
): string[] {
  if (filter.passageId) {
    const rows = db
      .prepare('SELECT id FROM questions WHERE passage_id = ? ORDER BY sort_order, id LIMIT ?')
      .all(filter.passageId, filter.limit) as Array<{ id: string }>;
    return rows.map((row) => row.id);
  }
  const allPassageTypes =
    filter.types.length > 0 && filter.types.every((type) => isPassageType(type));
  if (allPassageTypes) {
    // 以「篇」为单位累计到 >= limit，保证篇完整
    const sizes = db
      .prepare(
        `SELECT p.id AS id, p.sort_order AS sortOrder,
                (SELECT COUNT(*) FROM questions q WHERE q.passage_id = p.id) AS cnt
           FROM passages p
          WHERE p.subject_id = ? AND p.type IN (${filter.types.map(() => '?').join(', ')})
          ORDER BY p.sort_order, p.id`,
      )
      .all(filter.subjectId, ...filter.types) as Array<{ id: string; cnt: number }>;
    const ordered = filter.mode === 'random' ? shuffle(sizes) : sizes;
    const chosen: string[] = [];
    let count = 0;
    for (const passage of ordered) {
      if (count >= filter.limit) break;
      chosen.push(passage.id);
      count += passage.cnt;
    }
    const questionIds: string[] = [];
    for (const passageId of chosen) {
      const rows = db
        .prepare('SELECT id FROM questions WHERE passage_id = ? ORDER BY sort_order, id')
        .all(passageId) as Array<{ id: string }>;
      for (const row of rows) questionIds.push(row.id);
    }
    return questionIds;
  }
  if (filter.mode === 'random') {
    return pickRandom({
      ...filter,
      userId: filter.userId,
      excludeRecent: filter.excludeRecent,
    });
  }
  return pickSequential(filter);
}

function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const a = copy[i];
    const b = copy[j];
    if (a !== undefined && b !== undefined) {
      copy[i] = b;
      copy[j] = a;
    }
  }
  return copy;
}

// ---------------------------------------------------------------- 导入（写入）
export interface UpsertQuestionInput {
  id: string;
  subjectId: SubjectId;
  passageId: string | null;
  type: QuestionType;
  stem: string;
  options: Option[];
  answer: string[];
  explanation: string | null;
  source: string | null;
  sortOrder: number;
}

const INSERT_SQL = `INSERT INTO questions
  (id, subject_id, passage_id, type, stem, options, answer, explanation, manual_note, source, sort_order, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    subject_id  = excluded.subject_id,
    passage_id  = excluded.passage_id,
    type        = excluded.type,
    stem        = excluded.stem,
    options     = excluded.options,
    answer      = excluded.answer,
    manual_note = COALESCE(NULLIF(TRIM(excluded.manual_note), ''), questions.manual_note),
    explanation = CASE WHEN questions.ai_generated = 1 THEN questions.explanation
      ELSE COALESCE(NULLIF(TRIM(excluded.explanation), ''), questions.explanation) END,
    source      = excluded.source,
    sort_order  = excluded.sort_order`;

export function upsertMany(items: UpsertQuestionInput[], createdAt: string): number {
  const statement = db.prepare(INSERT_SQL);
  for (const item of items) {
    statement.run(
      item.id,
      item.subjectId,
      item.passageId,
      item.type,
      item.stem,
      JSON.stringify(item.options),
      JSON.stringify(item.answer),
      item.explanation,
      item.explanation,
      item.source,
      item.sortOrder,
      createdAt,
    );
  }
  return items.length;
}

export function listAllIds(subjectId: SubjectId): string[] {
  const rows = db
    .prepare('SELECT id FROM questions WHERE subject_id = ?')
    .all(subjectId) as Array<{ id: string }>;
  return rows.map((row) => row.id);
}

export function deleteByIds(ids: string[]): number {
  if (ids.length === 0) return 0;
  const statement = db.prepare('DELETE FROM questions WHERE id = ?');
  let removed = 0;
  for (const id of ids) removed += statement.run(id).changes;
  return removed;
}
