import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import Database from 'better-sqlite3';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createQaDatabase } from './qa-fixture.mjs';
import { createTestVite } from './qa-rendered-pages.mjs';
import seeds from '../data/explanations.json' with { type: 'json' };
import review from '../data/explanations-review.json' with { type: 'json' };

const adminApi = '/api/admin/ai-explanations';
const baseUrl = 'http://127.0.0.1:3100/v1';
const fakeKey = randomUUID();
const config = { baseUrl, model: 'mock-model', apiKey: fakeKey };
const generated = '文中直接给出了这个时间，其他选项与原文不符。';
const reviewFixture = { id: 'qa-review-judge', answer: ['F'], issue: '测试用复核意见' };
const completion = (content = generated) => Response.json({ choices: [{ message: { content }, finish_reason: 'stop' }] });
const read = (db, id) => db.prepare('SELECT explanation, ai_generated FROM questions WHERE id = ?').get(id);
let directory, db, app, admin, student, requests, reply;

function runScript(script, database, ...args) {
  execFileSync(process.execPath, [`scripts/${script}.mjs`, ...args], {
    env: { ...process.env, DB_PATH: database }, stdio: ['ignore', 'ignore', 'inherit'],
  });
}

async function call(url, cookie, body, method = body === undefined ? 'GET' : 'POST') {
  const response = await app.request(url, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const raw = await response.text();
  assert.ok(!raw.includes(fakeKey), '响应中出现完整 Key');
  return { status: response.status, ...JSON.parse(raw) };
}

const explain = (id, body) => call(`/api/questions/${id}/explain`, student, body, 'POST');
const answer = (questionId, extra) => call('/api/attempts', student, { questionId, answer: ['B'], ...extra });
async function configure() {
  assert.equal((await call(adminApi, admin, config)).status, 200);
}

const status = async () => (await call(adminApi, admin)).data;
const control = async (action) => {
  const response = await call(adminApi + '/batch', admin, { action });
  assert.equal(response.status, 200);
  return response.data.batch;
};

function onlyMissing(...ids) {
  db.prepare("UPDATE questions SET explanation = '夹具已有解析' WHERE explanation IS NULL").run();
  const clear = db.prepare('UPDATE questions SET explanation = NULL, ai_generated = 0 WHERE id = ?');
  for (const id of ids) assert.equal(clear.run(id).changes, 1);
}

function addReviewFixture(t) {
  db.prepare(`INSERT INTO questions (id, subject_id, type, stem, answer, created_at)
    VALUES (?, 'autocontrol', 'judge', '测试判断题', ?, CURRENT_TIMESTAMP)`)
    .run(reviewFixture.id, JSON.stringify(reviewFixture.answer));
  review.push(reviewFixture);
  t.after(() => review.pop());
  return reviewFixture;
}

test.before(async () => {
  mkdirSync('.tmp', { recursive: true });
  directory = mkdtempSync(path.resolve('.tmp/ai-explanations-'));
  process.env.DB_PATH = path.join(directory, 'test.db');
  process.env.SESSION_SECRET = randomUUID();
  runScript('import-banks', process.env.DB_PATH);
  ({ db } = await import('../src/server/db/index.ts'));
  ({ getApp: app } = await import('../src/server/app.ts'));
  app = app();
  const { insertUser } = await import('../src/server/db/users.ts');
  const { createSession } = await import('../src/server/db/sessions.ts');
  const { hashSessionToken, sessionExpiryIso } = await import('../src/server/lib/session.ts');
  function session(email) {
    const user = insertUser({ email, passwordHash: 'unused' });
    const token = randomUUID();
    createSession({ id: hashSessionToken(token), userId: user.id, expiresAt: sessionExpiryIso() });
    return `lt_session=${token}`;
  }
  admin = session('admin@liantiange.local');
  student = session('student@example.test');
});

test.beforeEach((t) => {
  db.exec('SAVEPOINT testcase');
  requests = [];
  reply = () => completion();
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({
      url, method: init.method, authorized: init.headers.Authorization === `Bearer ${fakeKey}`,
      body: JSON.parse(init.body),
    });
    return reply();
  });
});
test.afterEach(() => db.exec('ROLLBACK TO testcase; RELEASE testcase'));
test.after(() => { db?.close(); if (directory) rmSync(directory, { recursive: true, force: true }); });

test('新库和既有库自动填种子，保留原注、人工解析及按需缓存，排除待复核题', () => {
  assert.equal(Object.keys(seeds).length, 238);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM questions WHERE ai_generated = 1').get().n, 238);
  for (const [id, explanation] of Object.entries(seeds)) assert.deepEqual(read(db, id), { explanation, ai_generated: 1 });
  for (const { id } of review) assert.deepEqual(read(db, id), { explanation: null, ai_generated: 0 });
  assert.equal(read(db, 'en-grammar-039').ai_generated, 0);

  const otherPath = path.join(directory, 'upgrade.db');
  runScript('import-banks', otherPath);
  const other = new Database(otherPath);
  try {
    const [manual, empty] = Object.keys(seeds);
    other.prepare('UPDATE questions SET explanation = ?, ai_generated = 0 WHERE id = ?').run('人工注解', manual);
    other.prepare('UPDATE questions SET explanation = NULL, ai_generated = 0 WHERE id = ?').run(empty);
    other.prepare('UPDATE questions SET explanation = ?, ai_generated = 1 WHERE id = ?').run(generated, 'en-grammar-001');
    other.prepare('UPDATE questions SET explanation = ?, ai_generated = 1 WHERE id = ?').run(generated, 'en-grammar-039');
    runScript('migrate', otherPath);
    runScript('import-banks', otherPath);
    assert.deepEqual(read(other, manual), { explanation: '人工注解', ai_generated: 0 });
    assert.deepEqual(read(other, empty), { explanation: seeds[empty], ai_generated: 1 });
    assert.deepEqual(read(other, 'en-grammar-001'), { explanation: generated, ai_generated: 1 });
    assert.deepEqual(read(other, 'en-grammar-039'), { explanation: generated, ai_generated: 1 });
    assert.match(other.prepare("SELECT manual_note FROM questions WHERE id = 'en-grammar-039'").pluck().get(), /would bought.*待复核/);
  } finally { other.close(); }
});

test('ac-judge-137 保留答案 F 和空解析，退出后台待复核列表', async () => {
  const { getWithAnswer, listExplanationAnnotations } = await import('../src/server/db/questions.ts');
  const id = 'ac-judge-137';
  const question = getWithAnswer(id);
  assert.deepEqual(question.answer, ['F']);
  assert.equal(question.explanation, null);
  assert.equal(question.aiGenerated, false);
  assert.ok(!listExplanationAnnotations().some(entry => entry.id === id));
});

test('只有管理员可读写和测试配置，留空保留 Key，测试表单可用，清除后已缓存解析仍可读', async () => {
  for (const [url, body] of [[adminApi], [adminApi, config], [adminApi + '/test', {}], [adminApi + '/batch', {}]]) {
    assert.equal((await call(url, null, body)).status, 401);
    assert.equal((await call(url, student, body)).status, 404);
  }
  assert.deepEqual((await call(adminApi, admin)).data, {
    baseUrl: 'https://api.qnaigc.com/v1', model: 'qiniu/conatus-free', keyConfigured: false, todayCalls: 0, missing: 324,
    dailyLimit: 300, batch: { state: 'idle', succeeded: 0, failed: 0, nextRunAt: null, nextRetryAt: null, results: [] },
  });
  assert.equal((await call(adminApi + '/batch', admin, {})).status, 409);
  assert.equal((await call(adminApi, admin, { ...config, dailyLimit: 0 })).status, 400);
  assert.equal((await call(adminApi + '/test', admin, {})).status, 409);
  assert.equal((await call(adminApi, admin, { ...config, baseUrl: 'file:///invalid' })).status, 400);
  await configure();
  await call(adminApi, admin, { baseUrl: baseUrl + '/', model: 'saved-model', apiKey: '' });
  const tested = await call(adminApi + '/test', admin, { model: 'unsaved-model' });
  assert.equal(tested.data.model, 'saved-model');
  assert.equal(tested.data.keyConfigured, true);
  assert.equal(tested.data.todayCalls, 1);
  assert.deepEqual(requests.map((r) => [r.method, r.url, r.authorized, r.body.model]), [
    ['POST', baseUrl + '/chat/completions', true, 'unsaved-model'],
  ]);
  assert.equal(requests[0].body.messages.length, 1);
  assert.ok(requests[0].body.max_tokens <= 16);
  assert.equal((await call(adminApi, admin, { ...config, apiKey: null })).data.keyConfigured, false);
  const id = 'ac-judge-001';
  assert.equal((await explain(id)).status, 404);
  await answer(id, { answer: ['F'] });
  assert.deepEqual((await explain(id)).data, { explanation: seeds[id], aiGenerated: true });
  assert.equal((await explain(id, { force: true })).status, 409);
  assert.deepEqual(read(db, id), { explanation: seeds[id], ai_generated: 1 });
  await answer('en-grammar-001');
  assert.equal((await explain('en-grammar-001')).status, 409);
  assert.equal(requests.length, 1);
});

test('同时生成只发一次，提交、续练、结果和错题本都读回同一份解析', async () => {
  const id = 'en-rchoice-01-q01';
  await configure();
  assert.equal((await answer(id)).data.correct, false);
  const group = (await call('/api/practice/groups', student, { subjectId: 'english4', mode: 'wrong', questionId: id })).data;
  assert.ok(!('explanation' in group.questions[0]));
  assert.equal((await answer(id, { groupId: group.group.id })).data.explanation, null);
  const gate = Promise.withResolvers();
  reply = async () => { await gate.promise; return completion(); };
  const concurrent = Promise.all([explain(id), explain(id)]);
  await setImmediate();
  assert.equal(requests.length, 1);
  gate.resolve();
  for (const response of await concurrent) assert.deepEqual(response.data, { explanation: generated, aiGenerated: true });
  assert.deepEqual(read(db, id), { explanation: generated, ai_generated: 1 });
  const [request] = requests;
  const prompt = JSON.parse(request.body.messages[1].content);
  assert.equal(request.body.model, config.model);
  assert.ok(request.authorized && prompt.篇章.length > 100);
  assert.deepEqual(prompt.选项, group.questions[0].options);
  assert.equal(prompt.题干, group.questions[0].stem);
  assert.deepEqual(prompt.标准答案, ['A']);
  assert.match(request.body.messages[0].content, /中文.*1–3.*标准答案.*其他选项.*待复核/);
  const groupUrl = '/api/practice/groups/' + group.group.id;
  const items = [
    (await explain(id)).data, (await answer(id)).data, (await call(groupUrl, student)).data.results[id],
    (await call(groupUrl + '/result', student)).data.wrongItems[0], (await call('/api/wrong', student)).data.items[0],
  ];
  for (const item of items) { assert.equal(item.explanation, generated); assert.equal(item.aiGenerated, true); }
  assert.equal(requests.length, 1);
});

test('重新解析需要先作答，成功后练习、结果和错题本仍保留原件疑点', async () => {
  const id = 'en-grammar-039';
  const original = read(db, id);
  assert.ok(original.explanation);
  assert.equal(original.ai_generated, 0);
  await configure();
  assert.equal((await explain(id, { force: true })).status, 404);
  await answer(id, { answer: ['A'] });
  const group = (await call('/api/practice/groups', student, { mode: 'wrong', questionId: id })).data;
  assert.ok(!('notes' in group.questions[0]));
  await answer(id, { groupId: group.group.id, answer: ['A'] });
  assert.equal((await call(`/api/questions/${id}/explain`, admin, { force: true })).status, 404);
  assert.equal((await explain(id, { force: 'true' })).status, 400);
  assert.equal(requests.length, 0);

  reply = () => new Response(`invalid_api_key ${fakeKey}`, { status: 401 });
  const failed = await explain(id, { force: true });
  assert.equal(failed.status, 502);
  assert.match(failed.error.message, /Key 无效/);
  assert.deepEqual(read(db, id), original);

  reply = () => completion();
  const updated = { explanation: generated, aiGenerated: true, notes: { manual: original.explanation } };
  assert.deepEqual((await explain(id, { force: true })).data, updated);
  assert.deepEqual(read(db, id), { explanation: generated, ai_generated: 1 });
  assert.deepEqual((await explain(id)).data, updated);
  const { listExplanationAnnotations } = await import('../src/server/db/questions.ts');
  assert.equal(listExplanationAnnotations().find((entry) => entry.id === id).notes.manual, original.explanation);
  const groupUrl = '/api/practice/groups/' + group.group.id;
  for (const item of [
    (await answer(id)).data, (await call(groupUrl, student)).data.results[id],
    (await call(groupUrl + '/result', student)).data.wrongItems[0], (await call('/api/wrong', student)).data.items[0],
  ]) {
    assert.deepEqual(item.notes, updated.notes);
    assert.equal(item.explanation, generated);
  }
  assert.equal(requests.length, 2);
});

for (const exhausted of [false, true]) {
  test('连接探针间隔 20 秒重试，' + (exhausted ? '三次限流提示稍后复测' : '第三次成功') + '，保留已保存配置', async t => {
    await configure();
    reply = () => {
      if (requests.length === 1) return new Response('free_campaign_global_limit', { status: 503 });
      return requests.length === 3 && !exhausted ? completion() : new Response(null, { status: 429 });
    };
    const logged = t.mock.method(console, 'error', () => {});
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const pending = call(adminApi + '/test', admin, { baseUrl: baseUrl + '/probe', model: '未保存', apiKey: 'mock-probe' });
    for (const n of [1, 2]) {
      await setImmediate();
      t.mock.timers.tick(19_999);
      await setImmediate();
      assert.equal(requests.length, n);
      t.mock.timers.tick(1);
    }
    const response = await pending;
    const limits = logged.mock.calls.map(call => JSON.parse(call.arguments[0])).filter(event => event.category === 'MODEL_RATE_LIMIT');
    assert.deepEqual(limits.map(event => event.waitMs), exhausted ? [20_000, 20_000, 0] : [20_000, 20_000]);
    assert.ok(limits.every(event => event.count === 1 && event.requestId === limits[0].requestId && event.release));
    assert.equal(response.status, exhausted ? 429 : 200);
    if (exhausted) assert.match(response.error.message, /3 次.*稍后复测/);
    assert.equal((await status()).todayCalls, 3);
    assert.deepEqual(db.prepare('SELECT base_url AS baseUrl, model, api_key AS apiKey FROM ai_explanation_config').get(), config);
  });
}

test('近期错题优先于收藏和普通题，单次启动越过十题，失败跳过并到点自动重试', async t => {
  const [newest, broken, older, favorite] = ['en-grammar-060', 'en-grammar-059', 'en-grammar-058', 'en-grammar-050'];
  const others = Array.from({ length: 10 }, (_, n) => 'en-grammar-' + String(1 + n).padStart(3, '0'));
  const order = [newest, broken, older, favorite, ...others];
  onlyMissing(...order);
  await configure();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  for (const id of [older, broken, newest]) {
    const key = JSON.parse(db.prepare('SELECT answer FROM questions WHERE id = ?').pluck().get(id))[0];
    assert.equal((await answer(id, { answer: [key === 'A' ? 'B' : 'A'] })).data.correct, false);
    t.mock.timers.tick(1);
  }
  for (const id of [older, favorite]) assert.equal((await call('/api/favorites', student, { questionId: id })).status, 201);
  db.prepare("UPDATE questions SET answer = '[]' WHERE id = ?").run(broken);
  await control('resume');
  await setImmediate();
  const { batch, missing, todayCalls } = await status();
  assert.deepEqual(batch.results.map(row => row.questionId), order);
  const stem = db.prepare('SELECT stem FROM questions WHERE id = ?').pluck();
  assert.deepEqual(requests.map(req => JSON.parse(req.body.messages[1].content).题干),
    order.filter(id => id !== broken).map(id => stem.get(id)));
  assert.equal(batch.state, 'waiting_retry');
  assert.equal(missing, 1);
  assert.equal(batch.succeeded, order.length - 1);
  assert.equal(batch.failed, 1);
  assert.equal(todayCalls, order.length - 1);
  const failure = batch.results.find(row => row.questionId === broken);
  assert.match(failure.error, /缺少标准答案/);
  assert.equal(failure.retryAt, batch.nextRetryAt);
  assert.equal(batch.nextRunAt, failure.retryAt);
  db.prepare(`UPDATE questions SET answer = '["A"]' WHERE id = ?`).run(broken);
  const wait = Date.parse(failure.retryAt) - Date.now();
  assert.ok(wait > 0);
  t.mock.timers.tick(wait - 1);
  await setImmediate();
  assert.equal(requests.length, order.length - 1);
  t.mock.timers.tick(1);
  await setImmediate();
  const done = await status();
  assert.equal(done.missing, 0);
  assert.equal(done.batch.state, 'completed');
  assert.equal(done.batch.succeeded, order.length);
  assert.equal(done.batch.failed, 0);
  assert.equal(done.batch.nextRetryAt, null);
  assert.equal(requests.length, order.length);
  assert.deepEqual(done.batch.results.find(row => row.questionId === broken), { questionId: broken, error: null, retryAt: null });
});

test('同一额度覆盖探针、按需和批量重试，达到上限等待北京时间零点并自动续跑', async t => {
  const first = 'en-grammar-001', second = 'en-grammar-002';
  onlyMissing(first, second);
  await answer(first);
  const day = new Date().toISOString().slice(0, 10);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse(day + 'T15:59:20Z') });
  assert.equal((await call(adminApi, admin, { ...config, dailyLimit: 2 })).data.dailyLimit, 2);
  await call(adminApi + '/test', admin, {});
  reply = () => requests.length === 2 ? new Response('free_campaign_global_limit', { status: 429 }) : completion();
  await control('resume');
  await setImmediate();
  t.mock.timers.tick(20_000);
  await setImmediate();
  const capped = await status();
  assert.equal(capped.todayCalls, 2);
  assert.equal(capped.missing, 2);
  assert.equal(capped.batch.state, 'daily_limit');
  assert.equal(capped.batch.nextRunAt, day + 'T16:00:00.000Z');
  assert.equal(capped.batch.failed, 0);
  assert.equal((await explain(first)).error.code, 'AI_DAILY_LIMIT');
  assert.equal((await call(adminApi + '/test', admin, {})).error.code, 'AI_DAILY_LIMIT');
  t.mock.timers.tick(19_999);
  await setImmediate();
  assert.equal(requests.length, 2);
  t.mock.timers.tick(1);
  await setImmediate();
  const done = await status();
  assert.equal(done.todayCalls, 2);
  assert.equal(done.missing, 0);
  assert.equal(done.batch.state, 'completed');
  assert.equal(requests.length, 4);
});

test('调高每日上限能立即续跑，保留原 Key，旧表单保存也保留上限', async () => {
  onlyMissing('en-grammar-001', 'en-grammar-002');
  await call(adminApi, admin, { ...config, dailyLimit: 1 });
  await control('resume');
  await setImmediate();
  assert.equal((await status()).batch.state, 'daily_limit');
  assert.equal(requests.length, 1);
  await call(adminApi, admin, { baseUrl, model: config.model, dailyLimit: 2 });
  await setImmediate();
  await configure();
  const done = await status();
  assert.equal(done.batch.state, 'completed');
  assert.equal(done.batch.succeeded, 2);
  assert.equal(done.dailyLimit, 2);
  assert.deepEqual(requests.map(req => req.authorized), [true, true]);
});

test('迁移找回被旧版 AI 覆盖的原件说明，也保留已有的人工说明', () => {
  const old = new Database(':memory:');
  try {
    const migrate = name => old.exec(readFileSync('migrations/' + name, 'utf8'));
    migrate('001_init.sql');
    migrate('005_ai_explanations.sql');
    const insert = old.prepare(`INSERT INTO questions
      (id, subject_id, type, stem, answer, explanation, ai_generated, created_at)
      VALUES (?, 'english4', 'single', '测试', '["B"]', ?, ?, ?)`);
    insert.run('en-grammar-039', generated, 1, new Date().toISOString());
    insert.run('manual', '人工说明', 0, new Date().toISOString());
    migrate('009_explanation_batch.sql');
    const row = old.prepare('SELECT explanation, manual_note FROM questions WHERE id = ?');
    assert.match(row.get('en-grammar-039').manual_note, /would bought.*待复核/);
    assert.equal(row.get('en-grammar-039').explanation, generated);
    assert.equal(row.get('manual').manual_note, '人工说明');
  } finally { old.close(); }
});

test('独立服务进程重启后续接中断的题，跳过已成功和仍在冷却的题，暂停也跨重启保留', t => {
  const fixture = createQaDatabase();
  t.after(fixture.remove);
  const file = new Database(fixture.dbPath);
  try {
    file.exec(`UPDATE questions SET explanation = '已有解析' WHERE explanation IS NULL;
      UPDATE questions SET explanation = NULL WHERE id IN ('en-grammar-001','en-grammar-002','en-grammar-003')`);
    file.prepare('UPDATE ai_explanation_config SET base_url = ?, model = ?, api_key = ?').run(baseUrl, config.model, fakeKey);
  } finally { file.close(); }
  function boot(stage) {
    const report = fixture.dbPath + '.result.json';
    const script = `
      import { writeFileSync } from 'node:fs';
      import { setImmediate } from 'node:timers/promises';
      import { wakeExplanationBatch } from './src/server/lib/explanation-batch.ts';
      import { getAiStatus, setBatchAction } from './src/server/db/explanation-batch.ts';
      let calls = 0;
      globalThis.fetch = async () => {
        calls++;
        if (process.env.QA_STAGE === 'start') {
          if (calls === 1) return new Response('invalid_api_key', { status: 401 });
          if (calls === 3) return new Promise(() => {});
        }
        return Response.json({ choices: [{ message: { content: '模拟解析' } }] });
      };
      if (process.env.QA_STAGE === 'start') setBatchAction('resume');
      if (process.env.QA_STAGE === 'pause') setBatchAction('pause');
      wakeExplanationBatch();
      await setImmediate();
      writeFileSync(process.env.QA_RESULT, JSON.stringify({ batch: getAiStatus().batch, calls }));
    `;
    execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...process.env, DB_PATH: fixture.dbPath, QA_STAGE: stage, QA_RESULT: report }, stdio: ['ignore', 'ignore', 'inherit'],
    });
    return JSON.parse(readFileSync(report, 'utf8'));
  }
  const interrupted = boot('start');
  assert.equal(interrupted.calls, 3);
  assert.equal(interrupted.batch.state, 'running');
  assert.deepEqual(interrupted.batch.results.map(row => row.questionId), ['en-grammar-001', 'en-grammar-002']);
  const recovered = boot('restart');
  assert.equal(recovered.calls, 1);
  assert.equal(recovered.batch.state, 'waiting_retry');
  assert.equal(recovered.batch.succeeded, 2);
  assert.equal(recovered.batch.failed, 1);
  assert.deepEqual(recovered.batch.results[0], interrupted.batch.results[0]);
  assert.match(recovered.batch.results[0].error, /Key 无效/);
  assert.equal(recovered.batch.nextRunAt, interrupted.batch.nextRetryAt);
  assert.equal(boot('pause').batch.state, 'paused');
  const paused = boot('restart');
  assert.equal(paused.calls, 0);
  assert.equal(paused.batch.state, 'paused');
});

test('渲染生成中的等待提示、生成后的独立复核意见和管理页逐题结果', async t => {
  const vite = await createTestVite(t);
  const { ExplanationPanel, ExplanationContext } = await vite.ssrLoadModule('/src/islands/practice/ExplanationPanel.tsx');
  const { id, issue } = reviewFixture;
  function panel(state, displayedId = id, notes) {
    const value = { enabled: true, byQuestion: { [id]: state } };
    return renderToStaticMarkup(createElement(ExplanationContext.Provider, { value },
      createElement(ExplanationPanel, { questionId: displayedId, explanation: null, aiGenerated: false, notes })));
  }
  assert.match(panel({ busy: true }), /半分钟，可以先做下一题/);
  assert.doesNotMatch(panel({ busy: true }, 'another-question'), /半分钟/);
  const done = panel({ result: { explanation: generated, aiGenerated: true, notes: { review: issue } } });
  for (const content of [generated, 'AI 生成解析，仅供参考', '待复核', issue]) assert.ok(done.includes(content));
  assert.doesNotMatch(done, /半分钟/);
  const originalNote = read(db, 'en-grammar-039').explanation;
  assert.ok(panel({ result: { explanation: generated, aiGenerated: true } }, id, { manual: originalNote }).includes(originalNote));

  const { default: Settings } = await vite.ssrLoadModule('/src/islands/AiExplanationSettings.tsx');
  onlyMissing('en-grammar-001', 'en-grammar-002');
  db.prepare("UPDATE questions SET answer = '[]' WHERE id = 'en-grammar-001'").run();
  await configure();
  await control('resume');
  await setImmediate();
  const waiting = renderToStaticMarkup(createElement(Settings, { initial: await status() }));
  for (const content of ['等待失败题重试', '已补 1 道，剩余 1 道，其中失败 1 道', '失败题下次重试',
    'en-grammar-001 · 失败 · 缺少标准答案', 'en-grammar-002 · 成功', '暂停任务']) assert.ok(waiting.includes(content), content);
  await control('pause');
  const paused = renderToStaticMarkup(createElement(Settings, { initial: await status() }));
  assert.match(paused, /已暂停/);
  assert.match(paused, /继续任务/);
});

test('同题普通生成与重新解析各调一次模型，各自合并并发请求', async () => {
  const id = 'en-grammar-001';
  await configure();
  await answer(id);
  const first = Promise.withResolvers();
  const refresh = Promise.withResolvers();
  reply = () => (requests.length === 1 ? first : refresh).promise.then(completion);
  const initial = explain(id);
  await setImmediate();
  const repeats = Promise.all([explain(id, { force: true }), explain(id, { force: true })]);
  await setImmediate();
  assert.equal(requests.length, 2);

  first.resolve('首次生成的解析');
  const original = { explanation: '首次生成的解析', aiGenerated: true };
  assert.deepEqual((await initial).data, original);
  assert.deepEqual((await explain(id)).data, original);
  refresh.resolve(generated);
  for (const response of await repeats) assert.deepEqual(response.data, { explanation: generated, aiGenerated: true });
  assert.deepEqual(read(db, id), { explanation: generated, ai_generated: 1 });
  assert.equal(requests.length, 2);
});

for (const { force, exhausted } of [
  { force: false, exhausted: false }, { force: false, exhausted: true },
  { force: true, exhausted: false }, { force: true, exhausted: true },
]) {
  const action = force ? '重新解析' : '普通生成';
  test(action + (exhausted ? '连续限流最多三次，失败保留原值' : '两种限流均等待完整 20 秒，第三次成功入库'), async (t) => {
    const { id, issue } = addReviewFixture(t);
    await configure();
    await answer(id, { answer: ['T'] });
    if (force) db.prepare('UPDATE questions SET explanation = ?, ai_generated = 1 WHERE id = ?').run('旧解析', id);
    const original = read(db, id);
    const revised = '模拟解析，题干表述待复核。';
    reply = () => {
      if (requests.length === 1) return new Response('free_campaign_global_limit', { status: 503 });
      if (exhausted || requests.length === 2) return Response.json({ error: { message: '请求限流' } }, { status: 429 });
      return completion(revised);
    };
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const response = explain(id, { force });
    for (const n of [1, 2]) {
      await setImmediate();
      t.mock.timers.tick(19_999);
      await setImmediate();
      assert.equal(requests.length, n);
      t.mock.timers.tick(1);
    }
    assert.equal((await response).status, exhausted ? 429 : 200);
    assert.equal((await call(adminApi, admin)).data.todayCalls, 3);
    assert.equal(requests.length, 3);
    assert.deepEqual(read(db, id), exhausted ? original : { explanation: revised, ai_generated: 1 });
    assert.equal(JSON.parse(requests[0].body.messages[1].content).已知复核意见, issue);
  });
}

test('无效 Key、未知模型、额度耗尽及无效响应直接报错，失败可再次生成', async () => {
  const id = 'en-grammar-001';
  await configure();
  await answer(id);
  for (const [status, text, reason] of [
    [401, `invalid_api_key ${fakeKey}`, /Key 无效/], [404, 'model_not_found', /模型不存在/],
    [429, 'insufficient_quota', /额度/], [200, '<html>', /无效/],
  ]) {
    reply = () => new Response(text, { status });
    const before = requests.length;
    const response = await explain(id);
    assert.equal(response.status, 502);
    assert.match(response.error.message, reason);
    assert.equal(requests.length, before + 1);
  }
  reply = () => completion(fakeKey);
  assert.equal((await explain(id)).status, 502);
  assert.deepEqual(read(db, id), { explanation: null, ai_generated: 0 });
  reply = () => completion();
  assert.equal((await explain(id)).data.explanation, generated);
});

test('重复启动共用一个串行任务，按需生成与批量合并，暂停只收尾当前题，继续后保留结果', async t => {
  await configure();
  const { id, issue } = addReviewFixture(t);
  const second = 'en-grammar-001';
  onlyMissing(id, second);
  await answer(id, { answer: ['T'] });
  const gate = Promise.withResolvers();
  reply = async () => { await gate.promise; return completion(); };
  await Promise.all([control('resume'), control('resume')]);
  const learner = explain(id);
  await setImmediate();
  assert.equal(requests.length, 1);
  assert.equal((await control('pause')).state, 'paused');
  db.prepare('UPDATE questions SET explanation = ? WHERE id = ?').run('管理员已复核', id);
  gate.resolve();
  assert.deepEqual((await learner).data, { explanation: '管理员已复核', aiGenerated: false, notes: { review: issue } });
  await setImmediate();
  assert.equal((await status()).batch.succeeded, 1);
  assert.equal(requests.length, 1);
  reply = () => completion();
  await control('resume');
  await setImmediate();
  const done = await status();
  assert.equal(done.missing, 0);
  assert.equal(done.batch.state, 'completed');
  assert.deepEqual(done.batch.results, [id, second].map(questionId => ({ questionId, error: null, retryAt: null })));
  await control('resume');
  assert.equal((await status()).batch.succeeded, 2);
  assert.equal(requests.length, 2);
});

test('生成中标准答案变化时不把旧回复写回，按新答案重新生成才清除待复核', async () => {
  const id = 'ac-judge-001';
  await configure();
  await answer(id, { answer: ['T'] });
  const old = read(db, id);
  const gate = Promise.withResolvers();
  reply = async () => { await gate.promise; return completion(); };
  const pending = explain(id, { force: true });
  await setImmediate();
  db.prepare('UPDATE questions SET answer = ?, ai_review_required = 1 WHERE id = ?').run('["T"]', id);
  gate.resolve();
  assert.equal((await pending).status, 409);
  assert.deepEqual(read(db, id), old);
  assert.equal((await explain(id)).data.notes.answerChanged, true);
  reply = () => completion();
  const updated = await explain(id, { force: true });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.notes?.answerChanged, undefined);
  assert.equal(db.prepare('SELECT ai_review_required FROM questions WHERE id = ?').pluck().get(id), 0);
});
