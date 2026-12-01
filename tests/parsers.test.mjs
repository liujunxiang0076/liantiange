/**
 * 解析规则回归（固定片段 → 断言结构）+ 题库题量对账。
 * 只测纯文本工具与已生成的 JSON，不重新解 docx（解 docx 由 verify-banks 兜底）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { normalizeQuestionText } from '../src/lib/format.ts';
import {
  extractKeyLetters,
  sentenceForGap,
  splitOptionTokens,
  splitTrailingAnswer,
  stripLeadingNumber,
} from '../scripts/lib/text.mjs';

test('展示时合并英文缩写，保留所有格和引用后的空格', () => {
  assert.equal(normalizeQuestionText("we’ ll, haven’ t, don' t, didn’\u00a0t"), "we’ll, haven’t, don't, didn’t");
  assert.equal(normalizeQuestionText('villagers’ long-felt need; ‘hello’ there'), 'villagers’ long-felt need; ‘hello’ there');
});

test('extractKeyLetters：容忍多余空白与 Key : 写法', () => {
  assert.equal(extractKeyLetters('Key: ACBAC\t  BBACA'), 'ACBACBBACA');
  assert.equal(extractKeyLetters('Key : AACAC  ABBCA'), 'AACACABBCA');
  assert.equal(extractKeyLetters('Key: FFTFF'), 'FFTFF');
  assert.equal(extractKeyLetters('这不是答案行'), null);
});

test('splitTrailingAnswer：只认 2+ 空白或句末标点后的单字母', () => {
  assert.deepEqual(splitTrailingAnswer('1 The monkey was found.   \tT', 'TF'), {
    text: '1 The monkey was found.',
    answer: 'T',
  });
  assert.equal(splitTrailingAnswer('1. Why was Ms Hicks arrested?   B', 'A-E').answer, 'B');
  // 题干里 1 个空格不该被误判
  assert.equal(splitTrailingAnswer('I have a B plan', 'A-E').answer, null);
});

test('splitOptionTokens：多选项一行（制表符/多空格分隔）', () => {
  assert.deepEqual(splitOptionTokens('A on\t\tB in\t\tC through'), [
    { key: 'A', text: 'on' },
    { key: 'B', text: 'in' },
    { key: 'C', text: 'through' },
  ]);
  assert.deepEqual(splitOptionTokens('A New York       \tB California'), [
    { key: 'A', text: 'New York' },
    { key: 'B', text: 'California' },
  ]);
  // 选项正文本身以 A 开头时不能被拆成两个 A
  assert.deepEqual(splitOptionTokens('A A flipper.'), [{ key: 'A', text: 'A flipper.' }]);
});

test('stripLeadingNumber：全角点/半角点/无标点编号都要剥掉', () => {
  assert.equal(stripLeadingNumber('1．反馈通常是指'), '反馈通常是指');
  assert.equal(stripLeadingNumber('12. When did'), 'When did');
  assert.equal(stripLeadingNumber("1 McDonald's was founded"), "McDonald's was founded");
});

test('sentenceForGap：按空号定位完型题干句子', () => {
  const content =
    'I was sceptical about people ____1____ the Internet. But one day I was ____2____ the net.';
  assert.equal(sentenceForGap(content, 1), 'I was sceptical about people ____1____ the Internet.');
  assert.equal(sentenceForGap(content, 2), 'But one day I was ____2____ the net.');
});

test('题库 JSON 题量对账（硬断言）', () => {
  const ac = JSON.parse(fs.readFileSync('data/banks/autocontrol.json', 'utf8'));
  const en = JSON.parse(fs.readFileSync('data/banks/english4.json', 'utf8'));
  const pending = JSON.parse(fs.readFileSync('data/pending/english4-no-answer.json', 'utf8'));

  const count = (list, type) => list.filter((item) => item.type === type).length;
  assert.equal(ac.questions.length, 283, '自控 283');
  assert.equal(count(ac.questions, 'judge'), 139);
  assert.equal(count(ac.questions, 'single'), 100);
  assert.equal(count(ac.questions, 'multiple'), 44);
  assert.equal(en.questions.length, 276, '英语 276');
  assert.equal(count(en.questions, 'cloze'), 70);
  assert.equal(count(en.questions, 'reading_judge'), 35);
  assert.equal(count(en.questions, 'reading_choice'), 35);
  assert.equal(en.passages.length, 21, '21 篇');
  assert.equal(pending.counts.total, 4, '待补充 4');

  assert.equal(count(en.questions, 'grammar'), 75);
  assert.equal(count(en.questions, 'translation'), 60);
  assert.equal(count(en.questions, 'category'), 1);
  assert.deepEqual(pending.groups[0].items.map(q => q.sourceNumber), [2, 3, 4, 5]);
  const grammar64 = en.questions.find(q => q.id === 'en-grammar-064');
  assert.deepEqual(grammar64.answer, ['B']);
  assert.equal(grammar64.options[1].text, 'first two small oil');

  // 每篇答案数 == 该篇小题数
  for (const passage of en.passages) {
    const owned = en.questions.filter((question) => question.passageId === passage.id);
    assert.equal(owned.length, passage.questionCount, `${passage.id} 篇内题数`);
  }
});
