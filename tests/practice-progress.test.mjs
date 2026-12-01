import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createQaApi } from './qa-fixture.mjs';
import { createPageRenderer, createTestVite } from './qa-rendered-pages.mjs';

const base = 'http://qa.test';
let fixture;
before(async () => { fixture = await createQaApi(); });
after(() => fixture?.close());

async function learner() {
  const account = fixture.createUser();
  const login = await fixture.request(base + '/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(account),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  async function api(path, body) {
    const response = await fixture.request(base + path, {
      headers: { cookie, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
    });
    const payload = await response.json();
    assert.ok(response.ok, `${path}: ${JSON.stringify(payload.error)}`);
    return payload.data;
  }
  return { api, cookie };
}

const groups = '/api/practice/groups';
const single = { subjectId: 'autocontrol', type: 'single', mode: 'special' };

test('答到第 8 题切换，保留原组与判题；完成后两种顺序入口均从第 21 题开始', async () => {
  const { api } = await learner();
  const first = await api(groups, single);
  assert.deepEqual(first.questions.map(q => q.id), Array.from({ length: 20 }, (_, i) =>
    'ac-single-' + String(i + 1).padStart(3, '0')));
  for (const q of first.questions.slice(0, 7)) {
    await api('/api/attempts', { groupId: first.group.id, questionId: q.id, answer: ['A'] });
  }
  const saved = await api(`${groups}/${first.group.id}`);
  const other = await api(groups, { ...single, type: 'multiple' });
  const resume = await api('/api/practice/resume');
  assert.equal(resume.group.id, other.group.id);
  assert.deepEqual(resume.groups.map(g => g.id), [other.group.id, first.group.id]);
  assert.equal(saved.questions[saved.group.cursor].id, 'ac-single-008');
  assert.equal(saved.answeredQuestionIds.length, 7);
  assert.deepEqual(await api(`${groups}/${first.group.id}`), saved);
  // 选入旧组但没答的题依然是新题。
  assert.equal((await api(groups, single)).questions[0].id, 'ac-single-008');
  for (const q of first.questions.slice(7)) {
    await api('/api/attempts', { groupId: first.group.id, questionId: q.id, answer: ['A'] });
  }
  await api(`${groups}/${first.group.id}/finish`, {});
  assert.ok(!(await api('/api/practice/resume')).groups.some(g => g.id === first.group.id));
  const result = await api(`${groups}/${first.group.id}/result`);
  const next = await api(groups, { subjectId: result.subjectId, ...result.nextPractice });
  assert.equal(next.questions[0].id, 'ac-single-021');
  assert.equal(next.questions.at(-1).id, 'ac-single-040');
  const sequential = await api(groups, { ...single, mode: 'sequential' });
  assert.deepEqual(sequential.questions, next.questions);

  const { api: otherUser } = await learner();
  assert.deepEqual((await otherUser('/api/practice/resume')).groups, []);
  assert.equal((await otherUser(groups, single)).questions[0].id, 'ac-single-001');
});

test('篇章按整篇选，指定篇章、混合题型和随机练习都保留篇内顺序', async () => {
  const { api } = await learner();
  const cloze = { subjectId: 'english4', mode: 'special', type: 'cloze', limit: 1 };
  const first = await api(groups, cloze);
  assert.equal(first.group.total, 10);
  const firstPassage = first.passages[0].id;
  const ids = first.questions.map(q => q.id);
  assert.deepEqual((await api(groups, { ...cloze, passageId: firstPassage })).questions.map(q => q.id), ids);
  await api('/api/attempts', { questionId: ids[0], answer: ['B'] });
  const second = await api(groups, cloze);
  assert.equal(second.passages[0].id, 'en-cloze-02');
  await api('/api/attempts', { questionId: second.questions[0].id, answer: [] });
  assert.deepEqual((await api(groups, cloze)).questions, second.questions);
  assert.deepEqual((await api(groups, { subjectId: 'english4', mode: 'sequential', limit: 1 })).questions, second.questions);
  const random = await api(groups, { ...cloze, mode: 'random' });
  assert.notEqual(random.passages[0].id, firstPassage);
  const expected = await api(`/api/questions?subject=english4&passageId=${random.passages[0].id}`);
  assert.deepEqual(random.questions, expected.questions);
  // 补完另外六篇后，优先选仍有未答题的第一篇，并带上已答的小题。
  for (const q of (await api('/api/questions?subject=english4&type=cloze&limit=70')).questions) {
    if (q.passageId !== firstPassage) await api('/api/attempts', { questionId: q.id, answer: ['C'] });
  }
  assert.deepEqual((await api(groups, cloze)).questions.map(q => q.id), ids);
});

test('散题优先取未实际作答的题，剩余不足一组时可补入旧题', async () => {
  const { api } = await learner();
  const category = { subjectId: 'english4', type: 'category', mode: 'special' };
  const all = (await api(groups, category)).questions.map(q => q.id);
  for (const id of all.slice(0, -1)) await api('/api/attempts', { questionId: id, answer: ['A'] });
  await api('/api/attempts', { questionId: all.at(-1), answer: [] });
  const next = (await api(groups, category)).questions.map(q => q.id);
  assert.equal(next[0], all.at(-1));
  assert.deepEqual(new Set(next), new Set(all));
  const random = await api(groups, { ...category, mode: 'random' });
  assert.deepEqual(random.questions.map(q => q.id), [all.at(-1)]);
  const withRepeats = await api(groups, { ...category, mode: 'random', excludeRecent: false });
  assert.equal(withRepeats.questions[0].id, all.at(-1));
  assert.equal(withRepeats.questions.length, all.length);
});

test('英语白卷按 40 题评分且学习量为零；同题两次有效作答计两次、覆盖一道', async () => {
  const { api } = await learner();
  const beforeStats = await api('/api/stats');
  const beforeSubjects = await api('/api/subjects');
  const blank = await api('/api/exams', { subjectId: 'english4' });
  await api(`/api/exams/${blank.exam.id}/submit`, { answers: {} });
  const result = await api(`/api/exams/${blank.exam.id}/result`);
  assert.equal(result.score, 0);
  assert.equal(result.total, 100);
  assert.equal(result.unanswered, 40);
  assert.deepEqual(await api('/api/stats'), beforeStats);
  assert.deepEqual(await api('/api/subjects'), beforeSubjects);

  const paper = await api('/api/exams', { subjectId: 'english4' });
  const q = paper.questions[0];
  const partial = await api(`/api/exams/${paper.exam.id}/submit`, { answers: { [q.id]: ['A'] } });
  assert.equal(partial.unanswered, 39);
  const review = await api(`/api/exams/${paper.exam.id}/result`);
  const opposite = partial.correct ? ['B'] : review.wrongItems[0].answer;
  await api('/api/attempts', { questionId: q.id, answer: opposite });
  const stats = await api('/api/stats');
  const english = stats.bySubject.find(s => s.subjectId === 'english4');
  for (const bucket of [stats.totals, stats.today, english]) {
    assert.equal(bucket.attempted, 2);
    assert.equal(bucket.correct, 1);
    assert.equal(bucket.accuracy, 0.5);
  }
  assert.equal(stats.daily.at(-1).attempted, 2);
  assert.equal(stats.daily.at(-1).correct, 1);
  const subject = (await api('/api/subjects')).items.find(s => s.id === 'english4');
  assert.equal(subject.attemptTotal, 2);
  assert.equal(subject.attemptedCount, 1);
  assert.equal(subject.accuracy, 0.5);
  assert.equal(subject.byType.find(row => row.type === q.type).attempted, 1);
});

test('首页同时给出续练和换专项，已覆盖说明、我的统计和练习预加载均可从真实页面读取', async t => {
  const { api, cookie } = await learner();
  const blank = await api('/api/exams', { subjectId: 'english4' });
  await api(`/api/exams/${blank.exam.id}/submit`, { answers: {} });
  const first = await api(groups, single);
  for (const answer of [['A'], ['B']]) await api('/api/attempts', { questionId: first.questions[0].id, answer });
  const render = await createPageRenderer(t, base);
  const home = await render('index', '/', cookie);
  assert.equal(home.status, 200);
  const homeHtml = await home.text();
  const cards = homeHtml.match(/<article\b[^>]*>[\s\S]*?<\/article>/g);
  const ac = cards.find(card => card.includes('自动控制原理'));
  assert.ok(ac.includes(`href="/practice?group=${first.group.id}"`));
  assert.match(ac, /<button\b[^>]*data-open-sheet="autocontrol"[^>]*>换专项<\/button>/);
  assert.match(ac, /已覆盖 1\/283 题（重复作答不增加覆盖数）/);
  assert.match(cards.find(card => card.includes('大学英语')), /累计作答 0 次/);
  const me = await render('me', '/me', cookie);
  assert.equal(me.status, 200);
  assert.match(await me.text(), />大学英语（4）<\/p>\s*<dl\b[^>]*>(?:(?!<\/dl>)[\s\S])*?<dd\b[^>]*>0<\/dd>\s*<dt\b[^>]*>累计作答次数<\/dt>/);
  const practice = await render('practice', `/practice?group=${first.group.id}`, cookie);
  assert.equal(practice.status, 200);
  assert.ok(practice.headers.get('link')?.includes(`</api/practice/groups/${first.group.id}>; rel=preload`));
});

test('渲染专项列表、答题卡和考试计时条，可读出原组入口、逐题正误和离开提示', async t => {
  const { api } = await learner();
  const original = await api(groups, single);
  const current = await api(groups, { ...single, type: 'multiple' });
  const resume = await api('/api/practice/resume');
  const subject = (await api('/api/subjects')).items.find(item => item.id === single.subjectId);
  const vite = await createTestVite(t);
  const { TopicSheet } = await vite.ssrLoadModule('/src/islands/TopicSheet.tsx');
  const { AnswerSheet } = await vite.ssrLoadModule('/src/islands/practice/AnswerSheet.tsx');
  const { ExamTimer } = await vite.ssrLoadModule('/src/islands/exam/ExamTimer.tsx');
  for (const compact of [false, true]) {
    const html = renderToStaticMarkup(createElement(TopicSheet, { subject, groups: resume.groups, currentGroup: current.group, compact }));
    assert.ok(html.includes(`href="/practice?group=${original.group.id}"`));
    assert.ok(!html.includes(`href="/practice?group=${current.group.id}"`));
  }
  const sheet = renderToStaticMarkup(createElement(AnswerSheet, {
    questionIds: ['a', 'b', 'c'], index: 2, sections: [{ key: 'loose', title: '本组题目', indexes: [0, 1, 2] }],
    results: { a: { correct: true }, b: { correct: false } }, onPick() {},
  }));
  assert.match(sheet, /aria-label="第 1 题，答对"[^>]*bg-correct-soft/);
  assert.match(sheet, /aria-label="第 2 题，答错"[^>]*bg-wrong-soft/);
  assert.match(sheet, /aria-current="step" aria-label="第 3 题，未作答"[^>]*bg-white/);
  const timer = renderToStaticMarkup(createElement(ExamTimer, {
    expiresAt: new Date(Date.now() + 600_000).toISOString(), answered: 0, total: 40, onExpire() {},
  }));
  assert.match(timer, /离开页面后仍会计时/);
  assert.match(timer, /role="timer"/);
});
