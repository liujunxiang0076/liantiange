import { readFileSync } from 'node:fs';
import { summarizeBank } from '../../src/server/lib/bank-content.ts';
import { BANK_EXPECTATION, EXPECTED_TOTAL } from '../../src/shared/constants.ts';

export function readBankSources() {
  return ['autocontrol', 'english4'].map(subjectId => {
    const file = `data/banks/${subjectId}.json`;
    const bank = JSON.parse(readFileSync(file, 'utf8'));
    const questions = (bank.questions ?? []).map(q => ({
      ...q, subjectId: q.subjectId ?? subjectId, options: q.options ?? [],
    }));
    const passages = (bank.passages ?? []).map(p => ({ ...p, subjectId: p.subjectId ?? subjectId }));
    return { ...bank, file, subjectId, questions, passages };
  });
}

export function sourceSummary(banks) {
  return summarizeBank(banks.flatMap(b => b.questions), banks.flatMap(b => b.passages));
}

export function checkReleaseCounts(bank) {
  for (const { subjectId, type, expected } of BANK_EXPECTATION) {
    const key = `${subjectId}/${type}`;
    if (bank.byType[key] !== expected) throw new Error(`${key} 应为 ${expected}，实为 ${bank.byType[key] ?? 0}`);
  }
  const passages = BANK_EXPECTATION.reduce((n, row) => n + (row.passageCount ?? 0), 0);
  if (bank.total !== EXPECTED_TOTAL || bank.englishPassages !== passages) {
    throw new Error(`应有 ${EXPECTED_TOTAL} 题、英语 ${passages} 篇，实为 ${bank.total} 题、${bank.englishPassages} 篇`);
  }
}
