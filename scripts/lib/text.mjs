/**
 * 文本归一与题库解析通用正则（ARCHITECTURE 附录「解析规则契约」）。
 *
 * 原则：只做「不改变展示语义」的归一（NBSP/全角空格 → 空格、去零宽字符），
 * 中文/英文标点保持原样，避免污染题干与选项文案。
 */

const NBSP_RE = /[\u00A0\u2007\u202F\u3000]/g;
const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF]/g;

/** 归一空白：NBSP/全角空格 → 空格，去零宽，统一换行 */
export function normalizeText(input) {
  if (typeof input !== 'string') return '';
  return input.replace(NBSP_RE, ' ').replace(ZERO_WIDTH_RE, '').replace(/\r\n?/g, '\n');
}

/** 压缩连续空白（保留单个空格，用于题干展示与去重比较） */
export function collapseSpaces(input) {
  return normalizeText(input).replace(/[ \t]+/g, ' ').trim();
}

/** 去掉行首题号：「1．」「12.」「3、」以及「1 」（无标点的编号） */
export function stripLeadingNumber(input) {
  const text = normalizeText(input).trim();
  const withPunct = text.replace(/^\d{1,3}\s*[．.、)）]\s*/, '');
  if (withPunct !== text) return withPunct.trim();
  return text.replace(/^\d{1,3}\s+/, '').trim();
}

/** Key 行：「Key: ACBAC	BBACA」「Key : FFTFF」。返回字母序列（仅 A-E / T / F） */
export function extractKeyLetters(line) {
  const match = /^\s*Key\s*[:：]\s*(.+)$/i.exec(normalizeText(line));
  if (!match) return null;
  const cleaned = match[1].toUpperCase().replace(/[^A-Z]/g, '');
  const letters = Array.from(cleaned)
    .filter((ch) => 'ABCDEFT'.includes(ch))
    .join('');
  return letters.length > 0 ? letters : null;
}

/**
 * 拆「行尾行内答案」：`...  \tB` / `...    T` / `...? C`
 * 只认两种情况，避免误判题干里正常空格：
 *   ① 2 个以上空白 + 行尾单个字母（题库原始写法）
 *   ② 句末标点后 1 个以上空白 + 行尾单个字母（个别题目只留了 1 个空格）
 * @returns {{ text: string, answer: string | null }}
 */
export function splitTrailingAnswer(line, letters = 'A-E') {
  const text = normalizeText(line);
  const re = new RegExp(`^(.*?)(?:[ \\t]{2,}|(?<=[?.!])[ \\t]+)([${letters}])[ \\t]*$`);
  const match = re.exec(text);
  if (!match) return { text: text.trim(), answer: null };
  return { text: match[1].trim(), answer: match[2].toUpperCase() };
}

/**
 * 拆「一行多个选项」：`A on\t\tB in\t\tC through`、`A New York\t\tB California`
 *
 * 做法：先按「制表符 / 2 个以上空格」切段，再判断每段是否以「选项键 + 空白/点」开头。
 * 这样 `A A flipper.`（选项正文本身以冠词 A 开头）不会被误拆成两个 A 选项。
 * @returns {Array<{key:string, text:string}>}
 */
export function splitOptionTokens(line) {
  const text = normalizeText(line).trim();
  if (!text) return [];
  const segments = text
    .split(/\t+| {2,}/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
  const options = [];
  for (const segment of segments) {
    const match = /^([A-E])(?:[\s.．]+)(.*)$/.exec(segment);
    if (match && !options.some((option) => option.key === match[1])) {
      options.push({ key: match[1], text: (match[2] ?? '').trim() });
      continue;
    }
    if (options.length > 0) {
      const last = options[options.length - 1];
      if (last) last.text = `${last.text} ${segment}`.trim();
      continue;
    }
    return [];
  }
  return options;
}

/**
 * 拆「选项带全角点」的题干：`1．题干 A．选项A B．选项B C．选项C D．选项D`
 * 只按 `A．/A.` 这类「字母 + 点」切分（自控题库格式）。
 * @returns {{ stem: string, options: Array<{key:string,text:string}> }}
 */
export function splitMarkedOptions(line) {
  const text = normalizeText(line);
  const re = /([A-E])\s*[．.]/g;
  const marks = [];
  let match;
  while ((match = re.exec(text)) !== null) {
    marks.push({ key: match[1], start: match.index, end: re.lastIndex });
  }
  if (marks.length === 0) {
    return { stem: stripLeadingNumber(text), options: [] };
  }
  const stem = stripLeadingNumber(text.slice(0, marks[0].start));
  const options = [];
  for (let i = 0; i < marks.length; i += 1) {
    const current = marks[i];
    const end = i + 1 < marks.length ? marks[i + 1].start : text.length;
    options.push({ key: current.key, text: text.slice(current.end, end).trim() });
  }
  return { stem, options };
}

/** 判断是否「小题行」：`1 xxx` / `1. xxx` / `1．xxx` */
export function isQuestionLine(line, { allowPeriod = true } = {}) {
  const text = normalizeText(line).trim();
  if (allowPeriod) return /^\d{1,2}\s*[.．]?\s*\S/.test(text);
  return /^\d{1,2}\s+\S/.test(text);
}

/** 判断题答案归一：对/错、T/F、TRUE/FALSE、√/× */
export function normalizeJudgeLetter(raw) {
  const value = normalizeText(raw).trim().toUpperCase();
  if (['对', '正确', '√', 'T', 'TRUE', 'Y', 'YES'].includes(value)) return 'T';
  if (['错', '错误', '×', 'X', 'F', 'FALSE', 'N', 'NO'].includes(value)) return 'F';
  return null;
}

/** 从字符串里提取 A-E 字母数组（多选答案 `C、D` / `A,B` / `AC`） */
export function extractChoiceLetters(raw) {
  const letters = normalizeText(raw).toUpperCase().match(/[A-E]/g);
  if (!letters) return [];
  return Array.from(new Set(letters));
}

/** 把段落文本切成句子（不改动内容，只用于完型题干定位） */
export function splitSentences(text) {
  return normalizeText(text)
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** 找到包含第 n 个空的句子（完型题干） */
export function sentenceForGap(content, gapNumber) {
  const gapRe = new RegExp(`_+\\s*0*${gapNumber}\\s*_+`);
  for (const sentence of splitSentences(content)) {
    if (gapRe.test(sentence)) return collapseSpaces(sentence);
  }
  return null;
}
