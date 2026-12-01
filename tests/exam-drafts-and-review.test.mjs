import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import Database from 'better-sqlite3';
import { restorePending, scheduleDraftSave, unconfirmed } from '../src/lib/useExamDraft.ts';
import { createQaApi } from './qa-fixture.mjs';

const base = 'http://qa.test';
const groups = '/api/practice/groups';
let fixture;
let db;
before(async () => {
  fixture = await createQaApi();
  ({ db } = await import('../src/server/db/index.ts'));
});
after(() => fixture?.close());

async function login(account = fixture.createUser()) {
  const response = await fixture.request(base + '/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(account),
  });
  assert.equal(response.status, 200);
  const cookie = response.headers.get('set-cookie').split(';')[0];
  return async (path, body, expectedError) => {
    const res = await fixture.request(base + path, {
      headers: { cookie, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
    });
    const payload = await res.json();
    if (expectedError) {
      assert.equal(payload.error?.code, expectedError, path);
      return payload.error.details;
    }
    assert.ok(res.ok, path + ' ' + JSON.stringify(payload.error));
    return payload.data;
  };
}

function correct(id) {
  return JSON.parse(db.prepare('SELECT answer FROM questions WHERE id = ?').pluck().get(id));
}

function wrong(id) {
  const answer = correct(id);
  if (answer[0] === 'T' || answer[0] === 'F') return [answer[0] === 'T' ? 'F' : 'T'];
  return [answer.includes('A') && answer.length === 1 ? 'B' : 'A'];
}

const ids = payload => payload.questions.map(q => q.id);
const expire = id => db.prepare('UPDATE exams SET expires_at = ? WHERE id = ?').run(new Date().toISOString(), id);
const change = (version, value) => ({ version, value });

test('升级既有库保留原题组的题序、游标、续练顺序和已存模考选项', t => {
  const old = new Database(':memory:');
  t.after(() => old.close());
  const migrate = name => old.exec(readFileSync(new URL('../migrations/' + name, import.meta.url), 'utf8'));
  migrate('001_init.sql');
  migrate('004_exam_first_answer.sql');
  const at = new Date().toISOString();
  old.prepare('INSERT INTO users (id,email,password_hash,created_at,updated_at) VALUES (?,?,?,?,?)')
    .run('u', 'qa@example.test', 'fixture', at, at);
  old.prepare(`INSERT INTO practice_groups
    (rowid,id,user_id,subject_id,type,mode,question_ids,total,cursor,answered,correct,created_at,updated_at)
    VALUES (42,'g','u','english4','grammar','special',?,2,1,1,1,?,?)`).run('["q1","q2"]', at, at);
  old.prepare(`INSERT INTO exams
    (id,user_id,subject_id,paper,question_ids,answers,total,pass_line,duration_sec,started_at,expires_at,created_at)
    VALUES ('e','u','english4','{}','["q1"]','{"q1":["A"]}',100,60,3600,?,?,?)`).run(at, at, at);
  const before = old.prepare('SELECT rowid,* FROM practice_groups').all();
  migrate('007_exam_answer_versions.sql');
  migrate('008_all_subjects_practice.sql');
  assert.deepEqual(old.prepare('SELECT rowid,* FROM practice_groups').all(), before);
  assert.deepEqual(old.prepare('SELECT answers,answer_versions FROM exams').get(),
    { answers: '{"q1":["A"]}', answer_versions: '{}' });
  assert.deepEqual(old.pragma('foreign_key_check'), []);
});

test('刷新只补传本卷比服务端新的本机选项；旧格式草稿、清空和晚到的回执均可恢复', () => {
  const confirmed = {
    savedAnswers: { a: ['B'], b: ['A'], c: ['B'], d: ['A'] },
    answerVersions: { a: 3, b: 2, c: 1 }, // d 是迁移前已存的服务端选项
  };
  const detail = { ...confirmed, questions: ['a', 'b', 'c', 'd', 'e', 'f'].map(id => ({ id })) };
  const local = {
    a: change(2, ['A']), b: change(2, ['B']), c: change(2, []),
    d: ['B'], e: ['A'], f: { version: '1', value: ['A'] }, other: ['A'],
  };
  const pending = restorePending(detail, local);
  assert.deepEqual(pending, { c: change(2, []), e: change(1, ['A']) });
  const newer = { ...pending, c: change(3, ['C']) };
  assert.deepEqual(unconfirmed(newer, { ...confirmed, answerVersions: { c: 2, e: 1 } }), { c: newer.c });
});

test('两次独立登录：5 题逐题确认，关页到期续考，重复交卷只记一场', async () => {
  const account = fixture.createUser();
  const mobile = await login(account);
  const { exam, questions } = await mobile('/api/exams', { subjectId: 'english4' });
  const path = '/api/exams/' + exam.id;
  const five = questions.slice(0, 5).map(q => q.id);
  const saved = Object.fromEntries(five.map((id, i) => [id, i < 3 ? wrong(id) : correct(id)]));
  const changes = Object.fromEntries(five.map(id => [id, change(2, saved[id])]));
  await mobile(path + '/answers', { changes: { [five[0]]: change(1, correct(five[0])) } });
  const ack = await mobile(path + '/answers', { changes });
  assert.deepEqual(ack.savedAnswers, saved);
  // 比确认版本旧，以及版本相同但选项不同的重传，都应返回原确认值。
  const replay = await mobile(path + '/answers', { changes: {
    [five[0]]: change(1, correct(five[0])), [five[1]]: change(2, correct(five[1])),
  } });
  assert.deepEqual(replay, ack);
  const desktop = await login(account);
  assert.deepEqual((await desktop(path)).savedAnswers, saved);
  expire(exam.id);
  assert.equal((await desktop('/api/exams/active')).exam.autoSubmitted, true);
  const result = await desktop(path + '/result');
  assert.equal(result.correct, 2);
  assert.equal(result.wrongCount, 3);
  assert.equal(result.unanswered, 35);
  const late = { changes: { [five[0]]: change(4, correct(five[0])) } };
  const [a, b] = await Promise.all([mobile(path + '/submit', late), desktop(path + '/submit', {})]);
  assert.deepEqual(a, b);
  assert.equal(a.score, result.score);
  assert.equal(db.prepare('SELECT count(*) FROM attempts WHERE exam_id = ?').pluck().get(exam.id), 40);
  await mobile(path + '/answers', late, 'CONFLICT');
  assert.equal((await desktop('/api/stats')).totals.attempted, 5);

  await desktop('/api/attempts', { questionId: 'en-grammar-001', answer: wrong('en-grammar-001') });
  await desktop('/api/wrong/master', { questionId: five[0] });
  const scope = { kind: 'exam', id: exam.id };
  assert.deepEqual(ids(await desktop(groups, { mode: 'wrong', scope })), five.slice(0, 3));
  assert.deepEqual(ids(await desktop(groups, { mode: 'wrong', scope, questionId: five[1] })), [five[1]]);
  for (const questionId of [five[3], questions[5].id, 'en-grammar-001']) {
    await desktop(groups, { mode: 'wrong', scope, questionId }, 'INVALID_INPUT');
  }
  const outsider = await login();
  await outsider(groups, { mode: 'wrong', scope }, 'NOT_FOUND');
  assert.deepEqual(await desktop(path + '/result'), result);
});

test('客户端合并连续选择、断网只保留本机状态，重连补传且忽略延迟的旧回执', async t => {
  const api = await login();
  const { exam, questions: [a, b] } = await api('/api/exams', { subjectId: 'english4' });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.window = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
  globalThis.document = new EventTarget();
  let cancel = () => {};
  t.after(() => { cancel(); delete globalThis.window; delete globalThis.document; });
  const sent = [];
  const confirmed = [];
  const closed = [];
  const releaseOld = Promise.withResolvers();
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const body = JSON.parse(init.body);
    sent.push(body.changes);
    const n = sent.length;
    if (n === 1) throw new TypeError('offline');
    const snapshot = await api(url, body);
    if (n === 2) await releaseOld.promise;
    return Response.json({ data: snapshot, error: null });
  });
  function schedule(pending) {
    return scheduleDraftSave({ id: exam.id, pending }, ack => confirmed.push(ack), id => closed.push(id));
  }
  cancel = schedule({ [a.id]: change(1, ['A']) });
  t.mock.timers.tick(200);
  cancel();
  const batch = { [a.id]: change(2, ['B']), [b.id]: change(1, ['A']) };
  cancel = schedule(batch);
  t.mock.timers.tick(349);
  assert.equal(sent.length, 0);
  t.mock.timers.tick(1);
  await setImmediate();
  assert.deepEqual(sent, [batch]);
  assert.deepEqual(confirmed, []);
  assert.deepEqual((await api('/api/exams/' + exam.id)).savedAnswers, {});

  window.dispatchEvent(new Event('online'));
  await setImmediate();
  assert.deepEqual(sent, [batch, batch]);
  cancel();
  const final = { ...batch, [a.id]: change(3, ['C']) };
  cancel = schedule(final);
  window.dispatchEvent(new Event('pagehide'));
  await setImmediate();
  releaseOld.resolve();
  await setImmediate();
  assert.deepEqual(sent, [batch, batch, final]);
  assert.deepEqual(confirmed.map(s => s.savedAnswers), [{ [a.id]: ['C'], [b.id]: ['A'] }]);
  assert.deepEqual(closed, []);
});

test('截止前手动交卷合并最后一批修改，清空多选有版本，旧交卷快照不能覆盖已存题', async () => {
  const api = await login();
  const paper = await api('/api/exams', { subjectId: 'autocontrol' });
  const path = '/api/exams/' + paper.exam.id;
  const [a, b, c, d] = paper.questions.filter(q => q.type === 'multiple').map(q => q.id);
  const outsider = await login();
  const first = { changes: { [a]: change(1, ['A', 'C']), [b]: change(2, correct(b)) } };
  await outsider(path + '/answers', first, 'NOT_FOUND');
  await api(path + '/answers', { changes: { ...first.changes, 'en-grammar-001': change(1, ['B']) } }, 'INVALID_INPUT');
  assert.deepEqual((await api(path)).savedAnswers, {});
  await api(path + '/answers', first);
  await api(path + '/answers', { changes: { [a]: change(2, []) } });
  const result = await api(path + '/submit', {
    changes: { [a]: change(1, ['A']), [c]: change(1, correct(c)) },
    answers: { [b]: wrong(b), [d]: correct(d)[0] },
  });
  assert.equal(result.autoSubmitted, false);
  assert.equal(result.unanswered, 47);
  assert.deepEqual((await api(path)).savedAnswers, { [a]: [], [b]: correct(b), [c]: correct(c), [d]: [correct(d)[0]] });
  assert.deepEqual(await api(path + '/submit', { changes: { [a]: change(3, ['B']) } }), result);
  const legacy = await api('/api/exams', { subjectId: 'english4' });
  const legacyId = legacy.questions[0].id;
  const legacyResult = await api('/api/exams/' + legacy.exam.id + '/submit', { answers: { [legacyId]: correct(legacyId) } });
  assert.equal(legacyResult.usedSec, null, '旧交卷快照无法还原首答时刻');
});

test('迟到的保存和交卷均不能改答案，所有超时入口都读取同一份已确认草稿', async t => {
  for (const entry of ['submit', 'detail', 'result', 'create']) {
    await t.test(entry, async () => {
      const api = await login();
      const { exam, questions: [a, b] } = await api('/api/exams', { subjectId: 'english4' });
      const path = '/api/exams/' + exam.id;
      // 模拟升级前已存在的无版本服务端草稿。
      db.prepare('UPDATE exams SET answers = ? WHERE id = ?').run(JSON.stringify({ [a.id]: correct(a.id) }), exam.id);
      expire(exam.id);
      const changes = { [a.id]: change(99, wrong(a.id)), [b.id]: change(1, correct(b.id)) };
      await api(path + '/answers', { changes }, 'EXAM_EXPIRED');
      if (entry === 'submit') {
        const error = await api(path + '/submit', { changes, answers: { [b.id]: correct(b.id) } }, 'EXAM_EXPIRED');
        assert.equal(error.resultUrl, '/result?exam=' + exam.id);
      }
      if (entry === 'detail') assert.ok((await api(path)).exam.submittedAt);
      if (entry === 'create') await api('/api/exams', { subjectId: 'autocontrol' });
      const result = await api(path + '/result');
      assert.equal(result.autoSubmitted, true);
      assert.deepEqual(result.correctItems.map(q => q.questionId), [a.id]);
      assert.equal(result.unanswered, 39);
      assert.equal(result.wrongCount, 0);
    });
  }
});

test('错题本与收藏使用列表的筛选、排序和上限，全部科目可混合建组与续练', async () => {
  const api = await login();
  const source = ['en-grammar-001', 'en-grammar-002', 'en-translation-001', 'ac-single-001'];
  for (const id of source) {
    await api('/api/attempts', { questionId: id, answer: wrong(id) });
    await api('/api/favorites', { questionId: id });
  }
  await api('/api/wrong/master', { questionId: source[1] });
  for (const status of ['pending', 'mastered']) {
    const filter = { subjectId: 'english4', type: 'grammar', status };
    const list = await api('/api/wrong?' + new URLSearchParams(filter));
    const group = await api(groups, { mode: 'wrong', ...filter });
    assert.deepEqual(ids(group), list.items.map(q => q.questionId));
    assert.deepEqual(ids(group), [source[status === 'pending' ? 0 : 1]]);
  }
  for (const [mode, listPath] of [['wrong', 'wrong'], ['favorite', 'favorites']]) {
    const list = await api('/api/' + listPath);
    const mixed = await api(groups, { mode });
    assert.deepEqual(ids(mixed), list.items.map(q => q.questionId));
    assert.ok(ids(mixed).includes(source[0]) && ids(mixed).includes(source[3]));
    assert.equal(mixed.group.subjectId, null);
    assert.equal((await api('/api/practice/resume')).group.id, mixed.group.id);
    assert.equal((await api(groups + '/' + mixed.group.id + '/result')).subjectName, '全部科目');
    assert.deepEqual(ids(await api(groups, { mode, limit: 1 })), ids(mixed).slice(0, 1));
    for (const id of [source[0], source[3]]) {
      await api('/api/attempts', { groupId: mixed.group.id, questionId: id, answer: wrong(id) });
    }
    const retry = await api(groups, { mode: 'wrong', scope: { kind: 'group', id: mixed.group.id } });
    assert.equal(retry.group.subjectId, null);
    assert.deepEqual(ids(retry), ids(mixed).filter(id => id === source[0] || id === source[3]));
  }
  const favorite = await api(groups, { mode: 'favorite', subjectId: 'english4', type: 'grammar' });
  assert.deepEqual(new Set(ids(favorite)), new Set(source.slice(0, 2)));
  const outsider = await login();
  await outsider(groups, { mode: 'wrong', questionId: source[0] }, 'INVALID_INPUT');
  await outsider(groups, { mode: 'favorite' }, 'INVALID_INPUT');
});

test('练习结果仅重练本组非空错答，保留原序、超过 20 题也完整，可单题重答', async () => {
  const api = await login();
  const original = await api(groups, { subjectId: 'english4', mode: 'special', type: 'grammar', limit: 25 });
  const all = ids(original);
  const scope = { kind: 'group', id: original.group.id };
  const submit = (id, answer) => api('/api/attempts', { groupId: scope.id, questionId: id, answer });
  for (const id of all.slice(0, 22).reverse()) await submit(id, wrong(id));
  await submit(all[22], correct(all[22]));
  await submit(all[23], []);
  // 历史版本同组同题可能留有多条流水，重练需与结果页一起取最终作答。
  db.prepare(`INSERT INTO attempts (id, user_id, question_id, group_id, user_answer, is_correct, mode, created_at)
    SELECT 'earlier-wrong', user_id, question_id, group_id, ?, 0, mode, '2000-01-01T00:00:00.000Z'
    FROM attempts WHERE group_id = ? AND question_id = ?`).run(JSON.stringify(wrong(all[22])), scope.id, all[22]);
  await api('/api/attempts', { groupId: scope.id, questionId: 'en-grammar-075', answer: ['B'] }, 'INVALID_INPUT');
  await api('/api/attempts', { questionId: 'en-grammar-075', answer: wrong('en-grammar-075') });
  await api(groups + '/' + scope.id + '/finish', {});
  await api('/api/wrong/master', { questionId: all[0] });
  const path = groups + '/' + scope.id + '/result';
  const result = await api(path);
  assert.equal(result.skippedCount, 2);
  const retry = await api(groups, { mode: 'wrong', scope });
  assert.deepEqual(ids(retry), all.slice(0, 22));
  assert.deepEqual(ids(retry), result.wrongItems.map(q => q.questionId));
  assert.deepEqual(ids(await api(groups, { mode: 'wrong', scope, questionId: all[0] })), [all[0]]);
  for (const questionId of [...all.slice(22), 'en-grammar-075']) {
    await api(groups, { mode: 'wrong', scope, questionId }, 'INVALID_INPUT');
  }
  const outsider = await login();
  await outsider(groups, { mode: 'wrong', scope }, 'NOT_FOUND');
  assert.deepEqual(await api(path), result);
});
