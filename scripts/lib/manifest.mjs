/**
 * 应然题量清单（data/banks/manifest.json）——供 /admin/banks 对账页读取。
 * 唯一来源是 src/shared/constants.ts 的 BANK_EXPECTATION，避免两处维护。
 */
import path from 'node:path';
import {
  BANK_EXPECTATION,
  EXPECTED_TOTAL,
  PENDING_BANK_FILE,
  PENDING_BANK_GROUPS,
  PENDING_TOTAL,
  SUBJECT_NAMES,
  TYPE_META,
} from '../../src/shared/constants.ts';
import { projectRoot, writeJsonFile } from './io.mjs';

export function buildManifest() {
  const subjects = ['autocontrol', 'english4'].map((subjectId) => {
    const rows = BANK_EXPECTATION.filter((row) => row.subjectId === subjectId);
    return {
      subjectId,
      subjectName: SUBJECT_NAMES[subjectId],
      expected: rows.reduce((sum, row) => sum + row.expected, 0),
      types: rows.map((row) => ({
        type: row.type,
        label: TYPE_META[row.type].label,
        expected: row.expected,
        ...(row.passageCount === undefined ? {} : { passageCount: row.passageCount }),
        ...(row.answerDistribution === undefined
          ? {}
          : { answerDistribution: row.answerDistribution }),
      })),
    };
  });

  return {
    generatedAt: new Date().toISOString(),
    expectedTotal: EXPECTED_TOTAL,
    pendingTotal: PENDING_TOTAL,
    subjects,
    pending: {
      file: PENDING_BANK_FILE,
      count: PENDING_TOTAL,
      groups: PENDING_BANK_GROUPS.map((group) => ({ ...group })),
    },
  };
}

export async function writeManifest() {
  const file = path.join(projectRoot(), 'data', 'banks', 'manifest.json');
  await writeJsonFile(file, buildManifest());
  return file;
}
