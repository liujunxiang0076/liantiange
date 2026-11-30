/**
 * QA 独立判分回归（PRD 附录 B / ARCHITECTURE 6.1）—— 纯函数，不依赖服务与数据库。
 *
 * 归属：严过关（QA）。与开发自写的 tests/grading.test.mjs 独立编写：
 * 这里按「真值表 + 反例」逐条造用例，重点是**容易误判为对**的边界：
 *   ① 多选少选/多选/错选（含「顺序无关」与「集合相等」的混淆点）
 *   ② 空答案 `[]`（不能因为「长度相等/都为空」被判对）
 *   ③ 判断题 T/F 与中文「对/错」的归一方向（不能把「对」写进答案域）
 *
 * 运行：node --test tests/qa-grading.test.mjs
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { grade, isAnswered, normalizeAnswer } from '../src/server/lib/grading.ts';

const q = (type, answer) => ({ type, answer });

// ---------------------------------------------------------------- 1. 单值题型
test('QA-1 单选/判断/完型/阅读判断/阅读选择：所选与 answer 完全一致才对', () => {
  const singleValueTypes = ['single', 'judge', 'cloze', 'reading_judge', 'reading_choice'];
  for (const type of singleValueTypes) {
    const expected = type === 'judge' || type === 'reading_judge' ? 'T' : 'B';
    const wrongLetter = expected === 'B' ? 'C' : 'F';

    assert.equal(grade(q(type, [expected]), [expected]), true, `${type} 一致应判对`);
    assert.equal(grade(q(type, [expected]), [wrongLetter]), false, `${type} 不一致应判错`);
    // 单值题型收到两个选项（例如误把多选题逻辑用上）必须判错
    assert.equal(grade(q(type, [expected]), [expected, wrongLetter]), false, `${type} 多选一项应判错`);
    assert.equal(grade(q(type, [expected]), []), false, `${type} 空答应判错`);
  }
});

test('QA-1b 单选：答案域内大小写/空格由 normalizeAnswer 归一，但语义不变', () => {
  assert.deepEqual(normalizeAnswer(['b'], 'single'), ['B']);
  assert.deepEqual(normalizeAnswer(['  c  '], 'single'), ['C']);
  assert.equal(grade(q('single', ['B']), normalizeAnswer(['b'], 'single')), true);
  // 归一不应把不同字母混为一谈（D 与 E 必须可区分）
  assert.equal(grade(q('single', ['D']), normalizeAnswer(['E'], 'single')), false);
});

// ---------------------------------------------------------------- 2. 多选
test('QA-2 多选：正确答案 C,D —— 提交 D,C 判对、提交 C 判错（顺序无关/少选）', () => {
  const question = q('multiple', ['C', 'D']);
  assert.equal(grade(question, ['D', 'C']), true, '顺序无关：D,C 应为对');
  assert.equal(grade(question, ['C', 'D']), true, '原序应为对');
  assert.equal(grade(question, ['C']), false, '少选（只选 C）应为错');
  assert.equal(grade(question, ['D']), false, '少选（只选 D）应为错');
  assert.equal(grade(question, ['C', 'D', 'A']), false, '多选一项应为错');
  assert.equal(grade(question, ['C', 'E']), false, '错选（C,E）应为错');
  assert.equal(grade(question, ['A', 'B']), false, '全不相交应为错');
  assert.equal(grade(question, []), false, '空答应为错');
});

test('QA-2b 多选：四项答案的全排列都应判对，五个备选里任少一项都判错', () => {
  const answer = ['A', 'C', 'D', 'E'];
  const question = q('multiple', answer);
  const permutations = [
    ['A', 'C', 'D', 'E'],
    ['E', 'D', 'C', 'A'],
    ['C', 'A', 'E', 'D'],
    ['D', 'E', 'A', 'C'],
  ];
  for (const submitted of permutations) {
    assert.equal(grade(question, submitted), true, `${submitted.join('')} 应判对`);
  }
  for (const dropped of answer) {
    const subset = answer.filter((key) => key !== dropped);
    assert.equal(grade(question, subset), false, `缺 ${dropped} 应判错`);
  }
  for (const extra of ['B']) {
    assert.equal(grade(question, [...answer, extra]), false, `多选 ${extra} 应判错`);
  }
});

test('QA-2c 多选：重复提交同一项不改变判定（去重），但缺项仍错', () => {
  assert.equal(grade(q('multiple', ['A', 'B']), ['A', 'B', 'B']), true, '重复项去重后集合相等');
  assert.equal(grade(q('multiple', ['A', 'B']), ['A', 'A']), false, '去重后缺 B 应判错');
  assert.equal(grade(q('multiple', ['A', 'B']), ['B', 'A', 'A', 'B']), true);
});

// ---------------------------------------------------------------- 3. 空答案
test('QA-3 空答案 [] 必须判错（禁止长度相等误判）', () => {
  // 关键反例：答案本身是空数组（脏数据）时也不能判对
  assert.equal(grade(q('multiple', []), []), false, '答案与提交都为空：应判错');
  assert.equal(grade(q('single', []), []), false, '答案与提交都为空：应判错');
  assert.equal(grade(q('multiple', ['A', 'B']), []), false);
  assert.equal(grade(q('single', ['A']), []), false);
  // 归一后为空的「伪空答案」
  assert.equal(grade(q('single', ['A']), normalizeAnswer(['   '], 'single')), false, '空白字符串归一后为空');
  assert.equal(grade(q('multiple', ['A', 'B']), normalizeAnswer([], 'multiple')), false);
  assert.equal(isAnswered([]), false);
  assert.equal(isAnswered(['A']), true);
});

// ---------------------------------------------------------------- 4. 判断题 T/F
test('QA-4 判断题：DB 存 T/F，前端提交 T/F，中文对错可归一但落库必须是 T/F', () => {
  // DB 侧答案域只允许 T / F
  assert.equal(grade(q('judge', ['T']), ['T']), true);
  assert.equal(grade(q('judge', ['F']), ['F']), true);
  assert.equal(grade(q('judge', ['T']), ['F']), false, 'T 题提交 F 应为错');
  assert.equal(grade(q('judge', ['F']), ['T']), false, 'F 题提交 T 应为错');

  // 归一方向：任何「对」的写法 → 'T'，任何「错」的写法 → 'F'，绝不产生「对/错」字面量
  const trueInputs = ['T', 't', 'TRUE', 'true', 'Y', 'yes', '对', '正确', '√'];
  const falseInputs = ['F', 'f', 'FALSE', 'false', 'N', 'no', '错', '错误', '×', 'X'];
  for (const input of trueInputs) {
    assert.deepEqual(normalizeAnswer([input], 'judge'), ['T'], `${input} 应归一为 T`);
  }
  for (const input of falseInputs) {
    assert.deepEqual(normalizeAnswer([input], 'judge'), ['F'], `${input} 应归一为 F`);
  }
  // 阅读判断走同一套映射
  assert.deepEqual(normalizeAnswer(['对'], 'reading_judge'), ['T']);
  assert.equal(grade(q('reading_judge', ['T']), ['对']), true);
  // 提交了非法 token（例如字母 A）不能意外等于 T/F
  assert.notEqual(normalizeAnswer(['A'], 'judge')[0], 'T');
  assert.equal(grade(q('judge', ['T']), ['A']), false);
});

test('QA-4b 判断题：同一题连续提交两次结果稳定（纯函数无副作用）', () => {
  const question = q('judge', ['F']);
  const first = grade(question, ['T']);
  const second = grade(question, ['T']);
  assert.equal(first, false);
  assert.equal(second, false);
  assert.deepEqual(question.answer, ['F'], '判分不得修改入参');
});

// ---------------------------------------------------------------- 题型交叉
test('QA-5 交叉题型：判分只看 type 与集合，不会被「题型标错」蒙对', () => {
  // 同一份提交在 single 下错、在 multiple 下对（多选语义）
  assert.equal(grade(q('single', ['A', 'B']), ['A', 'B']), false, 'single 收到两项应错');
  assert.equal(grade(q('multiple', ['A', 'B']), ['A', 'B']), true);
  // 判断题的答案不能被当成普通字母题匹配
  assert.equal(grade(q('single', ['T']), ['T']), true);
  assert.equal(grade(q('judge', ['T']), ['B']), false);
});
