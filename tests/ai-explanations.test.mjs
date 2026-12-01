import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import Database from 'better-sqlite3';
import seeds from '../data/explanations.json' with { type: 'json' };
import review from '../data/explanations-review.json' with { type: 'json' };

const adminApi = '/api/admin/ai-explanations';
const baseUrl = 'http://127.0.0.1:3100/v1';
const fakeKey = randomUUID();
const config = { baseUrl, model: 'mock-model', apiKey: fakeKey };
const generated = '文中直接给出了这个时间，其他选项与原文不符。';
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
  assert.deepEqual(read(db, review[0].id), { explanation: null, ai_generated: 0 });
  assert.equal(read(db, 'en-grammar-039').ai_generated, 0);

  const otherPath = path.join(directory, 'upgrade.db');
  runScript('import-banks', otherPath);
  const other = new Database(otherPath);
  try {
    const [manual, empty] = Object.keys(seeds);
    other.prepare('UPDATE questions SET explanation = ?, ai_generated = 0 WHERE id = ?').run('人工注解', manual);
    other.prepare('UPDATE questions SET explanation = NULL, ai_generated = 0 WHERE id = ?').run(empty);
    other.prepare('UPDATE questions SET explanation = ?, ai_generated = 1 WHERE id = ?').run(generated, 'en-grammar-001');
    runScript('migrate', otherPath);
    runScript('import-banks', otherPath);
    assert.deepEqual(read(other, manual), { explanation: '人工注解', ai_generated: 0 });
    assert.deepEqual(read(other, empty), { explanation: seeds[empty], ai_generated: 1 });
    assert.deepEqual(read(other, 'en-grammar-001'), { explanation: generated, ai_generated: 1 });
  } finally { other.close(); }
});

test('只有管理员可读写和测试配置，留空保留 Key，测试表单可用，清除后已缓存解析仍可读', async () => {
  for (const [url, body] of [[adminApi], [adminApi, config], [adminApi + '/test', {}], [adminApi + '/batch', {}]]) {
    assert.equal((await call(url, null, body)).status, 401);
    assert.equal((await call(url, student, body)).status, 404);
  }
  assert.deepEqual((await call(adminApi, admin)).data, {
    baseUrl: 'https://api.qnaigc.com/v1', model: 'qiniu/conatus-free', keyConfigured: false, todayCalls: 0, missing: 324,
  });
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

test('重新解析只对已作答的用户开放，失败保留人工解析，重试成功覆盖并标记 AI', async () => {
  const id = 'en-grammar-039';
  const original = read(db, id);
  assert.ok(original.explanation);
  assert.equal(original.ai_generated, 0);
  await configure();
  assert.equal((await explain(id, { force: true })).status, 404);
  await answer(id);
  assert.equal((await call(`/api/questions/${id}/explain`, admin, { force: true })).status, 404);
  assert.equal((await explain(id, { force: 'true' })).status, 400);
  assert.equal(requests.length, 0);

  reply = () => new Response(`invalid_api_key ${fakeKey}`, { status: 401 });
  const failed = await explain(id, { force: true });
  assert.equal(failed.status, 502);
  assert.match(failed.error.message, /Key 无效/);
  assert.deepEqual(read(db, id), original);

  reply = () => completion();
  const updated = { explanation: generated, aiGenerated: true };
  assert.deepEqual((await explain(id, { force: true })).data, updated);
  assert.deepEqual(read(db, id), { explanation: generated, ai_generated: 1 });
  assert.deepEqual((await explain(id)).data, updated);
  assert.equal(requests.length, 2);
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
    const id = review[0].id;
    await configure();
    await answer(id, { answer: ['T'] });
    if (force) db.prepare('UPDATE questions SET explanation = ?, ai_generated = 1 WHERE id = ?').run('旧解析', id);
    const original = read(db, id);
    const revised = '标准答案标为 F，题干对零阶保持器的描述存在疑点，待复核。';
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
    assert.equal(JSON.parse(requests[0].body.messages[1].content).已知复核意见, review[0].issue);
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

test('后台每次处理一题，与用户共用生成，写入竞争时保留已有解析', async () => {
  await configure();
  const id = review[0].id;
  await answer(id, { answer: ['T'] });
  const gate = Promise.withResolvers();
  reply = async () => { await gate.promise; return completion(); };
  const batch = call(adminApi + '/batch', admin, {});
  const learner = explain(id);
  await setImmediate();
  assert.equal(requests.length, 1);
  db.prepare('UPDATE questions SET explanation = ? WHERE id = ?').run('管理员已复核', id);
  gate.resolve();
  assert.deepEqual((await learner).data, { explanation: '管理员已复核', aiGenerated: false });
  assert.deepEqual((await batch).data, { questionId: id, processed: 1, succeeded: 1, failed: 0, remaining: 323, error: null });
  reply = () => new Response('invalid_api_key', { status: 401 });
  const failed = (await call(adminApi + '/batch?after=' + id, admin, {})).data;
  assert.equal(failed.failed, 1);
  assert.equal(failed.remaining, 323);
  reply = () => completion();
  const next = (await call(adminApi + '/batch?after=' + failed.questionId, admin, {})).data;
  assert.notEqual(next.questionId, failed.questionId);
  assert.equal(next.remaining, 322);
});
