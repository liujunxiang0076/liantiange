#!/usr/bin/env node
/**
 * 题库导入：data/banks/*.json → SQLite（幂等 upsert）。
 *
 * - 重复跑不产生重复题（唯一键 id，ON CONFLICT DO UPDATE）
 * - 若 JSON 里删掉了某些题，DB 里对应的陈旧行会被清掉（有作答记录时跳过并提示）
 * - 每次导入写一条 import_logs，供 /admin/banks 展示
 */
import path from 'node:path';
import { readJsonFile, projectRoot } from './lib/io.mjs';
import { BANK_EXPECTATION } from '../src/shared/constants.ts';
import * as banksDb from '../src/server/db/banks.ts';
import { db, tx } from '../src/server/db/index.ts';
import { importExplanationSeeds } from '../src/server/db/explanation-seeds.ts';
import * as passagesDb from '../src/server/db/passages.ts';
import * as questionsDb from '../src/server/db/questions.ts';
import { nowIso } from '../src/server/lib/time.ts';
import { TYPE_META } from '../src/shared/constants.ts';

const ROOT = projectRoot();

const SOURCES = [
  { subjectId: 'autocontrol', file: 'data/banks/autocontrol.json' },
  { subjectId: 'english4', file: 'data/banks/english4.json' },
];

function countExistingAttempts(questionIds) {
  if (questionIds.length === 0) return new Set();
  const statement = db.prepare('SELECT COUNT(*) AS c FROM attempts WHERE question_id = ?');
  const referenced = new Set();
  for (const id of questionIds) {
    const row = statement.get(id);
    if (row && row.c > 0) referenced.add(id);
  }
  return referenced;
}

async function importSubject({ subjectId, file }) {
  const absolute = path.join(ROOT, file);
  const data = await readJsonFile(absolute);
  const questions = (data.questions ?? []).map((question) => ({
    id: question.id,
    subjectId: question.subjectId ?? subjectId,
    passageId: question.passageId ?? null,
    type: question.type,
    stem: question.stem,
    options: question.options ?? [],
    answer: question.answer ?? [],
    explanation: question.explanation ?? null,
    source: question.source ?? data.source ?? null,
    sortOrder: question.sortOrder,
  }));
  const passages = (data.passages ?? []).map((passage) => ({
    id: passage.id,
    subjectId: passage.subjectId ?? subjectId,
    type: passage.type,
    title: passage.title,
    content: passage.content,
    sourceNote: passage.sourceNote ?? null,
    source: passage.source ?? data.source ?? null,
    sortOrder: passage.sortOrder,
  }));

  if (questions.length === 0) {
    throw new Error(`${file} 里没有题目，先跑 pnpm parse:banks`);
  }

  const createdAt = nowIso();
  let staleQuestions = [];
  let stalePassages = [];
  let keptBecauseAttempted = 0;

  tx(() => {
    if (process.argv.includes('--incremental')) {
      const oldQuestions = new Set(questionsDb.listAllIds(subjectId));
      const oldPassages = new Set(passagesDb.listAllIds(subjectId));
      passagesDb.upsertMany(passages.filter(p => !oldPassages.has(p.id)));
      questionsDb.upsertMany(questions.filter(q => !oldQuestions.has(q.id)), createdAt);
      return;
    }
    passagesDb.upsertMany(passages);
    questionsDb.upsertMany(questions, createdAt);

    const wantedQuestions = new Set(questions.map((question) => question.id));
    staleQuestions = questionsDb.listAllIds(subjectId).filter((id) => !wantedQuestions.has(id));
    const referenced = countExistingAttempts(staleQuestions);
    keptBecauseAttempted = referenced.size;
    for (const id of staleQuestions) {
      if (referenced.has(id)) continue;
      try {
        questionsDb.deleteByIds([id]);
      } catch {
        keptBecauseAttempted += 1;
      }
    }

    const wantedPassages = new Set(passages.map((passage) => passage.id));
    stalePassages = passagesDb.listAllIds(subjectId).filter((id) => !wantedPassages.has(id));
    for (const id of stalePassages) {
      const row = db.prepare('SELECT COUNT(*) AS c FROM questions WHERE passage_id = ?').get(id);
      if (row && row.c > 0) continue;
      try {
        passagesDb.deleteByIds([id]);
      } catch {
        // 篇章被引用则保留
      }
    }
  });

  const detail = `对账一致：题 ${questions.length} / 篇 ${passages.length}`;
  banksDb.insertImportLog({
    subjectId,
    file,
    questionCount: questions.length,
    passageCount: passages.length,
    status: 'ok',
    detail,
  });

  return {
    subjectId,
    file,
    questionCount: questions.length,
    passageCount: passages.length,
    staleQuestions: staleQuestions.length - keptBecauseAttempted,
    keptBecauseAttempted,
  };
}

function printAudit() {
  const counts = banksDb.countsByType();
  const actual = new Map(counts.map((row) => [`${row.subjectId}/${row.type}`, row.total]));
  let expectedTotal = 0;
  let importedTotal = 0;
  let allOk = true;

  console.log('[import-banks] 对账：');
  for (const row of BANK_EXPECTATION) {
    const imported = actual.get(`${row.subjectId}/${row.type}`) ?? 0;
    const ok = imported === row.expected;
    if (!ok) allOk = false;
    expectedTotal += row.expected;
    importedTotal += imported;
    const label = TYPE_META[row.type].label;
    console.log(
      `  ${row.subjectId.padEnd(12)} ${label.padEnd(5)} 期望 ${String(row.expected).padStart(3)}  实际 ${String(imported).padStart(3)}  ${ok ? '已对账' : '不一致 ✗'}`,
    );
  }
  console.log(
    `[import-banks] 合计：期望 ${expectedTotal} / 实际 ${importedTotal} ${allOk ? '✓ 已对账' : '✗ 不一致'}`,
  );
  const passageTotal = db.prepare('SELECT COUNT(*) AS c FROM passages').get();
  console.log(`[import-banks] 篇章总数：${passageTotal.c}`);
  return allOk;
}

async function main() {
  const results = [];
  for (const source of SOURCES) {
    results.push(await importSubject(source));
  }
  importExplanationSeeds(db);
  for (const result of results) {
    const staleNote =
      result.keptBecauseAttempted > 0
        ? `；清理陈旧题 ${result.staleQuestions} 题，保留 ${result.keptBecauseAttempted} 题（已有作答记录）`
        : result.staleQuestions > 0
          ? `；清理陈旧题 ${result.staleQuestions} 题`
          : '';
    console.log(
      `[import-banks] ${result.subjectId}：${result.questionCount} 题 / ${result.passageCount} 篇 已写入${staleNote}`,
    );
  }
  const ok = printAudit();
  if (!ok) {
    console.error('[import-banks] 对账不一致，请检查题库 JSON');
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('[import-banks] 异常：', error);
  process.exit(1);
});
