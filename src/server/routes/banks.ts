/**
 * GET /api/banks —— 对账 + 待补充清单 + 导入记录（只读，ARCHITECTURE 4.3.7）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import {
  BANK_EXPECTATION,
  EXPECTED_TOTAL,
  PENDING_BANK_FILE,
  PENDING_BANK_GROUPS,
  PENDING_TOTAL,
  SUBJECT_NAMES,
  TYPE_META,
} from '../../shared/constants.ts';
import type { BankAuditRow, BanksData, PendingBankItem } from '../../shared/types.ts';
import { requireUserId } from '../context.ts';
import type { AppEnv } from '../context.ts';
import * as banksDb from '../db/banks.ts';
import { requireSession } from '../middleware/auth.ts';
import { ok } from '../respond.ts';

export const bankRoutes = new Hono<AppEnv>();

bankRoutes.use('*', requireSession);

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

bankRoutes.get('/', (c) => {
  requireUserId(c);

  const importedByKey = new Map(
    banksDb.countsByType().map((row) => [`${row.subjectId}/${row.type}`, row.total]),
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
        ? { answerDistribution: banksDb.answerDistribution(row.subjectId, row.type) }
        : {}),
      ...(isPassage ? { passageCount: banksDb.passageCountByType(row.subjectId, row.type) } : {}),
    };
  });

  const importedTotal = audit.reduce((sum, row) => sum + row.imported, 0);
  const payload: BanksData = {
    audit,
    summary: {
      expected: EXPECTED_TOTAL,
      imported: importedTotal,
      ok: importedTotal === EXPECTED_TOTAL && audit.every((row) => row.ok),
    },
    pending: readPending(),
    imports: banksDb.importLogs(20),
  };
  return ok(c, payload);
});
