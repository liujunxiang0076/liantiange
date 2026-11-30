#!/usr/bin/env node
/**
 * 自动控制原理 docx → data/banks/autocontrol.json
 *
 * 源文件结构：一个两列表格（题目 | 答案），三章由段落标记分隔。
 * 规则见 ARCHITECTURE 附录「解析规则契约」：
 *   cell[1] = 对/错        → judge   + ["T"]/["F"] + options []
 *   cell[1] = 单字母 A-E   → single
 *   cell[1] 含 、          → multiple（按 、 拆）
 *   cell[0] 以 ([A-E])[．.] 切分：首段去 「^\d+[．.]」 为题干，其余为选项正文
 *
 * 任何题量/答案异常 → 打印后非 0 退出，绝不静默丢题。
 */
import path from 'node:path';
import { readDocxBlocks } from './lib/docx.mjs';
import { writeJsonFile, projectRoot } from './lib/io.mjs';
import { writeManifest } from './lib/manifest.mjs';
import {
  extractChoiceLetters,
  normalizeJudgeLetter,
  normalizeText,
  splitMarkedOptions,
} from './lib/text.mjs';

const SOURCE_FILE = 'autocontrol.docx';
const ROOT = projectRoot();
const SRC = path.join(ROOT, 'data', 'source', SOURCE_FILE);
const OUT = path.join(ROOT, 'data', 'banks', 'autocontrol.json');

const SECTIONS = [
  { re: /^一、\s*判断题/, type: 'judge', prefix: 'ac-judge', expected: 139 },
  { re: /^二、\s*单选题/, type: 'single', prefix: 'ac-single', expected: 100 },
  { re: /^三、\s*多选题/, type: 'multiple', prefix: 'ac-multiple', expected: 44 },
];

const TYPE_LABEL = { judge: '判断', single: '单选', multiple: '多选' };

function detectSection(text) {
  const normalized = normalizeText(text).trim();
  for (const section of SECTIONS) {
    if (section.re.test(normalized)) return section;
  }
  return null;
}

function isHeaderRow(stemCell, answerCell) {
  const a = normalizeText(stemCell).replace(/\s+/g, '');
  const b = normalizeText(answerCell).replace(/\s+/g, '');
  return a === '题目' && b === '答案';
}

function parseAnswer(rawAnswer, type) {
  const value = normalizeText(rawAnswer).trim();
  if (type === 'judge') {
    const letter = normalizeJudgeLetter(value);
    if (!letter) throw new Error(`判断题答案无法识别：「${value}」`);
    return [letter];
  }
  const letters = extractChoiceLetters(value);
  if (type === 'single') {
    if (letters.length !== 1) throw new Error(`单选题答案不是单字母：「${value}」`);
    return letters;
  }
  if (letters.length < 2) throw new Error(`多选题答案少于 2 项：「${value}」`);
  return letters.sort();
}

function buildQuestion({ id, type, stem, options, answer, sortOrder }) {
  return {
    id,
    type,
    passageId: null,
    subjectId: 'autocontrol',
    stem,
    options,
    answer,
    explanation: null,
    source: SOURCE_FILE,
    sortOrder,
  };
}

async function main() {
  const blocks = await readDocxBlocks(SRC);
  const questions = [];
  const errors = [];
  const warnings = [];
  const counters = { judge: 0, single: 0, multiple: 0 };
  const distributions = { judge: {}, single: {}, multiple: {} };
  const sectionDeclared = {};

  let current = null;
  let sortOrder = 0;

  for (const block of blocks) {
    if (block.kind !== 't') {
      const detected = detectSection(block.text);
      if (detected) {
        current = detected;
        const declared = /共\s*(\d+)\s*题/.exec(normalizeText(block.text));
        sectionDeclared[detected.type] = declared ? Number(declared[1]) : null;
      }
      continue;
    }
    if (!current) continue;

    const cells = block.cells ?? [];
    const rawStem = cells[0] ?? '';
    const rawAnswer = cells[1] ?? '';
    if (!rawStem.trim() || !rawAnswer.trim()) continue;
    if (isHeaderRow(rawStem, rawAnswer)) continue;

    counters[current.type] += 1;
    const seq = counters[current.type];
    const id = `${current.prefix}-${String(seq).padStart(3, '0')}`;

    try {
      const answer = parseAnswer(rawAnswer, current.type);
      const { stem, options } = splitMarkedOptions(rawStem);

      if (!stem) {
        throw new Error('题干为空');
      }
      if (current.type === 'judge') {
        if (options.length > 0) {
          throw new Error(`判断题不应含选项，实际解析出 ${options.length} 个`);
        }
      } else {
        if (options.length < 2) {
          throw new Error(`解析出的选项过少（${options.length}）`);
        }
        const optionKeys = new Set(options.map((o) => o.key));
        for (const key of answer) {
          if (!optionKeys.has(key)) {
            throw new Error(`答案 ${key} 不在选项 ${[...optionKeys].join('')} 中`);
          }
        }
        const duplicated = options.length !== optionKeys.size;
        if (duplicated) warnings.push(`${id} 选项键重复`);
      }

      if (current.type === 'judge') {
        const key = answer[0];
        distributions.judge[key] = (distributions.judge[key] ?? 0) + 1;
      } else if (current.type === 'single') {
        const key = answer[0];
        distributions.single[key] = (distributions.single[key] ?? 0) + 1;
      }

      sortOrder += 1;
      questions.push(
        buildQuestion({
          id,
          type: current.type,
          stem,
          options,
          answer,
          sortOrder,
        }),
      );
    } catch (error) {
      errors.push(`${id}：${error instanceof Error ? error.message : String(error)} | 原文：${block.text.slice(0, 120)}`);
    }
  }

  for (const [type, declared] of Object.entries(sectionDeclared)) {
    if (declared !== null && declared !== counters[type]) {
      errors.push(`章节声明「${TYPE_LABEL[type]} ${declared} 题」，实际解析 ${counters[type]} 题`);
    }
  }
  for (const section of SECTIONS) {
    if (counters[section.type] !== section.expected) {
      errors.push(`题量不符：${TYPE_LABEL[section.type]} 期望 ${section.expected}，实际 ${counters[section.type]}`);
    }
  }

  const total = counters.judge + counters.single + counters.multiple;
  if (total !== 283) {
    errors.push(`自控总题量期望 283，实际 ${total}`);
  }

  if (errors.length > 0) {
    console.error(`\n[parse-autocontrol] 失败，共 ${errors.length} 个问题：`);
    for (const message of errors) console.error(`  ✗ ${message}`);
    process.exit(1);
  }

  const payload = {
    subjectId: 'autocontrol',
    subjectName: '自动控制原理',
    source: SOURCE_FILE,
    counts: { ...counters, total },
    answerDistribution: distributions,
    warnings,
    passages: [],
    questions,
  };

  await writeJsonFile(OUT, payload);
  const manifestFile = await writeManifest();

  console.log('[parse-autocontrol] 完成');
  console.log(`  输出：${path.relative(ROOT, OUT)}`);
  console.log(`  输出：${path.relative(ROOT, manifestFile)}`);
  console.log(`  判断 ${counters.judge}（对 ${distributions.judge.T ?? 0} / 错 ${distributions.judge.F ?? 0}）`);
  console.log(
    `  单选 ${counters.single}（A ${distributions.single.A ?? 0} / B ${distributions.single.B ?? 0} / C ${distributions.single.C ?? 0} / D ${distributions.single.D ?? 0}）`,
  );
  console.log(`  多选 ${counters.multiple}`);
  console.log(`  合计 ${total}`);
  if (warnings.length > 0) {
    console.log(`  ⚠ 警告 ${warnings.length} 条（不影响题量）：`);
    for (const message of warnings.slice(0, 10)) console.log(`     - ${message}`);
  }
}

main().catch((error) => {
  console.error('[parse-autocontrol] 异常：', error);
  process.exit(1);
});
