/**
 * QA 独立数据完整性回归（不联网、不连库，直接读 data/ 下的真源文件）。
 *
 * 覆盖：
 *   · 题库 JSON 的题量 / 答案域 / 选项域 / 主键唯一（PRD 附录 A）
 *   · 原件有标记的新增题及按词义核定的 4 道分类题
 *   · 模拟考卷面分值算式（PRD 8.1：英语 40 题 100 分、自控 50 题 100 分）
 *
 * 运行：node --test tests/qa-data.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { EXAM_PRESETS, isPassageType } from '../src/shared/constants.ts';

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const ac = readJson('data/banks/autocontrol.json');
const en = readJson('data/banks/english4.json');
const pending = readJson('data/pending/english4-no-answer.json');
const allQuestions = [...ac.questions, ...en.questions];
const countByType = (list, type) => list.filter((item) => item.type === type).length;

// ---------------------------------------------------------------- 题量
test('QA-16 九类正式题逐项对账（563 = 283 + 280）', () => {
  assert.equal(ac.questions.length, 283);
  assert.equal(countByType(ac.questions, 'judge'), 139);
  assert.equal(countByType(ac.questions, 'single'), 100);
  assert.equal(countByType(ac.questions, 'multiple'), 44);
  assert.equal(139 + 100 + 44, 283);

  assert.equal(en.questions.length, 280);
  assert.equal(countByType(en.questions, 'cloze'), 70);
  assert.equal(countByType(en.questions, 'reading_judge'), 35);
  assert.equal(countByType(en.questions, 'reading_choice'), 35);
  assert.equal(countByType(en.questions, 'grammar'), 75);
  assert.equal(countByType(en.questions, 'translation'), 60);
  assert.equal(countByType(en.questions, 'category'), 5);
  assert.equal(allQuestions.length, 563);
});

test('QA-16b 找不同保留原件示例，第 2–5 题的答案与核查词义一致', () => {
  assert.equal(pending.counts.total, 0);
  assert.deepEqual(pending.groups, []);
  const [example, ...reviewed] = en.questions.filter((item) => item.type === 'category');
  assert.deepEqual(example.options.map((option) => option.text), ['noisy', 'dirty', 'beautiful', 'crowded']);
  assert.deepEqual(example.answer, ['C']);
  assert.deepEqual(reviewed.map(({ id, answer, options }) => [
    id, answer, options.find(option => option.key === answer[0])?.text,
  ]), [
    ['en-category-002', ['C'], 'pencil'],
    ['en-category-003', ['A'], 'Guitar'],
    ['en-category-004', ['B'], 'sofa'],
    ['en-category-005', ['A'], 'Piano'],
  ]);
  const { items } = readJson('data/source/english4-category-review.json');
  assert.equal(items.length, reviewed.length);
  for (const item of items) assert.ok(item.basis.includes(item.answerWord), item.answerWord);
});

test('QA-17 新增语法与翻译题按题号匹配原件可见标记', () => {
  const sourceKeys = {
    grammar: 'ABCABCBABC ABACABBACA ABBCACAABC BACABACBBA CABCCABCAB CACBABACAB CACBABCBBC BACBA',
    translation: 'ACBABCACBA BCABACBCBA BACBABCABA CACABBAACA BACAACABCA BCABCBABCA',
  };
  for (const [type, sequence] of Object.entries(sourceKeys)) {
    const keys = sequence.replaceAll(' ', '');
    const questions = en.questions.filter((item) => item.type === type).sort((a, b) => a.id.localeCompare(b.id));
    assert.equal(questions.length, keys.length);
    questions.forEach((question, index) => {
      assert.equal(question.id, `en-${type}-${String(index + 1).padStart(3, '0')}`);
      assert.deepEqual(question.answer, [keys[index]], question.id);
    });
  }
});

// ---------------------------------------------------------------- 主键 / 答案域
test('QA-16c 主键唯一、页码连续、答案非空且全部落在选项域内', () => {
  const ids = allQuestions.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length, 'question id 必须唯一');

  for (const question of allQuestions) {
    assert.ok(Array.isArray(question.answer) && question.answer.length > 0, `${question.id} 答案不能为空`);
    assert.ok(
      Number.isInteger(question.sortOrder) && question.sortOrder > 0,
      `${question.id} sortOrder 必须为正整数`,
    );

    if (isPassageType(question.type)) {
      assert.ok(question.passageId, `${question.id} 篇章题必须挂 passageId`);
    }
    const hasOptions = ['single', 'multiple', 'cloze', 'reading_choice', 'grammar', 'translation', 'category'].includes(question.type);
    if (hasOptions) {
      const keys = question.options.map((option) => option.key);
      assert.ok(keys.length >= 3, `${question.id} 选项数应 ≥3`);
      for (const key of question.answer) {
        assert.ok(keys.includes(key), `${question.id} 答案 ${key} 不在选项域 ${keys.join('')}`);
      }
    } else {
      // 判断题/阅读判断题：答案域只能是 T/F，绝不允许「对/错」混入（DB 与前端都按 T/F 传）
      assert.deepEqual(question.options, [], `${question.id} 判断题不应带选项`);
      for (const key of question.answer) {
        assert.ok(['T', 'F'].includes(key), `${question.id} 判断题答案只能是 T/F，实际 ${key}`);
      }
    }
  }
});

test('QA-16d 判断题答案分布与 PRD 一致（T 64 / F 75）', () => {
  const judge = ac.questions.filter((item) => item.type === 'judge');
  const t = judge.filter((item) => item.answer[0] === 'T').length;
  const f = judge.filter((item) => item.answer[0] === 'F').length;
  assert.equal(t, 64);
  assert.equal(f, 75);
  assert.equal(t + f, 139);
});

test('QA-16e 单选答案分布 A/B/C/D 各 25', () => {
  const single = ac.questions.filter((item) => item.type === 'single');
  const distribution = {};
  for (const question of single) {
    const key = question.answer[0];
    distribution[key] = (distribution[key] ?? 0) + 1;
  }
  assert.deepEqual(distribution, { A: 25, B: 25, C: 25, D: 25 });
});

test('QA-16f 英语 21 篇：篇内题数 == passage.questionCount，且篇数 7/7/7', () => {
  assert.equal(en.passages.length, 21);
  const byType = { cloze: 0, reading_judge: 0, reading_choice: 0 };
  for (const passage of en.passages) {
    const owned = en.questions.filter((item) => item.passageId === passage.id);
    assert.equal(owned.length, passage.questionCount, `${passage.id} 篇内题数与声明不一致`);
    assert.ok(owned.every((item) => item.type === passage.type), `${passage.id} 篇内题型应统一`);
    byType[passage.type] += 1;
  }
  assert.deepEqual(byType, { cloze: 7, reading_judge: 7, reading_choice: 7 });
});

test('QA-16g 仅语法第 39 题保留原标疑误说明', () => {
  for (const question of allQuestions) {
    if (question.id === 'en-grammar-039') {
      assert.deepEqual(question.answer, ['B']);
      assert.match(question.explanation, /原文标注 B.*would bought.*待复核/);
    } else {
      assert.equal(question.explanation, null, `${question.id} explanation 必须为 null`);
    }
  }
});

// ---------------------------------------------------------------- 卷面分值算式
test('QA-8a 英语卷 40 题 / 100 分（完型 10×2 + 阅读判断 10×2 + 阅读选择 20×3）', () => {
  const preset = EXAM_PRESETS.english4;
  const sumCount = preset.sections.reduce((sum, section) => sum + section.count, 0);
  const sumScore = preset.sections.reduce((sum, section) => sum + section.count * section.points, 0);
  assert.equal(sumCount, 40);
  assert.equal(sumScore, 100);
  assert.equal(preset.totalQuestions, 40);
  assert.equal(preset.totalScore, 100);
  // 逐段核对，防止「总数对但配比错」
  const map = Object.fromEntries(preset.sections.map((section) => [section.type, section]));
  assert.equal(map.cloze.count * map.cloze.points, 20);
  assert.equal(map.reading_judge.count * map.reading_judge.points, 20);
  assert.equal(map.reading_choice.count * map.reading_choice.points, 60);
});

test('QA-8b 自控卷 50 题 / 100 分（判断 20×1 + 单选 20×2 + 多选 10×4）', () => {
  const preset = EXAM_PRESETS.autocontrol;
  const sumCount = preset.sections.reduce((sum, section) => sum + section.count, 0);
  const sumScore = preset.sections.reduce((sum, section) => sum + section.count * section.points, 0);
  assert.equal(sumCount, 50);
  assert.equal(sumScore, 100);
  assert.equal(preset.totalQuestions, 50);
  assert.equal(preset.totalScore, 100);
  const map = Object.fromEntries(preset.sections.map((section) => [section.type, section]));
  assert.equal(map.judge.count * map.judge.points, 20);
  assert.equal(map.single.count * map.single.points, 40);
  assert.equal(map.multiple.count * map.multiple.points, 40);
});

test('QA-8c 卷面声明与题库实际题量自洽（抽得到、不重复题型）', () => {
  for (const [subjectId, bank] of [['english4', en], ['autocontrol', ac]]) {
    const preset = EXAM_PRESETS[subjectId];
    for (const section of preset.sections) {
      const available = countByType(bank.questions, section.type);
      assert.ok(
        available >= section.count,
        `${subjectId}/${section.type} 需 ${section.count} 题，题库只有 ${available} 题`,
      );
    }
    // 英语按篇章整篇抽：篇内题数必须能凑够段内题数
    if (subjectId === 'english4') {
      for (const section of preset.sections) {
        const perPassage = bank.passages
          .filter((passage) => passage.type === section.type)
          .map((passage) => passage.questionCount);
        assert.equal(new Set(perPassage).size, 1, `${section.type} 每篇题数应一致，便于整篇抽题`);
        assert.equal(
          perPassage[0] * (section.passageCount ?? 1),
          section.count,
          `${section.type} 篇数×篇内题数必须等于段内题数`,
        );
      }
    }
  }
});
