#!/usr/bin/env node
/**
 * 大学英语（4）docx → data/banks/english4.json（篇章题及已核定答案的散题）
 *                    + data/pending/english4-no-answer.json（待确认清单）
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
import { readJsonFile, writeJsonFile, projectRoot } from './lib/io.mjs';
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

/** Keep styled character offsets aligned with the original text (including tabs). */
function markedChoices(block, choices, property, value) {
  const marked = new Set();
  let offset = 0;
  for (const run of block.runs) {
    if (run[property] === value) {
      for (const { key, start, end } of choices) {
        if (run.text.slice(Math.max(0, start - offset), Math.max(0, end - offset)).trim()) marked.add(key);
      }
    }
    offset += run.text.length;
  }
  return [...marked];
}

function grammarItems(blocks) {
  const lines = blocks.filter(b => !/^Grammar\s*:/i.test(b.text));
  const items = [];
  for (let i = 0; i < lines.length; i += 2) {
    const stem = collapseSpaces(lines[i].runs.map(r => r.underline === 'SINGLE' && !r.text.trim() ? '________' : r.text).join(''));
    const block = lines[i + 1];
    const text = block.runs.map(r => r.text).join('');
    const labels = [];
    for (const match of text.matchAll(/(?<!\S)([ABC])(?=[\s.．])/g)) {
      if (match[1] === 'ABC'[labels.length]) labels.push(match);
    }
    if (labels.map(m => m[1]).join('') !== 'ABC') throw Error(`语法第 ${i/2+1} 题选项不完整：${text}`);
    const choices = labels.map((m,j) => ({ key: m[1], start: m.index, end: labels[j+1]?.index ?? text.length }));
    const options = choices.map(({key,start,end}) => ({key, text: collapseSpaces(text.slice(start+1,end))}));
    items.push({stem, options, answer: markedChoices(block, choices, 'color','FF0000')});
  }
  return items;
}

function translationItems(blocks) {
  const lines = blocks.filter(b => !/^Choose the best translation/i.test(b.text));
  const items = [];
  for (let i=0; i<lines.length; i+=4) {
    const options = [], answer = [];
    for (const block of lines.slice(i+1,i+4)) {
      const match = /^([ABC])\s*(.+)$/u.exec(block.text);
      if (!match) throw Error(`翻译选项格式错误：${block.text}`);
      options.push({key:match[1], text:collapseSpaces(match[2])});
      if (block.runs.some(r => r.highlight === 'YELLOW' && r.text.trim())) answer.push(match[1]);
    }
    if (options.map(o=>o.key).join('') !== 'ABC') throw Error(`翻译第 ${i/4+1} 题选项不完整`);
    items.push({stem:lines[i].text, options, answer});
  }
  return items;
}

function categoryItems(blocks, reviews) {
  const items = [];
  for (const block of blocks) {
    if (/^示例|^[（(]/.test(block.text)) continue;
    const words = splitWords(block.text.replace(/^\d+\s+/, ''));
    if (words.join('') === 'ABCD') {
      if (block.redText.trim() !== items.at(-1)?.answer[0]) throw Error('示例选项与字母标记冲突');
      continue;
    }
    if (words.length !== 4) throw Error(`分类题词数错误：${block.text}`);
    const options = toOptions(words);
    const markedWord = block.redText.trim();
    // 无原件标记时只采用整组词语都吻合的核查记录，答案字母取当前选项的位置。
    const review = markedWord ? undefined : reviews.find(({ words: reviewedWords }) =>
      reviewedWords.length === words.length && reviewedWords.every(word => words.includes(word))
    );
    const answerWord = markedWord || review?.answerWord;
    items.push({
      stem: '找出不同类别的词语',
      options,
      answer: options.filter(option => option.text === answerWord).map(option => option.key),
    });
  }
  return items;
}

// ---------------------------------------------------------------- 主流程
function sectionRanges(paragraphs) {
  const found = [];
  paragraphs.forEach((text, index) => {
    const value = normalizeText(text.text).trim();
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
  const paragraphs = blocks.filter((b) => b.kind === 'p');
  const ranges = sectionRanges(paragraphs);

  for (const key of ['cloze', 'reading_judge', 'reading_choice', 'grammar', 'translation', 'category']) {
    if (!ranges.has(key)) {
      console.error(`[parse-english4] 找不到章节标记：${key}`);
      process.exit(1);
    }
  }

  const cloze = parseCloze(ranges.get('cloze').map(b => b.text));
  const judge = parseReadingJudge(ranges.get('reading_judge').map(b => b.text));
  const choice = parseReadingChoice(ranges.get('reading_choice').map(b => b.text));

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

  const categoryReview = await readJsonFile(path.join(ROOT, 'data', 'source', 'english4-category-review.json'));
  const pendingGroups = [];
  for (const [type, group, items] of [
    ['grammar', '语法', grammarItems(ranges.get('grammar'))],
    ['translation', '句子翻译选择', translationItems(ranges.get('translation'))],
    ['category', '找出不同类别的词语', categoryItems(ranges.get('category'), categoryReview.items)],
  ]) {
    const unresolved = [];
    let confirmed = 0;
    items.forEach(({stem, options, answer}, i) => {
      if (answer.length !== 1) {
        unresolved.push({sourceNumber:i+1, stem, options});
        return;
      }
      const example = type === 'category' && i === 0;
      const note = type === 'grammar' && i === 38 && answer[0] === 'B' && options[1]?.text === 'would bought'
        ? '原文标注 B（would bought），该选项疑似词形错误，待复核。' : null;
      questions.push({id:`en-${type}-${String(i+1).padStart(3,'0')}`, type, subjectId:'english4', passageId:null, stem:example ? `原件示例：${stem}` : stem, options, answer, explanation:note, source:SOURCE_FILE, sortOrder:284+questions.length});
      confirmed++;
    });
    counts[type] = confirmed;
    if (unresolved.length) pendingGroups.push({group, count:unresolved.length, reason:'原件未标明唯一答案', items:unresolved});
  }
  counts.total = questions.length;
  const pendingTotal = pendingGroups.reduce((n,g) => n+g.count,0);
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
    note: '此清单列出仍需补充答案或分类依据的题目。',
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
  const pendingDetail = pendingGroups.map((g) => `${g.group} ${g.count}`).join(' + ');
  console.log(`  待补充 ${pendingTotal}${pendingDetail ? ` = ${pendingDetail}` : ''}`);
  if (warnings.length > 0) {
    console.log(`  ⚠ 警告 ${warnings.length} 条：`);
    for (const message of warnings.slice(0, 10)) console.log(`     - ${message}`);
  }
}

main().catch((error) => {
  console.error('[parse-english4] 异常：', error);
  process.exit(1);
});
