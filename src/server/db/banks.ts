/**
 * 题库对账 / 导入记录（GET /api/banks 与 /admin/banks 共用，只读）。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  BANK_EXPECTATION,
  EXPECTED_TOTAL,
  PENDING_BANK_FILE,
  PENDING_BANK_GROUPS,
  PENDING_TOTAL,
  SUBJECT_NAMES,
  TYPE_META,
} from '../../shared/constants.ts';
import type {
  BankAuditRow,
  BanksData,
  ImportLogItem,
  PendingBankItem,
  QuestionType,
  SubjectId,
} from '../../shared/types.ts';
import { newImportLogId } from '../lib/id.ts';
import { nowIso } from '../lib/time.ts';
import { db } from './index.ts';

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

// ---------------------------------------------------------------- 对账数据装配
interface PendingFilePayload {
  counts?: { total?: number };
  groups?: Array<{ group: string; count: number; reason?: string }>;
}

function readPending(): { file: string; count: number; items: PendingBankItem[] } {
  const fallback = {
    file: PENDING_BANK_FILE,
    count: PENDING_TOTAL,
    items: PENDING_BANK_GROUPS.map((group) => ({ ...group })),
  };
  const file = path.resolve(process.cwd(), 'data', 'pending', 'english4-no-answer.json');
  if (!fs.existsSync(file)) return fallback;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as PendingFilePayload;
    const items = (parsed.groups ?? []).map((group) => ({
      group: group.group,
      count: group.count,
      reason: group.reason ?? '原文件无答案',
    }));
    if (items.length === 0) return fallback;
    return {
      file: fallback.file,
      count: parsed.counts?.total ?? items.reduce((sum, item) => sum + item.count, 0),
      items,
    };
  } catch {
    return fallback;
  }
}

/** /api/banks 与 /admin/banks（纯 SSR）共用同一份对账数据，避免两处逻辑漂移 */
export function buildBanksData(): BanksData {
  const importedByKey = new Map(
    countsByType().map((row) => [`${row.subjectId}/${row.type}`, row.total]),
  );

  const audit: BankAuditRow[] = BANK_EXPECTATION.map((row) => {
    const imported = importedByKey.get(`${row.subjectId}/${row.type}`) ?? 0;
    const isPassage = TYPE_META[row.type].isPassage;
    return {
      subjectId: row.subjectId,
      subjectName: SUBJECT_NAMES[row.subjectId],
      type: row.type,
      label: TYPE_META[row.type].label,
      expected: row.expected,
      imported,
      ok: imported === row.expected,
      ...(row.type === 'judge' || row.type === 'single'
        ? { answerDistribution: answerDistribution(row.subjectId, row.type) }
        : {}),
      ...(isPassage ? { passageCount: passageCountByType(row.subjectId, row.type) } : {}),
    };
  });

  const importedTotal = audit.reduce((sum, row) => sum + row.imported, 0);
  return {
    audit,
    summary: {
      expected: EXPECTED_TOTAL,
      imported: importedTotal,
      ok: importedTotal === EXPECTED_TOTAL && audit.every((row) => row.ok),
    },
    pending: readPending(),
    imports: importLogs(20),
  };
}
