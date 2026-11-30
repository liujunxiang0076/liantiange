/**
 * 判分（ARCHITECTURE 6.1）——纯函数，不碰 DB，可直接单测。
 *
 * 规则：
 *   single / judge / cloze / reading_judge / reading_choice → 与 answer 完全一致
 *   multiple → 集合完全相等（少选/多选/错选全错）
 *   空数组 → 未作答 → false
 */
import type { QuestionType } from '../../shared/types.ts';

export interface GradeInput {
  type: QuestionType;
  answer: string[];
}

const TRUE_TOKENS = new Set(['T', 'TRUE', 'Y', 'YES', '对', '正确', '√']);
const FALSE_TOKENS = new Set(['F', 'FALSE', 'N', 'NO', '错', '错误', '×', 'X']);

function normalizeToken(value: string, type: QuestionType): string {
  const token = value.trim().toUpperCase();
  if (token.length === 0) return '';
  if (type === 'judge' || type === 'reading_judge') {
    if (TRUE_TOKENS.has(token)) return 'T';
    if (FALSE_TOKENS.has(token)) return 'F';
    return token.slice(0, 1);
  }
  const letter = /[A-E]/.exec(token);
  return letter ? letter[0] : token;
}

/** API 层入参归一：容忍字符串/数组、大小写、中文对错、重复项 */
export function normalizeAnswer(raw: unknown, type: QuestionType): string[] {
  const values: string[] = [];
  if (typeof raw === 'string') {
    values.push(raw);
  } else if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') values.push(item);
    }
  } else {
    return [];
  }
  const mapped = values.map((value) => normalizeToken(value, type)).filter((value) => value.length > 0);
  return Array.from(new Set(mapped));
}

export function isAnswered(userAnswer: string[]): boolean {
  return userAnswer.length > 0;
}

function sameSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((value, index) => value === right[index]);
}

/** 唯一判分入口（练习与考试共用） */
export function grade(question: GradeInput, userAnswer: string[]): boolean {
  const expected = normalizeAnswer(question.answer, question.type);
  const actual = normalizeAnswer(userAnswer, question.type);
  if (actual.length === 0) return false;
  if (expected.length === 0) return false;
  if (question.type === 'multiple') {
    return sameSet(expected, actual);
  }
  return actual.length === 1 && expected.length === 1 && actual[0] === expected[0];
}
