/**
 * 判分纯函数单测（PRD 附录 B / ARCHITECTURE 6.1）。
 * 覆盖：单选/判断/完型/阅读全等；多选集合全等（少选/多选/错选/空答）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { grade, normalizeAnswer } from '../src/server/lib/grading.ts';

test('单选：完全一致才对', () => {
  const q = { type: 'single', answer: ['B'] };
  assert.equal(grade(q, ['B']), true);
  assert.equal(grade(q, ['A']), false);
  assert.equal(grade(q, ['B', 'C']), false);
  assert.equal(grade(q, []), false);
});

test('判断：T/F 与中文对错都归一', () => {
  const q = { type: 'judge', answer: ['T'] };
  assert.equal(grade(q, ['T']), true);
  assert.equal(grade(q, ['对']), true);
  assert.equal(grade(q, ['F']), false);
  assert.equal(grade(q, ['错']), false);
  assert.equal(normalizeAnswer('对', 'judge')[0], 'T');
  assert.equal(normalizeAnswer(['FALSE'], 'judge')[0], 'F');
});

test('完型 / 阅读选择 / 阅读判断：单值与答案一致', () => {
  assert.equal(grade({ type: 'cloze', answer: ['C'] }, ['C']), true);
  assert.equal(grade({ type: 'cloze', answer: ['C'] }, ['B']), false);
  assert.equal(grade({ type: 'reading_choice', answer: ['A'] }, ['A']), true);
  assert.equal(grade({ type: 'reading_judge', answer: ['F'] }, ['F']), true);
  assert.equal(grade({ type: 'reading_judge', answer: ['F'] }, ['T']), false);
});

test('多选：集合完全相等，少选/多选/错选全判错', () => {
  const q = { type: 'multiple', answer: ['C', 'D'] };
  assert.equal(grade(q, ['C', 'D']), true);
  assert.equal(grade(q, ['D', 'C']), true, '顺序无关');
  assert.equal(grade(q, ['C']), false, '少选');
  assert.equal(grade(q, ['C', 'D', 'E']), false, '多选');
  assert.equal(grade(q, ['C', 'E']), false, '错选');
  assert.equal(grade(q, []), false, '空答');
});

test('多选：重复项不影响判定（去重）', () => {
  const q = { type: 'multiple', answer: ['A', 'B'] };
  assert.equal(grade(q, ['A', 'B', 'B']), true);
  assert.equal(grade(q, ['A', 'A']), false);
});

test('normalizeAnswer：容错字符串 / 小写 / 空白', () => {
  assert.deepEqual(normalizeAnswer('b', 'single'), ['B']);
  assert.deepEqual(normalizeAnswer([' a ', 'C'], 'multiple'), ['A', 'C']);
  assert.deepEqual(normalizeAnswer(undefined, 'single'), []);
  assert.deepEqual(normalizeAnswer(123, 'single'), []);
});
