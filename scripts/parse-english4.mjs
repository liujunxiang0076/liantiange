#!/usr/bin/env node
/**
 * 大学英语（4）docx → data/banks/english4.json（有答案的 140 题）
 *                    + data/pending/english4-no-answer.json（缺答案的 140 题清单）
 *
 * 硬规则（ARCHITECTURE R2 / 附录解析规则契约）：
 *   1) 第一道小题行之前的全部段落 = 篇章正文；选项只归属最近一条小题行。
 *      （阅读选择正文里有 `A  India` / `B  Poland` 这种与选项同形的小标题，
 *        它们必然在第一道小题之前，因此不能按「选项行」处理。）
 *   2) 答案两种格式都要支持：`Key: ABCAC` 行 与 行尾行内答案（`...  \tB`）。
 *   3) 每篇答案字母数必须等于小题数，否则整篇失败、非 0 退出。
 *   4) 篇 id 用解析序号（`From:` 有重复值，不能当唯一键）。
 */
import path from 'node:path';
import { readDocxBlocks } from './lib/docx.mjs';
import { writeJsonFile, projectRoot } from './lib/io.mjs';
import { writeManifest } from './lib/manifest.mjs';
import {
  collapseSpaces,
  extractKeyLetters,
  normalizeText,
  sentenceForGap,
  splitOptionTokens,
  splitTrailingAnswer,
  stripLeadingNumber,
} from './lib/text.mjs';

const SOURCE_FILE = 'english4.docx';
const ROOT = projectRoot();
const SRC = path.join(ROOT, 'data', 'source', SOURCE_FILE);
const OUT_BANK = path.join(ROOT, 'data', 'banks', 'english4.json');
const OUT_PENDING = path.join(ROOT, 'data', 'pending', 'english4-no-answer.json');

const ANSWER_SOURCE_NAME = '大学英语（4）期末复习指导（-4-.docx）';

const MARKERS = [
  { key: 'category', re: /^一、\s*找出不同类别的词语/ },
  { key: 'grammar', re: /^二、\s*语法/ },
  { key: 'cloze', re: /^三、\s*完型填空/ },
  { key: 'reading_intro', re: /^四、\s*阅读理解/ },
  { key: 'reading_judge', re: /^[（(]\s*1\s*[）)]\s*阅读判断题/ },
  { key: 'reading_choice', re: /^阅读选择题/ },
  { key: 'translation', re: /^五、\s*句子翻译选择题/ },
];

const errors = [];
const warnings = [];

function pad2(n) {
  return String(n).padStart(2, '0');
}

function isFromLine(text) {
  return /^From\s*[:：]/.test(normalizeText(text).trim());
}

function isKeyLine(text) {
  return /^Key\s*[:：]/i.test(normalizeText(text).trim());
}

/** 阅读选择小题行：`1. xxx` / `1 xxx`（排除 `1.2 million` 这类数字开头） */
function isChoiceQuestionLine(text) {
  const value = normalizeText(text).trim();
  return /^\d{1,2}\s*[.．]\s*(?!\d)\S/.test(value) || /^\d{1,2}\s+\S/.test(value);
}

/** 阅读选择选项行：`A The 1950s.` / `A New York\tB California` */
function isChoiceOptionLine(text) {
  return /^[A-E](?:[\s.．])/.test(normalizeText(text).trim());
}

/** 完型选项行：`1 A on\t\tB in\t\tC through` */
function isClozeOptionLine(text) {
  return /^\d{1,2}\s+A(?=[\s]|$)/.test(normalizeText(text).trim());
}

/** 按 `From:` 切篇：返回 [{ sourceNote, paragraphs }]（From 之前的段落丢弃） */
function splitByFrom(paragraphs) {
  const passages = [];
  let current = null;
  for (const text of paragraphs) {
    if (isFromLine(text)) {
      if (current) passages.push(current);
      current = { sourceNote: normalizeText(text).trim(), paragraphs: [] };
      continue;
    }
    if (current) current.paragraphs.push(normalizeText(text).trim());
  }
  if (current) passages.push(current);
  return passages;
}

// ---------------------------------------------------------------- 完型填空
function parseCloze(paragraphs) {
  const blocks = splitByFrom(paragraphs);
  const passages = [];
  const questions = [];

  blocks.forEach((block, blockIndex) => {
    const passageNo = blockIndex + 1;
    const passageId = `en-cloze-${pad2(passageNo)}`;
    let title = '';
    const body = [];
    const optionMap = new Map();
    let keyLetters = '';
    let inQuestions = false;

    for (const text of block.paragraphs) {
      if (isKeyLine(text)) {
        keyLetters = extractKeyLetters(text) ?? '';
        continue;
      }
      if (isClozeOptionLine(text)) {
        inQuestions = true;
        const rest = text.replace(/^\d{1,2}\s+/, '');
        const options = splitOptionTokens(rest);
        if (options.length < 2) {
          errors.push(`${passageId}：选项行解析失败「${collapseSpaces(text)}」`);
        }
        optionMap.set(optionMap.size + 1, options);
        continue;
      }
      if (inQuestions) {
        warnings.push(`${passageId}：小题区出现非选项段落，已忽略「${text.slice(0, 60)}」`);
        continue;
      }
      if (!title) {
        title = collapseSpaces(text);
      } else {
        body.push(text);
      }
    }

    const gapCount = optionMap.size;
    const answers = keyLetters.split('');
    if (gapCount === 0) {
      errors.push(`${passageId}：没有解析到任何小题`);
      return;
    }
    if (answers.length !== gapCount) {
      errors.push(
        `${passageId}：答案字母数 ${answers.length} ≠ 小题数 ${gapCount}（Key 行：${keyLetters || '缺失'}）`,
      );
      return;
    }

    const content = body.join('\n\n');
    passages.push({
      id: passageId,
      subjectId: 'english4',
      type: 'cloze',
      title,
      content,
      sourceNote: block.sourceNote,
      source: SOURCE_FILE,
      sortOrder: passageNo,
      questionCount: gapCount,
    });

    for (let gap = 1; gap <= gapCount; gap += 1) {
      const options = optionMap.get(gap) ?? [];
      const stem = sentenceForGap(content, gap);
      if (!stem) {
        errors.push(`${passageId} 第 ${gap} 空：原文里找不到下划线占位符，无法定位题干`);
        continue;
      }
      const answerLetter = answers[gap - 1];
      if (!options.some((o) => o.key === answerLetter)) {
        errors.push(`${passageId} 第 ${gap} 空：答案 ${answerLetter} 不在选项内`);
        continue;
      }
      questions.push({
        id: `${passageId}-q${pad2(gap)}`,
        type: 'cloze',
        passageId,
        subjectId: 'english4',
        stem,
        options,
        answer: [answerLetter],
        explanation: null,
        source: SOURCE_FILE,
        sortOrder: 0,
        _passageNo: passageNo,
        _gap: gap,
      });
    }
  });

  return { passages, questions };
}

// ---------------------------------------------------------------- 阅读判断
function parseReadingJudge(paragraphs) {
  const blocks = splitByFrom(paragraphs);
  const passages = [];
  const questions = [];

  blocks.forEach((block, blockIndex) => {
    const passageNo = blockIndex + 1;
    const passageId = `en-rjudge-${pad2(passageNo)}`;
    const [titleRaw, ...rest] = block.paragraphs;
    const title = collapseSpaces(titleRaw ?? '');
    const items = rest.filter((t) => t.length > 0);

    const keyIndex = items.findIndex((t) => isKeyLine(t));
    let contentParts = [];
    let questionTexts = [];
    let answers = [];

    if (keyIndex >= 0) {
      // 有 Key 行：小题 = Key 之前的最后 N 个段落（N = Key 字母数）
      const letters = extractKeyLetters(items[keyIndex]) ?? '';
      const expected = letters.length;
      const before = items.slice(0, keyIndex);
      if (expected === 0) {
        errors.push(`${passageId}：Key 行没有解析出字母`);
        return;
      }
      if (before.length <= expected) {
        errors.push(
          `${passageId}：Key 前只有 ${before.length} 段，不足以切成「正文 + ${expected} 道小题」`,
        );
        return;
      }
      questionTexts = before.slice(before.length - expected);
      contentParts = before.slice(0, before.length - expected);
      answers = letters.split('');
    } else {
      // 行内答案：找第一段「行尾 2+ 空白 + T/F」
      const firstInline = items.findIndex((t) => splitTrailingAnswer(t, 'TF').answer !== null);
      if (firstInline < 0) {
        errors.push(`${passageId}：既没有 Key 行，也没有行内 T/F 答案`);
        return;
      }
      contentParts = items.slice(0, firstInline);
      questionTexts = items.slice(firstInline);
      answers = questionTexts.map((t) => splitTrailingAnswer(t, 'TF').answer ?? '');
    }

    if (questionTexts.length !== answers.length) {
      errors.push(
        `${passageId}：小题数 ${questionTexts.length} ≠ 答案数 ${answers.length}`,
      );
      return;
    }
    const invalid = answers.findIndex((a) => a !== 'T' && a !== 'F');
    if (invalid >= 0) {
      errors.push(`${passageId}：第 ${invalid + 1} 题答案不是 T/F`);
      return;
    }

    passages.push({
      id: passageId,
      subjectId: 'english4',
      type: 'reading_judge',
      title,
      content: contentParts.join('\n\n'),
      sourceNote: block.sourceNote,
      source: SOURCE_FILE,
      sortOrder: 0,
      questionCount: questionTexts.length,
    });

    questionTexts.forEach((text, index) => {
      const { text: stem } = splitTrailingAnswer(text, 'TF');
      if (!stem) {
        errors.push(`${passageId} 第 ${index + 1} 题：题干为空`);
        return;
      }
      questions.push({
        id: `${passageId}-q${pad2(index + 1)}`,
        type: 'reading_judge',
        passageId,
        subjectId: 'english4',
        stem: collapseSpaces(stripLeadingNumber(stem)),
        options: [],
        answer: [answers[index]],
        explanation: null,
        source: SOURCE_FILE,
        sortOrder: 0,
        _passageNo: passageNo,
        _gap: index + 1,
      });
    });
  });

  return { passages, questions };
}

// ---------------------------------------------------------------- 阅读选择
function parseReadingChoice(paragraphs) {
  const blocks = splitByFrom(paragraphs);
  const passages = [];
  const questions = [];

  blocks.forEach((block, blockIndex) => {
    const passageNo = blockIndex + 1;
    const passageId = `en-rchoice-${pad2(passageNo)}`;
    const [titleRaw, ...rest] = block.paragraphs;
    const title = collapseSpaces(titleRaw ?? '');

    const contentParts = [];
    const collected = [];
    let phase = 'content';
    let keyLetters = null;
    let current = null;

    for (const text of rest) {
      if (isKeyLine(text)) {
        keyLetters = extractKeyLetters(text);
        continue;
      }
      if (phase === 'content') {
        if (isChoiceQuestionLine(text)) {
          phase = 'questions';
          const { text: stem, answer } = splitTrailingAnswer(text, 'A-E');
          current = { stem, options: [], inlineAnswer: answer };
          collected.push(current);
          continue;
        }
        contentParts.push(text);
        continue;
      }
      // questions 阶段
      if (isChoiceQuestionLine(text)) {
        const { text: stem, answer } = splitTrailingAnswer(text, 'A-E');
        current = { stem, options: [], inlineAnswer: answer };
        collected.push(current);
        continue;
      }
      if (isChoiceOptionLine(text)) {
        if (!current) {
          errors.push(`${passageId}：选项行出现在任何小题之前「${text.slice(0, 60)}」`);
          continue;
        }
        const options = splitOptionTokens(text);
        if (options.length === 0) {
          errors.push(`${passageId}：选项行解析失败「${collapseSpaces(text)}」`);
          continue;
        }
        current.options.push(...options);
        continue;
      }
      if (current) {
        warnings.push(`${passageId}：小题区出现非选项段落，并入上一题题干「${text.slice(0, 60)}」`);
        current.stem = `${current.stem} ${text}`;
      }
    }

    const answers = keyLetters ? keyLetters.split('') : collected.map((q) => q.inlineAnswer ?? '');
    if (collected.length === 0) {
      errors.push(`${passageId}：没有解析到任何小题`);
      return;
    }
    if (answers.length !== collected.length) {
      errors.push(
        `${passageId}：答案字母数 ${answers.length} ≠ 小题数 ${collected.length}（Key：${keyLetters ?? '无'}）`,
      );
      return;
    }
    const badAnswer = answers.findIndex((a) => !/^[A-E]$/.test(a));
    if (badAnswer >= 0) {
      errors.push(`${passageId}：第 ${badAnswer + 1} 题缺少答案`);
      return;
    }

    passages.push({
      id: passageId,
      subjectId: 'english4',
      type: 'reading_choice',
      title,
      content: contentParts.join('\n\n'),
      sourceNote: block.sourceNote,
      source: SOURCE_FILE,
      sortOrder: 0,
      questionCount: collected.length,
    });

    collected.forEach((item, index) => {
      const answerLetter = answers[index];
      if (item.options.length < 2) {
        errors.push(`${passageId} 第 ${index + 1} 题：选项少于 2 项`);
        return;
      }
      if (!item.options.some((o) => o.key === answerLetter)) {
        errors.push(`${passageId} 第 ${index + 1} 题：答案 ${answerLetter} 不在选项内`);
        return;
      }
      questions.push({
        id: `${passageId}-q${pad2(index + 1)}`,
        type: 'reading_choice',
        passageId,
        subjectId: 'english4',
        stem: collapseSpaces(stripLeadingNumber(item.stem)),
        options: item.options,
        answer: [answerLetter],
        explanation: null,
        source: SOURCE_FILE,
        sortOrder: 0,
        _passageNo: passageNo,
        _gap: index + 1,
      });
    });
  });

  return { passages, questions };
}

// ---------------------------------------------------------------- 待补充（缺答案）
function splitWords(text) {
  return normalizeText(text)
    .split(/\t+| {2,}/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function toOptions(words) {
  return words.map((text, index) => ({ key: String.fromCharCode(65 + index), text }));
}

function parseCategory(paragraphs) {
  const items = [];
  for (const text of paragraphs) {
    const value = normalizeText(text).trim();
    if (!value) continue;
    if (/^示例/.test(value)) continue;
    if (/^[（(]/.test(value)) continue;
    if (/^[A-E](\s+[A-E])+\s*$/.test(value)) continue; // 示例的 A B C D 标号行
    const words = splitWords(value.replace(/^\d{1,2}\s+/, ''));
    if (words.length < 2) continue;
    items.push({ stem: collapseSpaces(words.join('  ')), options: toOptions(words) });
  }
  return items;
}

function parseGrammar(paragraphs) {
  const items = [];
  let current = null;
  for (const text of paragraphs) {
    const value = normalizeText(text).trim();
    if (!value) continue;
    if (/^Grammar\s*:/i.test(value)) continue;
    const tokens = /^\s*A(?=[\s.．])/.test(value) ? splitOptionTokens(value) : [];
    if (tokens.length >= 2 && current) {
      current.options = tokens;
      continue;
    }
    current = { stem: collapseSpaces(value), options: [] };
    items.push(current);
  }
  return items;
}

/**
 * 翻译题的选项行是中文，题干是英文句子；
 * 且个别选项写成 `B请记住……`（字母后没有空格），因此用「含中文」来判定选项行，
 * 避免把以 A 开头的英文题干误判成选项。
 */
function matchTranslationOption(value) {
  const match = /^([A-E])[\s.．]?(.+)$/.exec(value);
  if (!match) return null;
  const rest = (match[2] ?? '').trim();
  if (!rest) return null;
  if (!/[\u4e00-\u9fff]/.test(rest)) return null;
  return { key: match[1], text: collapseSpaces(rest) };
}

function parseTranslation(paragraphs) {
  const items = [];
  let current = null;
  for (const text of paragraphs) {
    const value = normalizeText(text).trim();
    if (!value) continue;
    if (/^Choose the best translation/i.test(value)) continue;
    const option = matchTranslationOption(value);
    if (option && current && current.options.length < 3) {
      if (!current.options.some((o) => o.key === option.key)) {
        current.options.push(option);
        continue;
      }
    }
    current = { stem: collapseSpaces(value), options: [] };
    items.push(current);
  }
  return items;
}

// ---------------------------------------------------------------- 主流程
function sectionRanges(paragraphs) {
  const found = [];
  paragraphs.forEach((text, index) => {
    const value = normalizeText(text).trim();
    for (const marker of MARKERS) {
      if (marker.re.test(value)) {
        found.push({ key: marker.key, index });
        break;
      }
    }
  });
  const ranges = new Map();
  found.forEach((entry, i) => {
    const end = i + 1 < found.length ? found[i + 1].index : paragraphs.length;
    ranges.set(entry.key, paragraphs.slice(entry.index + 1, end));
  });
  return ranges;
}

async function main() {
  const blocks = await readDocxBlocks(SRC);
  const paragraphs = blocks.filter((b) => b.kind === 'p').map((b) => b.text);
  const ranges = sectionRanges(paragraphs);

  for (const key of ['cloze', 'reading_judge', 'reading_choice', 'grammar', 'translation', 'category']) {
    if (!ranges.has(key)) {
      console.error(`[parse-english4] 找不到章节标记：${key}`);
      process.exit(1);
    }
  }

  const cloze = parseCloze(ranges.get('cloze'));
  const judge = parseReadingJudge(ranges.get('reading_judge'));
  const choice = parseReadingChoice(ranges.get('reading_choice'));

  const passages = [...cloze.passages, ...judge.passages, ...choice.passages];
  // 篇章 sort_order 连续（完型 1-7 → 判断 8-14 → 选择 15-21）
  passages.forEach((passage, index) => {
    passage.sortOrder = index + 1;
  });

  const questions = [...cloze.questions, ...judge.questions, ...choice.questions]
    .sort((a, b) => a._passageNo - b._passageNo || a._gap - b._gap)
    .map((question, index) => {
      const { _passageNo, _gap, ...rest } = question;
      return { ...rest, sortOrder: 284 + index };
    });

  const counts = {
    cloze: cloze.questions.length,
    reading_judge: judge.questions.length,
    reading_choice: choice.questions.length,
    total: questions.length,
  };

  if (cloze.passages.length !== 7) errors.push(`完型篇数期望 7，实际 ${cloze.passages.length}`);
  if (judge.passages.length !== 7) errors.push(`阅读判断篇数期望 7，实际 ${judge.passages.length}`);
  if (choice.passages.length !== 7) errors.push(`阅读选择篇数期望 7，实际 ${choice.passages.length}`);
  if (counts.cloze !== 70) errors.push(`完型题量期望 70，实际 ${counts.cloze}`);
  if (counts.reading_judge !== 35) errors.push(`阅读判断题量期望 35，实际 ${counts.reading_judge}`);
  if (counts.reading_choice !== 35) errors.push(`阅读选择题量期望 35，实际 ${counts.reading_choice}`);
  if (counts.total !== 140) errors.push(`英语合计期望 140，实际 ${counts.total}`);

  const pendingGroups = [
    {
      group: '找出不同类别的词语',
      count: 0,
      reason: '原文件无答案',
      items: parseCategory(ranges.get('category')),
    },
    { group: '语法', count: 0, reason: '原文件无答案', items: parseGrammar(ranges.get('grammar')) },
    {
      group: '句子翻译选择',
      count: 0,
      reason: '原文件无答案',
      items: parseTranslation(ranges.get('translation')),
    },
  ].map((entry) => ({ ...entry, count: entry.items.length }));

  const pendingTotal = pendingGroups.reduce((sum, group) => sum + group.count, 0);
  const expectedPending = { 找出不同类别的词语: 5, 语法: 75, 句子翻译选择: 60 };
  for (const group of pendingGroups) {
    const expected = expectedPending[group.group];
    if (group.count !== expected) {
      errors.push(`待补充「${group.group}」期望 ${expected} 项，实际 ${group.count}`);
    }
  }
  if (pendingTotal !== 140) errors.push(`待补充合计期望 140，实际 ${pendingTotal}`);

  if (errors.length > 0) {
    console.error(`\n[parse-english4] 失败，共 ${errors.length} 个问题：`);
    for (const message of errors) console.error(`  ✗ ${message}`);
    if (warnings.length > 0) {
      console.error('  相关警告：');
      for (const message of warnings.slice(0, 20)) console.error(`     - ${message}`);
    }
    process.exit(1);
  }

  await writeJsonFile(OUT_BANK, {
    subjectId: 'english4',
    subjectName: '大学英语（4）',
    source: SOURCE_FILE,
    counts,
    warnings,
    passages,
    questions,
  });

  await writeJsonFile(OUT_PENDING, {
    subjectId: 'english4',
    source: ANSWER_SOURCE_NAME,
    note: '原文件无答案，V1 不导入、不进练习、不进统计；仅在 /admin/banks 作为「待补充」清单展示',
    counts: { total: pendingTotal },
    groups: pendingGroups,
  });
  const manifestFile = await writeManifest();

  console.log('[parse-english4] 完成');
  console.log(`  输出：${path.relative(ROOT, OUT_BANK)}`);
  console.log(`  输出：${path.relative(ROOT, OUT_PENDING)}`);
  console.log(`  输出：${path.relative(ROOT, manifestFile)}`);
  console.log(
    `  完型 ${cloze.passages.length} 篇 × 10 = ${counts.cloze}；阅读判断 ${judge.passages.length} 篇 × 5 = ${counts.reading_judge}；阅读选择 ${choice.passages.length} 篇 × 5 = ${counts.reading_choice}`,
  );
  console.log(`  合计 ${counts.total}`);
  console.log(
    `  待补充 ${pendingTotal} = ${pendingGroups.map((g) => `${g.group} ${g.count}`).join(' + ')}`,
  );
  if (warnings.length > 0) {
    console.log(`  ⚠ 警告 ${warnings.length} 条：`);
    for (const message of warnings.slice(0, 10)) console.log(`     - ${message}`);
  }
}

main().catch((error) => {
  console.error('[parse-english4] 异常：', error);
  process.exit(1);
});
