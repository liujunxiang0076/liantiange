import { isDeepStrictEqual } from 'node:util';
import { importExplanationSeeds } from '../../src/server/db/explanation-seeds.ts';
import { readBankSummary } from '../../src/server/lib/bank-content.ts';
import { newImportLogId } from '../../src/server/lib/id.ts';
import { checkReleaseCounts } from './bank-source.mjs';

// 组和试卷中的题号是 JSON 数组，没有 SQLite 外键替它们保护历史。
function retireMissing(db, table, subjectId, wanted, at) {
  const missing = db.prepare(`SELECT id FROM ${table} WHERE subject_id = ? AND retired_at IS NULL
    AND id NOT IN (SELECT value FROM json_each(?)) ORDER BY id`).pluck().all(subjectId, JSON.stringify(wanted));
  const references = table === 'questions' && db.prepare(`SELECT
    (SELECT count(*) FROM attempts WHERE question_id = @id) AS attempts,
    (SELECT count(*) FROM favorites WHERE question_id = @id) AS favorites,
    (SELECT count(*) FROM wrong_book WHERE question_id = @id) AS wrongBook,
    (SELECT count(*) FROM practice_groups g, json_each(g.question_ids) j
      WHERE j.value = @id AND g.finished_at IS NULL) AS openGroups,
    (SELECT count(*) FROM practice_groups g, json_each(g.question_ids) j
      WHERE j.value = @id AND g.finished_at IS NOT NULL) AS finishedGroups,
    (SELECT count(*) FROM exams e, json_each(e.question_ids) j WHERE j.value = @id) AS exams`);
  const retire = db.prepare(`UPDATE ${table} SET retired_at = ? WHERE id = ?`);
  return missing.map(id => {
    const history = references ? references.get({ id }) : {};
    retire.run(at, id);
    return { id, ...history };
  });
}

function importSubject(db, bank, at, incremental) {
  const { subjectId, file, questions, passages } = bank;
  const passage = db.prepare(`INSERT INTO passages
    (id, subject_id, type, title, content, source_note, source, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO ${incremental ? 'NOTHING' : `UPDATE SET subject_id = excluded.subject_id, type = excluded.type,
    title = excluded.title, content = excluded.content, source_note = excluded.source_note,
    source = excluded.source, sort_order = excluded.sort_order, retired_at = NULL`}`);
  for (const p of passages) {
    passage.run(p.id, subjectId, p.type, p.title, p.content, p.sourceNote ?? null, p.source ?? bank.source ?? null, p.sortOrder);
  }

  const question = db.prepare(`INSERT INTO questions
    (id, subject_id, passage_id, type, stem, options, answer, explanation, manual_note, source, sort_order, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO ${incremental ? 'NOTHING' : `UPDATE SET subject_id = excluded.subject_id,
    passage_id = excluded.passage_id, type = excluded.type, stem = excluded.stem, options = excluded.options,
    ai_review_required = CASE WHEN questions.ai_generated = 1 AND NULLIF(TRIM(questions.explanation), '') IS NOT NULL
      AND json(questions.answer) <> json(excluded.answer) THEN 1 ELSE questions.ai_review_required END,
    answer = excluded.answer, manual_note = COALESCE(NULLIF(TRIM(excluded.manual_note), ''), questions.manual_note),
    explanation = CASE WHEN questions.ai_generated = 1 THEN questions.explanation
      ELSE COALESCE(NULLIF(TRIM(excluded.explanation), ''), questions.explanation) END,
    source = excluded.source, sort_order = excluded.sort_order, retired_at = NULL`}`);
  for (const q of questions) {
    question.run(q.id, subjectId, q.passageId ?? null, q.type, q.stem, JSON.stringify(q.options ?? []),
      JSON.stringify(q.answer), q.explanation ?? null, q.explanation ?? null, q.source ?? bank.source ?? null, q.sortOrder, at);
  }

  const retiredQuestions = incremental ? [] : retireMissing(db, 'questions', subjectId, questions.map(q => q.id), at);
  const retiredPassages = incremental ? [] : retireMissing(db, 'passages', subjectId, passages.map(p => p.id), at);
  const review = db.prepare('SELECT id FROM active_questions WHERE subject_id = ? AND ai_review_required = 1 ORDER BY id')
    .pluck().all(subjectId);
  return { subjectId, file, retiredQuestions, retiredPassages, review };
}

/** 调用方持有 IMMEDIATE 事务；两科的变更、复算与成功记录一起提交。 */
export function importBanks(db, banks, expected, incremental = false) {
  const at = new Date().toISOString();
  const reports = banks.map(bank => importSubject(db, bank, at, incremental));
  importExplanationSeeds(db);
  const actual = readBankSummary(db);
  checkReleaseCounts(actual);
  if (!incremental && !isDeepStrictEqual(actual, expected)) {
    throw new Error(`BANK_MISMATCH 导入后复算失败 expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)}`);
  }
  const log = db.prepare(`INSERT INTO import_logs (id, subject_id, file, question_count, passage_count, status, detail, created_at)
    VALUES (?, ?, ?, ?, ?, 'ok', ?, ?)`);
  for (const [index, report] of reports.entries()) {
    const bank = banks[index];
    const detail = [`已对账：${bank.questions.length} 题 / ${bank.passages.length} 篇，SHA-256 ${actual.digest}`];
    for (const q of report.retiredQuestions) {
      detail.push(`归档 ${q.id}（作答 ${q.attempts}、收藏 ${q.favorites}、错题 ${q.wrongBook}、未结组 ${q.openGroups}、历史组 ${q.finishedGroups}、试卷 ${q.exams}）`);
    }
    if (report.retiredPassages.length) detail.push('归档篇章 ' + report.retiredPassages.map(p => p.id).join('、'));
    if (report.review.length) detail.push('AI 解析待复核 ' + report.review.join('、'));
    log.run(newImportLogId(), report.subjectId, report.file, bank.questions.length, bank.passages.length, detail.join('。'), at);
  }
  return { actual, reports };
}
