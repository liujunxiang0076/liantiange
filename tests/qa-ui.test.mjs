/**
 * 已上线功能的浏览器回归。运行 pnpm test:qa:ui。
 * 与原有 E2E 共用 playwright-core 和本机 Chrome，可用 LT_PW_DIR 指定模块目录，
 * 或用 LT_CHROME_PATH 指定可执行文件。本站点、数据库与账号均在本次测试创建。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { dev } from 'astro';
import Database from 'better-sqlite3';
import explanationSeeds from '../data/explanations.json' with { type: 'json' };
import { createQaDatabase } from './qa-fixture.mjs';

const require = createRequire(process.env.LT_PW_DIR ? path.resolve(process.env.LT_PW_DIR, 'package.json') : import.meta.url);
const { chromium } = require('playwright-core');
const questions = new Map(['autocontrol', 'english4'].flatMap(subject =>
  JSON.parse(readFileSync(`data/banks/${subject}.json`, 'utf8')).questions.map(q => [
    q.id, { ...q, explanation: q.explanation || explanationSeeds[q.id] || null },
  ]),
));
const green = 'rgb(22, 163, 74)';
const red = 'rgb(220, 38, 38)';
let fixture;
let site;
let browser;

before(async () => {
  browser = await chromium.launch(process.env.LT_CHROME_PATH
    ? { executablePath: process.env.LT_CHROME_PATH }
    : { channel: 'chrome' });
  fixture = createQaDatabase();
  process.env.DB_PATH = fixture.dbPath;
  process.env.SESSION_SECRET = fixture.sessionSecret;
  site = await dev({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
});

after(async () => {
  try {
    await browser?.close();
  } finally {
    try {
      await site?.stop();
    } finally {
      fixture?.remove();
    }
  }
});

async function learner(t, account = fixture.createUser()) {
  const context = await browser.newContext({
    baseURL: `http://127.0.0.1:${site.address.port}`,
    viewport: { width: 1280, height: 900 },
    reducedMotion: 'reduce',
  });
  t.after(() => context.close());
  async function api(url, body) {
    const response = body === undefined
      ? await context.request.get(url)
      : await context.request.post(url, { data: body });
    assert.ok(response.ok(), `${url} → ${response.status()}`);
    return (await response.json()).data;
  }
  const { user } = await api('/api/auth/login', account);
  assert.equal(user.email, account.email);
  return { page: await context.newPage(), api, context };
}

function singleGroup(api, limit) {
  return api('/api/practice/groups', { subjectId: 'autocontrol', mode: 'special', type: 'single', limit });
}

function wrongKey(q) {
  return q.options.find(option => !questions.get(q.id).answer.includes(option.key)).key;
}

function clickAnswer(page, q, key) {
  const option = q.options.find(item => item.key === key);
  return page.getByRole('group', { name: '选项' }).getByRole('button', { name: option.text, exact: true }).click();
}

async function checkScore(page, text, color) {
  const score = page.locator('main header').getByText(text, { exact: true });
  await score.waitFor();
  assert.equal(await score.evaluate(el => getComputedStyle(el).color), color);
}

test('从看结果进入低分错题列表，点击第二道错题只重练该题，原结果保持不变', async t => {
  const { page, api } = await learner(t);
  const { group, questions: [first, second, last] } = await singleGroup(api, 3);
  for (const q of [first, second]) {
    await api('/api/attempts', { groupId: group.id, questionId: q.id, answer: [wrongKey(q)] });
  }
  await page.goto(`/practice?group=${group.id}`);
  await clickAnswer(page, last, questions.get(last.id).answer[0]);
  await page.getByText('回答正确', { exact: true }).waitFor();
  await page.getByRole('button', { name: '看结果' }).click();
  await page.waitForURL(url => url.pathname === '/result' && url.searchParams.get('group') === group.id);
  const originalUrl = page.url();
  const resultPath = `/api/practice/groups/${group.id}/result`;
  const original = await api(resultPath);
  await checkScore(page, '1 / 3 题', red);
  const list = page.getByRole('region', { name: '错题', exact: true });
  assert.equal(await list.getByRole('button').count(), 2);
  const row = list.getByRole('button').filter({ hasText: second.stem.slice(0, 24) });
  assert.match(await row.innerText(), /我的答案/);
  await row.click();
  await page.waitForURL(url => url.pathname === '/practice');
  const retryId = new URL(page.url()).searchParams.get('group');
  assert.ok(retryId && retryId !== group.id);
  const retry = await api(`/api/practice/groups/${retryId}`);
  assert.deepEqual(retry.questions.map(q => q.id), [second.id]);
  await clickAnswer(page, second, questions.get(second.id).answer[0]);
  await page.getByText('回答正确', { exact: true }).waitFor();
  await page.getByRole('button', { name: '看结果' }).click();
  await checkScore(page, '1 / 1 题', green);
  await page.goto(originalUrl);
  await checkScore(page, '1 / 3 题', red);
  assert.equal(await list.getByRole('button').count(), 2);
  assert.deepEqual(await api(resultPath), original);
});

test('考试结果按加权分数着色，60 分绿色、59 分红色', async t => {
  const { page, api } = await learner(t);
  for (const [score, color] of [[60, green], [59, red]]) {
    const paper = await api('/api/exams', { subjectId: 'autocontrol' });
    // 20/50 题正确也可得 60 分，39/50 题正确也可能只有 59 分。
    const singles = paper.questions.filter(q => q.type === 'single');
    const answered = score === 60
      ? [...paper.questions.filter(q => q.type === 'multiple'), ...singles.slice(0, 10)]
      : [...paper.questions.filter(q => q.type === 'judge').slice(0, 19), ...singles];
    const answers = Object.fromEntries(answered.map(q => [q.id, questions.get(q.id).answer]));
    const finished = await api(`/api/exams/${paper.exam.id}/submit`, { answers });
    assert.equal(finished.score, score);
    const response = await page.goto(finished.resultUrl);
    assert.equal(response.status(), 200);
    await checkScore(page, `${score} / 100 分`, color);
  }
});

test('错题筛选按科目、题型和状态组合生效，可展开详情并在状态列查看掌握进度', async t => {
  const { page, api } = await learner(t);
  const pending = questions.get('ac-single-081');
  const mastered = questions.get('ac-single-082');
  const english = questions.get('en-grammar-001');
  const wrong = wrongKey(pending);
  for (const q of [pending, mastered, english]) {
    await api('/api/attempts', { questionId: q.id, answer: [wrongKey(q)] });
  }
  const judge = questions.get('ac-judge-001');
  await api('/api/attempts', { questionId: judge.id, answer: [judge.answer[0] === 'T' ? 'F' : 'T'] });
  await api('/api/wrong/master', { questionId: mastered.id });
  const retry = await api('/api/practice/groups', { subjectId: 'autocontrol', mode: 'wrong', questionId: pending.id });
  await api('/api/attempts', { groupId: retry.group.id, questionId: pending.id, answer: pending.answer });

  await page.goto('/wrong');
  const table = page.getByRole('table');
  const rows = table.locator('tbody tr');
  const rowFor = q => rows.filter({ hasText: q.stem });
  await rows.nth(2).waitFor();
  assert.equal(await rows.count(), 3);
  async function filter(group, label) {
    await page.getByRole('group', { name: group }).getByRole('button', { name: label, exact: true }).click();
  }
  await filter('按科目筛选', '自动控制原理');
  await rowFor(english).waitFor({ state: 'detached' });
  await rowFor(judge).waitFor();
  assert.equal(await rows.count(), 2);
  await filter('按题型筛选', '单选');
  const row = rowFor(pending);
  await rowFor(judge).waitFor({ state: 'detached' });
  await row.waitFor();
  assert.equal(await rows.count(), 1);
  const headers = await table.getByRole('columnheader').allTextContents();
  const statusColumn = headers.indexOf('状态');
  assert.ok(statusColumn >= 0);
  assert.ok(!headers.includes('连续答对'));
  assert.equal(await row.getByRole('cell').nth(statusColumn).innerText(), '待复习 · 连对 1/2');
  await page.getByText(/错题重练时连续答对 2 次即标为已掌握/).waitFor();

  const details = row.locator('details');
  assert.equal(await details.getAttribute('open'), null);
  await details.locator('summary').click();
  await details.getByText(`我的答案：${wrong}`, { exact: true }).waitFor();
  await details.getByText(`正确答案：${pending.answer.join('、')}`, { exact: true }).waitFor();
  await details.getByRole('heading', { name: '解析', exact: true }).waitFor();
  await details.getByText(pending.explanation || '暂无解析', { exact: true }).waitFor();
  for (const option of pending.options) {
    await details.getByText(`${option.key}. ${option.text}`, { exact: true }).waitFor();
  }
  await filter('按状态筛选', '已掌握');
  const manual = rowFor(mastered);
  await manual.waitFor();
  assert.equal(await rows.count(), 1);
  assert.equal(await manual.getByRole('cell').nth(statusColumn).innerText(), '已掌握');
});

test('练习页和收藏列表都能取消收藏，刷新后两处同步', async t => {
  const { page, api } = await learner(t);
  const { group, questions: [q] } = await singleGroup(api, 1);
  const practice = `/practice?group=${group.id}`;
  const favorites = '/wrong?tab=favorite';
  const add = page.getByRole('button', { name: '☆ 收藏', exact: true });
  const remove = page.getByRole('button', { name: '★ 已收藏', exact: true });
  await page.goto(practice);
  await add.click();
  await remove.click();
  await add.waitFor();
  await page.goto(favorites);
  await page.getByText('还没有收藏的题目', { exact: true }).waitFor();

  await page.goto(practice);
  await add.click();
  await remove.waitFor();
  await page.goto(favorites);
  const row = page.getByRole('row').filter({ hasText: q.stem.slice(0, 24) });
  await row.getByRole('button', { name: '取消收藏' }).click();
  await page.getByText('还没有收藏的题目', { exact: true }).waitFor();
  await page.reload();
  await page.getByText('还没有收藏的题目', { exact: true }).waitFor();
  await page.goto(practice);
  await add.waitFor();
  assert.deepEqual((await api('/api/favorites')).items, []);
});

test('同题重答按次数显示在首页与我的，窄屏顶栏的首页链接可返回首页', async t => {
  const { page, api } = await learner(t);
  const q = questions.get('ac-single-081');
  for (const answer of [[wrongKey(q)], q.answer]) {
    await api('/api/attempts', { questionId: q.id, answer });
  }
  const english = questions.get('en-grammar-001');
  await api('/api/attempts', { questionId: english.id, answer: english.answer });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/me');
  const stats = page.getByRole('region', { name: '统计', exact: true });
  for (const [name, count] of [['自动控制原理', 2], ['大学英语（4）', 1]]) {
    const subject = stats.getByText(name, { exact: true }).locator('..');
    const metric = subject.getByText('累计作答次数', { exact: true }).locator('..');
    assert.equal(await metric.locator('dd').innerText(), String(count));
  }
  const home = page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '首页', exact: true });
  assert.equal(await home.getAttribute('href'), '/');
  await home.click();
  await page.waitForURL(url => url.pathname === '/');
  const today = page.getByText('今日作答次数', { exact: true }).locator('..');
  await today.getByText('3', { exact: true }).waitFor();
  for (const [name, count] of [['自动控制原理', 2], ['大学英语（4）', 1]]) {
    const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name, exact: true }) });
    await card.getByText(`累计作答 ${count} 次`, { exact: false }).waitFor();
    await card.getByText(/已覆盖 1\/.*重复作答不增加覆盖数/).waitFor();
  }
});

test('从首页续做后可回看已交题的选择、正误与解析，已答选项锁定', async t => {
  const { page, api } = await learner(t);
  const { group, questions: [first, next] } = await singleGroup(api, 2);
  const wrong = wrongKey(first);
  const right = questions.get(first.id).answer[0];
  await page.goto(`/practice?group=${group.id}`);
  await clickAnswer(page, first, wrong);
  await page.getByText('回答错误', { exact: true }).waitFor();
  await page.evaluate(() => localStorage.clear());
  await page.goto('/');
  await page.getByRole('link', { name: /继续上次练习.*第/ }).click();
  await page.getByText(next.stem, { exact: true }).waitFor();
  await page.getByRole('button', { name: '上一题' }).click();
  const feedback = page.getByRole('status').filter({ hasText: '回答错误' });
  await feedback.waitFor();
  assert.ok((await feedback.innerText()).includes(`正确答案：${right}`));
  assert.ok((await feedback.innerText()).includes(`你的答案：${wrong}`));
  await page.getByRole('region', { name: '解析' }).waitFor();
  const buttons = page.getByRole('group', { name: '选项' }).getByRole('button');
  assert.equal(await buttons.count(), first.options.length);
  for (const button of await buttons.all()) assert.ok(await button.isDisabled());
  const detail = await api(`/api/practice/groups/${group.id}`);
  assert.deepEqual(detail.answeredQuestionIds, [first.id]);
  assert.deepEqual(detail.results[first.id].userAnswer, [wrong]);
});

for (const width of [390, 1280]) {
  test(`${width}px 换专项失败可重试，换组后可从练习页和首页找回第 8 题`, async t => {
    const { page, api } = await learner(t);
    await page.setViewportSize({ width, height: 900 });
    const first = await singleGroup(api, 20);
    for (const [i, q] of first.questions.slice(0, 7).entries()) {
      await api('/api/attempts', {
        groupId: first.group.id, questionId: q.id, answer: i === 1 ? [wrongKey(q)] : questions.get(q.id).answer,
      });
    }
    const original = `/practice?group=${first.group.id}`;
    await page.goto(original);
    const eighth = page.getByText(first.questions[7].stem, { exact: true });
    await eighth.waitFor();
    await page.getByRole('button', { name: '答题卡', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: '答题卡' });
    for (const [label, color] of [['第 1 题，答对', green], ['第 2 题，答错', red]]) {
      assert.equal(await sheet.getByRole('button', { name: label, exact: true })
        .evaluate(el => getComputedStyle(el).color), color);
    }
    assert.equal(await sheet.getByRole('button', { name: '第 8 题，未作答' }).getAttribute('aria-current'), 'step');
    await sheet.getByRole('button', { name: '关闭' }).click();

    const switchButton = page.getByRole('button', { name: '换专项', exact: true });
    await switchButton.click();
    const chooser = page.getByRole('dialog', { name: '换专项' });
    await page.route('**/api/practice/groups', route => route.fulfill({
      status: 503, contentType: 'application/json',
      body: JSON.stringify({ data: null, error: { code: 'INTERNAL', message: '组题暂时不可用' } }),
    }), { times: 1 });
    if (width === 390) await chooser.getByRole('combobox', { name: '专项科目' }).selectOption('english4');
    const topic = chooser.getByRole('button', { name: width === 390 ? /^找出不同类别的词语/ : /^多选/ });
    await topic.click();
    await chooser.getByRole('alert').filter({ hasText: '组题暂时不可用' }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get('group'), first.group.id);
    await topic.click();
    await page.waitForURL(url => url.pathname === '/practice' && url.searchParams.get('group') !== first.group.id);
    await switchButton.click();
    if (width === 390) await chooser.getByRole('combobox', { name: '专项科目' }).selectOption('autocontrol');
    const oldGroup = chooser.getByRole('link', { name: /单选 · 已答 7\/20/ });
    assert.equal(await oldGroup.getAttribute('href'), original);
    await oldGroup.click();
    await eighth.waitFor();
    assert.equal(new URL(page.url()).searchParams.get('group'), first.group.id);

    await page.goto('/');
    const card = page.getByRole('article').filter({ hasText: '自动控制原理' });
    await card.getByRole('link', { name: '继续上次练习', exact: true }).waitFor();
    await card.getByRole('button', { name: '换专项' }).click();
    await page.getByRole('dialog').getByRole('link', { name: /单选 · 已答 7\/20/ }).click();
    await eighth.waitFor();
    await page.getByRole('button', { name: '下一题' }).click();
    await page.reload();
    await page.getByText(first.questions[8].stem, { exact: true }).waitFor();
    for (const q of first.questions.slice(7)) {
      await api('/api/attempts', { groupId: first.group.id, questionId: q.id, answer: questions.get(q.id).answer });
    }
    const { resultUrl } = await api(`/api/practice/groups/${first.group.id}/finish`, {});
    await page.goto(resultUrl);
    await page.getByRole('button', { name: '练下一组' }).click();
    await page.waitForURL(url => url.pathname === '/practice');
    const next = await api('/api/practice/groups/' + new URL(page.url()).searchParams.get('group'));
    assert.equal(next.questions[0].id, 'ac-single-021');
  });
}

test('考试离开时提示计时，取消可留在原题，返回后沿用同一截止时间', async t => {
  const { page, api } = await learner(t);
  const { exam } = await api('/api/exams', { subjectId: 'autocontrol' });
  await page.goto('/exam');
  await page.getByText('离开页面后仍会计时').waitFor();
  const home = page.getByRole('link', { name: '首页', exact: true });
  for (const leave of [false, true]) {
    const handled = page.waitForEvent('dialog').then(async dialog => {
      assert.equal(dialog.type(), 'confirm');
      assert.match(dialog.message(), /继续计时/);
      if (leave) await dialog.accept();
      else await dialog.dismiss();
    });
    await Promise.all([handled, home.click()]);
    if (leave) await page.waitForURL(url => url.pathname === '/');
    assert.equal(new URL(page.url()).pathname, leave ? '/' : '/exam');
  }
  await page.goto('/exam');
  await page.getByRole('timer').waitFor();
  const active = await api('/api/exams/active');
  assert.equal(active.exam.id, exam.id);
  assert.equal(active.exam.expiresAt, exam.expiresAt);
});

test('已登录的普通账号直接访问 /admin/banks 会重定向到首页', async t => {
  const { page, context } = await learner(t);
  const redirect = await context.request.get('/admin/banks', { maxRedirects: 0 });
  assert.equal(redirect.status(), 302);
  assert.equal(new URL(redirect.headers().location, redirect.url()).pathname, '/');
  const home = await page.goto('/admin/banks');
  assert.equal(home.status(), 200);
  assert.equal(new URL(page.url()).pathname, '/');
  await page.getByRole('region', { name: '今日进度' }).waitFor();
});

test('手机端五题保存、关页后，另一浏览器到期进入原成绩并只重练本场三道错题', async t => {
  const account = fixture.createUser();
  const { page, api } = await learner(t, account);
  await page.setViewportSize({ width: 390, height: 844 });
  const { exam, questions: paper } = await api('/api/exams', { subjectId: 'english4' });
  await api('/api/attempts', { questionId: 'en-grammar-001', answer: [wrongKey(questions.get('en-grammar-001'))] });
  await page.goto('/exam');
  for (const [index, q] of paper.slice(0, 5).entries()) {
    await clickAnswer(page, q, index < 3 ? wrongKey(q) : questions.get(q.id).answer[0]);
    if (index < 4) await page.getByRole('button', { name: '下一题 →' }).click();
  }
  await page.getByText('已保存', { exact: true }).waitFor();
  assert.equal(Object.keys((await api('/api/exams/' + exam.id)).savedAnswers).length, 5);
  await page.close();

  const db = new Database(fixture.dbPath);
  try {
    db.prepare('UPDATE exams SET expires_at = ? WHERE id = ?').run(new Date().toISOString(), exam.id);
  } finally {
    db.close();
  }
  const desktop = await learner(t, account);
  await desktop.page.goto('/exam');
  await desktop.page.waitForURL(url => url.searchParams.get('exam') === exam.id);
  await desktop.page.getByText('错题（3）', { exact: true }).waitFor();
  await desktop.page.getByText(/未答 35 题/).waitFor();
  await desktop.page.getByRole('button', { name: '重练错题' }).click();
  await desktop.page.waitForURL(url => url.pathname === '/practice');
  const group = await desktop.api('/api/practice/groups/' + new URL(desktop.page.url()).searchParams.get('group'));
  assert.deepEqual(group.questions.map(q => q.id), paper.slice(0, 3).map(q => q.id));
});

test('断网草稿在新页仍显示仅存本机，联网重试后显示已保存，旧回执不能盖掉刚改的选项', async t => {
  const { page: originalPage, api, context } = await learner(t);
  const { exam, questions: [first] } = await api('/api/exams', { subjectId: 'english4' });
  const path = '/api/exams/' + exam.id;
  const endpoint = '**' + path + '/answers';
  await context.route(endpoint, route => route.abort());
  await originalPage.goto('/exam');
  await clickAnswer(originalPage, first, 'A');
  await originalPage.getByText('仅存本机', { exact: true }).waitFor();
  // 保留原页，避免 pagehide 的 keepalive 保存绕过拦截。新页共享本地草稿。
  const page = await context.newPage();
  await page.goto('/exam');
  await page.getByText('仅存本机', { exact: true }).waitFor();
  let release;
  const waitForRelease = new Promise(resolve => { release = resolve; });
  let received;
  const firstResponse = new Promise(resolve => { received = resolve; });
  await page.route(endpoint, async route => {
    const response = await route.fetch();
    if (route.request().postDataJSON().changes[first.id].value[0] === 'A') {
      received();
      await waitForRelease;
    }
    await route.fulfill({ response });
  });
  try {
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await firstResponse;
    await clickAnswer(page, first, 'B');
  } finally {
    release();
  }
  await page.getByText('已保存', { exact: true }).waitFor();
  assert.deepEqual((await api(path)).savedAnswers[first.id], ['B']);
  const selected = page.getByRole('group', { name: '选项' }).getByRole('button', {
    name: first.options.find(option => option.key === 'B').text, exact: true,
  });
  assert.equal(await selected.getAttribute('aria-pressed'), 'true');
});

test('在错题本和收藏筛英语语法后，开始按钮沿用该页筛选', async t => {
  const { page, api } = await learner(t);
  const ids = ['en-grammar-001', 'en-grammar-002', 'en-translation-001', 'ac-single-001'];
  for (const id of ids) {
    await api('/api/attempts', { questionId: id, answer: [wrongKey(questions.get(id))] });
    await api('/api/favorites', { questionId: id });
  }
  await api('/api/wrong/master', { questionId: ids[1] });
  for (const tab of ['wrong', 'favorite']) {
    await page.goto('/wrong?tab=' + tab);
    await page.getByRole('button', { name: '大学英语（4）', exact: true }).click();
    await page.getByRole('button', { name: '语法', exact: true }).click();
    if (tab === 'wrong') await page.getByRole('group', { name: '按状态筛选' }).getByRole('button', { name: '已掌握' }).click();
    await page.getByRole('button', { name: tab === 'wrong' ? /开始重练/ : '开始练习' }).click();
    await page.waitForURL(url => url.pathname === '/practice');
    const group = await api('/api/practice/groups/' + new URL(page.url()).searchParams.get('group'));
    assert.deepEqual(new Set(group.questions.map(q => q.id)), new Set(tab === 'wrong' ? [ids[1]] : ids.slice(0, 2)));
  }
});
