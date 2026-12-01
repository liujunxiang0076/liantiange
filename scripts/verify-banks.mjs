#!/usr/bin/env node
/**
 * 题库校验 + 对账报告（T07）。
 *
 * 硬断言（对不上就非 0 退出，绝不静默放过）：
 *   自控 283 = 判断 139（对 64 / 错 75）+ 单选 100（A/B/C/D 各 25）+ 多选 44
 *   英语 280 = 篇章题 140 + 语法 75 + 翻译 60 + 找不同 5（含示例 1）
 *   待补充 0
 */
import path from 'node:path';
import { readJsonFile, writeJsonFile, projectRoot } from './lib/io.mjs';
import { isDeepStrictEqual } from 'node:util';
import { buildManifest } from './lib/manifest.mjs';
import { readBankSources, sourceSummary, checkReleaseCounts } from './lib/bank-source.mjs';
import { buildAppVersion, releaseFile } from '../src/server/lib/release.ts';
import { BANK_EXPECTATION, PENDING_BANK_GROUPS, PENDING_TOTAL, TYPE_META } from '../src/shared/constants.ts';

const ROOT = projectRoot();
const PENDING_FILE = path.join(ROOT, 'data', 'pending', 'english4-no-answer.json');

const problems = [];
const notes = [];

function fail(message) {
  problems.push(message);
}

function countBy(list, key) {
  const out = {};
  for (const item of list) {
    const value = typeof key === 'function' ? key(item) : item[key];
    out[value] = (out[value] ?? 0) + 1;
  }
  return out;
}

function checkQuestions(subjectId, questions) {
  const ids = new Set();
  const sortOrders = new Set();
  for (const question of questions) {
    if (question.subjectId !== subjectId) fail(`题目 ${question.id} 科目与来源不符`);
    if (!question.id) fail(`${subjectId}：存在没有 id 的题目`);
    if (ids.has(question.id)) fail(`${subjectId}：题目 id 重复 ${question.id}`);
    ids.add(question.id);
    if (!question.stem || question.stem.trim().length === 0) {
      fail(`${subjectId}：题干为空 ${question.id}`);
    }
    if (!Array.isArray(question.answer) || question.answer.length === 0) {
      fail(`${subjectId}：答案为空 ${question.id}`);
    }
    if (sortOrders.has(question.sortOrder)) {
      fail(`${subjectId}：sortOrder 重复 ${question.sortOrder}（${question.id}）`);
    }
    sortOrders.add(question.sortOrder);
    const needsOptions = TYPE_META[question.type]?.hasOptions;
    if (needsOptions) {
      const keys = (question.options ?? []).map((option) => option.key);
      if (keys.length < 2) fail(`${subjectId}：选项少于 2 个 ${question.id}`);
      if (new Set(keys).size !== keys.length) fail(`${subjectId}：选项键重复 ${question.id}`);
      for (const key of question.answer) {
        if (!keys.includes(key)) fail(`${subjectId}：答案 ${key} 不在选项内 ${question.id}`);
      }
    } else if ((question.options ?? []).length > 0) {
      fail(`${subjectId}：判断题不应带选项 ${question.id}`);
    }
    if (question.type === 'multiple' && !Array.isArray(question.answer)) {
      fail(`${subjectId}：多选答案必须是数组 ${question.id}`);
    }
  }
}

function checkPassages(subjectId, passages, questions) {
  const passageIds = new Set();
  for (const passage of passages) {
    if (passage.subjectId !== subjectId) fail(`篇章 ${passage.id} 科目与来源不符`);
    if (passageIds.has(passage.id)) fail(`${subjectId}：篇章 id 重复 ${passage.id}`);
    passageIds.add(passage.id);
    if (!passage.content || passage.content.trim().length === 0) {
      fail(`${subjectId}：篇章正文为空 ${passage.id}`);
    }
    const owned = questions.filter((question) => question.passageId === passage.id);
    if (owned.length !== passage.questionCount) {
      fail(
        `${subjectId}：篇章 ${passage.id} 声明 ${passage.questionCount} 题，实际挂载 ${owned.length} 题`,
      );
    }
  }
  for (const question of questions) {
    if (question.passageId && !passageIds.has(question.passageId)) {
      fail(`${subjectId}：题目 ${question.id} 指向不存在的篇章 ${question.passageId}`);
    }
  }
}

async function main() {
  const [autocontrol, english4] = readBankSources();
  const pending = await readJsonFile(PENDING_FILE);

  // ---- 结构校验
  checkQuestions('autocontrol', autocontrol.questions);
  checkQuestions('english4', english4.questions);
  checkPassages('autocontrol', autocontrol.passages, autocontrol.questions);
  checkPassages('english4', english4.passages, english4.questions);
  for (const field of ['passages', 'questions']) {
    const ids = [...autocontrol[field], ...english4[field]].map(row => row.id);
    if (new Set(ids).size !== ids.length) fail(`${field} 在两科中存在重复 ID`);
  }

  const acQuestions = autocontrol.questions;
  const enQuestions = english4.questions;
  const enPassages = english4.passages;

  const acByType = countBy(acQuestions, 'type');
  const enByType = countBy(enQuestions, 'type');
  const enPassageByType = countBy(enPassages, 'type');

  const acJudge = acByType.judge ?? 0;
  const acSingle = acByType.single ?? 0;
  const acMultiple = acByType.multiple ?? 0;
  const enCloze = enByType.cloze ?? 0;
  const enRJudge = enByType.reading_judge ?? 0;
  const enRChoice = enByType.reading_choice ?? 0;

  const judgeAnswers = countBy(
    acQuestions.filter((question) => question.type === 'judge'),
    (question) => question.answer[0],
  );
  const singleAnswers = countBy(
    acQuestions.filter((question) => question.type === 'single'),
    (question) => question.answer[0],
  );

  const acTotal = acQuestions.length;
  const enTotal = enQuestions.length;
  const pendingGroups = pending.groups ?? [];
  const pendingByGroup = Object.fromEntries(pendingGroups.map((group) => [group.group, group.count]));
  const pendingTotal = pendingGroups.reduce((sum, group) => sum + group.count, 0);

  // ---- 硬断言：题量
  for (const row of BANK_EXPECTATION) {
    const actual =
      row.subjectId === 'autocontrol' ? (acByType[row.type] ?? 0) : (enByType[row.type] ?? 0);
    if (actual !== row.expected) {
      fail(`题量不符：${row.subjectId}/${row.type} 期望 ${row.expected}，实际 ${actual}`);
    }
    if (row.passageCount !== undefined) {
      const actualPassages = enPassageByType[row.type] ?? 0;
      if (actualPassages !== row.passageCount) {
        fail(`篇数不符：${row.subjectId}/${row.type} 期望 ${row.passageCount}，实际 ${actualPassages}`);
      }
    }
    if (row.answerDistribution) {
      const actualDist = row.type === 'judge' ? judgeAnswers : singleAnswers;
      for (const [key, expected] of Object.entries(row.answerDistribution)) {
        if ((actualDist[key] ?? 0) !== expected) {
          fail(
            `答案分布不符：${row.subjectId}/${row.type} 答案 ${key} 期望 ${expected}，实际 ${actualDist[key] ?? 0}`,
          );
        }
      }
    }
  }

  // ---- 硬断言：篇内完整性（答案字母数 == 小题数）
  for (const passage of enPassages) {
    const owned = enQuestions.filter((question) => question.passageId === passage.id);
    if (owned.length !== passage.questionCount) {
      fail(`篇章 ${passage.id} 题数不一致：声明 ${passage.questionCount}，实际 ${owned.length}`);
    }
    for (const question of owned) {
      if (question.answer.length !== 1) {
        fail(`篇章 ${passage.id} 的题目 ${question.id} 答案不是单值`);
      }
    }
  }

  // ---- 待补充
  const expectedPending = Object.fromEntries(PENDING_BANK_GROUPS.map((group) => [group.group, group.count]));
  for (const [group, expected] of Object.entries(expectedPending)) {
    const actual = pendingByGroup[group] ?? 0;
    if (actual !== expected) {
      fail(`待补充「${group}」期望 ${expected}，实际 ${actual}`);
    }
  }
  if (pendingTotal !== PENDING_TOTAL) fail(`待补充合计期望 ${PENDING_TOTAL}，实际 ${pendingTotal}`);

  // ---- 输出对账报告（格式固定，供验收逐字比对）
  const singleCounts = ['A', 'B', 'C', 'D'].map((key) => singleAnswers[key] ?? 0);
  const singleUniform = singleCounts.every((value) => value === singleCounts[0]);
  const singleLine = singleUniform
    ? `单选 ${acSingle}（A/B/C/D 各 ${singleCounts[0]}）`
    : `单选 ${acSingle}（A ${singleCounts[0]} / B ${singleCounts[1]} / C ${singleCounts[2]} / D ${singleCounts[3]}）`;
  const report = [
    `自控 ${acTotal} = 判断 ${acJudge}（对 ${judgeAnswers.T ?? 0} / 错 ${judgeAnswers.F ?? 0}）+ ${singleLine}+ 多选 ${acMultiple}`,
    `英语 ${enTotal} = 完型 ${enPassageByType.cloze ?? 0} 篇×10 + 阅读判断 ${enPassageByType.reading_judge ?? 0} 篇×5 + 阅读选择 ${enPassageByType.reading_choice ?? 0} 篇×5 + 语法 ${enByType.grammar} + 翻译 ${enByType.translation} + 找不同类别 ${enByType.category}`,
    `待补充 ${pendingTotal} = 语法 ${pendingByGroup['语法'] ?? 0} + 翻译 ${pendingByGroup['句子翻译选择'] ?? 0} + 找不同类别 ${pendingByGroup['找出不同类别的词语'] ?? 0}`,
  ];

  console.log('[verify-banks] 对账报告');
  for (const line of report) console.log(line);

  if (notes.length > 0) {
    for (const note of notes) console.log(`  提示：${note}`);
  }

  if (problems.length > 0) {
    console.error(`\n[verify-banks] 校验失败，共 ${problems.length} 个问题：`);
    for (const problem of problems) console.error(`  ✗ ${problem}`);
    process.exit(1);
  }

  const declared = await readJsonFile(path.join(ROOT, 'data/banks/manifest.json'));
  if (!isDeepStrictEqual(declared, buildManifest())) throw new Error('签入的题库清单与九类题量约定不符');
  const bank = sourceSummary([autocontrol, english4]);
  checkReleaseCounts(bank);
  const output = process.argv[2] ?? releaseFile;
  await writeJsonFile(output, { format: 1, appVersion: buildAppVersion(), bank });
  console.log(`[verify-banks] ${bank.total} 题、英语 ${bank.englishPassages} 篇，SHA-256 ${bank.digest} → ${output}`);
}

main().catch((error) => {
  console.error('[verify-banks] 异常：', error);
  process.exit(1);
});
