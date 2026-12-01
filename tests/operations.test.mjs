import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import { createQaApi } from './qa-fixture.mjs';
import { readBankSummary } from '../src/server/lib/bank-content.ts';
import { login } from '../scripts/lib/site-session.mjs';
import { dayMs, encryptDownload } from '../scripts/lib/backup-archive.mjs';
import { snapshotFacts } from '../src/server/lib/snapshot.ts';

const root = process.cwd();
const base = 'https://localhost';
let qa, work, account, db, env, release, admin, student, request;
const countLogs = () => db.prepare('SELECT count(*) FROM import_logs').pluck().get();

function runNode(args, cwd, environment, status = 0) {
  const log = path.join(work, `run-${randomUUID()}.log`);
  const fd = openSync(log, 'wx', 0o600);
  try {
    const result = spawnSync(process.execPath, args, { cwd, env: environment, stdio: ['ignore', fd, fd], timeout: 120_000 });
    const output = readFileSync(log, 'utf8');
    assert.ifError(result.error);
    assert.equal(result.status, status, output);
    return output;
  } finally {
    closeSync(fd);
    unlinkSync(log);
  }
}

function cli(name, args = [], { localSite = false, status = 0, variables } = {}) {
  const preload = localSite ? ['--import', path.join(root, 'tests/qa-built-site.mjs')] : [];
  return runNode([...preload, path.join(root, 'scripts', name + '.mjs'), ...args], work, { ...env, ...variables }, status);
}

async function api(route, cookie, body) {
  const response = await request(route, {
    method: body ? 'POST' : 'GET', headers: { cookie, 'content-type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }),
  });
  assert.ok(response.ok, `${route} HTTP ${response.status}`);
  return (await response.json()).data;
}

test.before(async () => {
  qa = await createQaApi();
  work = path.dirname(qa.dbPath);
  account = qa.createUser();
  db = new Database(qa.dbPath, { fileMustExist: true });
  db.pragma('foreign_keys = ON');
  symlinkSync(path.join(root, 'data'), path.join(work, 'data'));
  symlinkSync(path.join(root, 'migrations'), path.join(work, 'migrations'));
  env = { ...process.env, DB_PATH: qa.dbPath, SESSION_SECRET: qa.sessionSecret,
    ASTRO_TELEMETRY_DISABLED: '1', APP_RELEASE: 'qa-' + randomUUID(), LT_BACKUP_URL: base,
    LT_BACKUP_USER: qa.admin.email, LT_BACKUP_PASSWORD: qa.admin.password,
    LIANTIANGE_SMOKE_USER: account.email, LIANTIANGE_SMOKE_PASSWORD: account.password };
  const tls = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', 'tls.key', '-out', 'tls.crt'],
    { cwd: work, stdio: 'ignore' });
  assert.ifError(tls.error);
  assert.equal(tls.status, 0);
  env.NODE_EXTRA_CA_CERTS = path.join(work, 'tls.crt');
  delete env.NODE_USE_ENV_PROXY;
  const keyFile = path.join(work, 'key');
  writeFileSync(keyFile, randomBytes(32).toString('hex'), { mode: 0o600 });
  env.LT_BACKUP_KEY_FILE = keyFile;
  delete env.LT_BACKUP_KEY;
  // 构建输出也在夹具里，干净工作树可直接 pnpm test。
  const output = path.join(work, 'dist');
  runNode(['node_modules/astro/astro.js', 'build', '--outDir', output], root, env);
  runNode(['scripts/verify-banks.mjs', path.join(output, 'bank-release.json')], root, env);
  release = JSON.parse(readFileSync(path.join(output, 'bank-release.json')));
  request = (route, options) => qa.request(new URL(route, base), options);
  admin = (await login(request, qa.admin.email, qa.admin.password)).cookie;
  student = (await login(request, account.email, account.password)).cookie;
});
test.after(() => { db?.close(); qa?.close(); });

test('健康响应只含状态和请求 ID，业务表读取失败时返回 503 并记录错误类别', async t => {
  const logs = t.mock.method(console, 'error', () => {});
  const id = randomUUID();
  async function probe(status) {
    const response = await request('/api/health', { headers: { 'x-request-id': id } });
    assert.equal(response.status, status);
    assert.equal(response.headers.get('x-request-id'), id);
    assert.deepEqual(await response.json(), { data: { ok: status === 200, requestId: id }, error: null });
  }
  await probe(200);
  db.exec('ALTER TABLE questions RENAME TO temporarily_unreadable');
  try { await probe(503); } finally { db.exec('ALTER TABLE temporarily_unreadable RENAME TO questions'); }
  const log = JSON.parse(logs.mock.calls.at(-1).arguments[0]);
  assert.equal(log.category, 'DATABASE_UNAVAILABLE');
  assert.equal(log.requestId, id);
  assert.ok(log.release && log.durationMs >= 0);
  await probe(200);
});

test('冷启动打不开损坏的隔离库也能返回 503', () => {
  const file = path.join(work, 'broken.db');
  writeFileSync(file, 'QA 损坏的文件');
  const output = runNode(['--input-type=module', '-e',
    "import {createApp} from './src/server/app.ts'; const r=await createApp().request('/api/health'); console.log(r.status);"],
  root, { ...env, DB_PATH: file });
  assert.match(output, /^503$/m);
});

test('559 题旧库、同题号只改答案、同版本重发和失败回滚', async () => {
  const audit = () => cli('release-banks');
  const apply = () => cli('release-banks', ['--apply']);
  const before = countLogs();
  assert.match(audit(), /跳过导入/);
  db.exec("DELETE FROM questions WHERE type = 'category' AND id <> 'en-category-001'");
  assert.equal(readBankSummary(db).total, 559);
  assert.match(cli('release-banks', [], { status: 1 }), /BANK_MISMATCH/);
  assert.match(cli('smoke-live', [base], { localSite: true, status: 1 }), /BANK_MISMATCH/);
  apply();
  assert.deepEqual(readBankSummary(db), release.bank);
  assert.equal(countLogs(), before + 2);

  const id = 'ac-judge-001';
  db.prepare("UPDATE questions SET answer = ? WHERE id = ?").run('["T"]', id);
  const old = db.prepare('SELECT explanation FROM questions WHERE id = ?').pluck().get(id);
  assert.ok(old);
  assert.equal(readBankSummary(db).total, 563);
  assert.match(cli('smoke-live', [base], { localSite: true, status: 1 }), /BANK_MISMATCH/);
  assert.equal(countLogs(), before + 2);

  db.exec("CREATE TRIGGER qa_failure BEFORE UPDATE ON questions WHEN NEW.subject_id = 'english4' BEGIN SELECT RAISE(ABORT, 'qa rollback'); END");
  try {
    assert.match(cli('release-banks', ['--apply'], { status: 1 }), /qa rollback/);
    assert.equal(db.prepare('SELECT answer FROM questions WHERE id = ?').pluck().get(id), '["T"]');
    assert.equal(countLogs(), before + 2);
  } finally { db.exec('DROP TRIGGER qa_failure'); }
  assert.match(apply(), /ac-judge-001/);
  assert.deepEqual(readBankSummary(db), release.bank);
  assert.deepEqual(db.prepare('SELECT explanation, ai_review_required FROM questions WHERE id = ?').get(id),
    { explanation: old, ai_review_required: 1 });
  const { getWithAnswer, listExplanationAnnotations } = await import('../src/server/db/questions.ts');
  assert.equal(getWithAnswer(id).notes.answerChanged, true);
  assert.equal(listExplanationAnnotations().find(item => item.id === id).notes.answerChanged, true);
  assert.match(apply(), /跳过导入/);
  assert.equal(countLogs(), before + 4);
  assert.match(cli('smoke-live', [base], { localSite: true }), /563 题/);

  for (const [table, column, value, key] of [
    ['questions', 'stem', '变更题干', id], ['questions', 'options', '[{"key":"A","text":"变更选项"}]', 'ac-single-001'],
    ['passages', 'content', '变更篇章', 'en-cloze-01'],
  ]) {
    db.exec('BEGIN');
    try {
      db.prepare(`UPDATE ${table} SET ${column} = ? WHERE id = ?`).run(value, key);
      assert.notEqual(readBankSummary(db).digest, release.bank.digest);
    } finally { db.exec('ROLLBACK'); }
  }
});

test('下架前审计 JSON 及外键引用，保留历史答题和续练', async () => {
  const id = 'qa-retired';
  db.prepare(`INSERT INTO questions (id, subject_id, type, stem, answer, sort_order, created_at)
    VALUES (?, 'autocontrol','judge','历史题','["F"]',0,?)`).run(id, new Date().toISOString());
  const { group } = await api('/api/practice/groups', student, { subjectId: 'autocontrol', mode: 'sequential', type: 'judge', limit: 2 });
  await api('/api/attempts', student, { groupId: group.id, questionId: id, answer: ['T'] });
  await api('/api/favorites', student, { questionId: id });
  const out = cli('release-banks', ['--apply']);
  assert.match(out, /"id":"qa-retired","attempts":1,"favorites":1,"wrongBook":1,"openGroups":1/);
  assert.deepEqual(readBankSummary(db), release.bank);
  assert.equal(db.prepare('SELECT count(*) FROM questions WHERE id = ? AND retired_at IS NOT NULL').pluck().get(id), 1);
  const detail = await api(`/api/practice/groups/${group.id}`, student);
  assert.equal(detail.questions[0].id, id);
  assert.equal((await api(`/api/practice/groups/${group.id}/result`, student)).wrongItems[0].questionId, id);
  const fresh = await api('/api/practice/groups', student, { subjectId: 'autocontrol', mode: 'sequential', type: 'judge', limit: 2 });
  assert.ok(!fresh.questions.some(q => q.id === id));
  await api(`/api/practice/groups/${group.id}/finish`, student, {});
});

test('WAL 在线导出、加密拉取、超期提醒、七天清理和隔离恢复到普通账号页面', async t => {
  assert.equal((await request('/api/admin/backup')).status, 401);
  assert.equal((await request('/api/admin/backup', { headers: { cookie: student } })).status, 404);
  assert.equal((await qa.request('http://localhost/api/admin/backup', { headers: { cookie: admin } })).status, 400);
  assert.deepEqual(await api('/api/banks/version', student), { total: 563, digest: release.bank.digest });

  const unusedAccount = qa.createUser();
  db.pragma('wal_checkpoint(TRUNCATE)');
  const before = db.prepare('SELECT count(*) FROM attempts').pluck().get();
  const group = await api('/api/practice/groups', student, { subjectId: 'autocontrol', mode: 'sequential', type: 'judge', limit: 3 });
  const id = group.questions[0].id;
  const answer = JSON.parse(db.prepare('SELECT answer FROM questions WHERE id = ?').pluck().get(id));
  await api('/api/attempts', student, { groupId: group.group.id, questionId: id, answer: [answer[0] === 'T' ? 'F' : 'T'] });
  await api('/api/favorites', student, { questionId: id });
  const exam = await api('/api/exams', student, { subjectId: 'autocontrol' });
  const examId = exam.exam.id, examQuestion = exam.questions[0].id;
  await api(`/api/exams/${examId}/answers`, student, { changes: { [examQuestion]: { value: ['T'], version: 1 } } });
  db.prepare('UPDATE questions SET explanation = ?, ai_generated = 1 WHERE id = ?').run('演练中写入的解析', id);
  const expected = snapshotFacts(db);
  assert.equal(expected.latestAttempt.questionId, id);
  db.exec('SAVEPOINT skipped_answer');
  try {
    db.prepare(`INSERT INTO attempts (id, user_id, question_id, exam_id, user_answer, is_correct, mode, created_at)
      SELECT ?, user_id, ?, id, '[]', 0, 'exam', ? FROM exams WHERE id = ?`).run(randomUUID(), examQuestion,
      new Date(Date.now() + 1000).toISOString(), examId);
    const skipped = snapshotFacts(db);
    assert.equal(skipped.counts.attempts, expected.counts.attempts + 1);
    assert.equal(skipped.counts.answeredAttempts, expected.counts.answeredAttempts);
    assert.deepEqual(skipped.latestAttempt, expected.latestAttempt);
  } finally { db.exec('ROLLBACK TO skipped_answer; RELEASE skipped_answer'); }
  assert.ok(expected.counts.wrongBook && expected.counts.favorites);
  const bareFile = path.join(work, 'bare-main.db');
  copyFileSync(qa.dbPath, bareFile);
  const bare = new Database(bareFile, { readonly: true });
  try { assert.equal(bare.prepare('SELECT count(*) FROM attempts').pluck().get(), before); } finally { bare.close(); }

  const store = path.join(work, 'archives');
  mkdirSync(store);
  const nameAt = days => `lt-${Date.now() - days * dayMs}-${randomBytes(8).toString('hex')}.ltb`;
  const expired = nameAt(8), retained = nameAt(6);
  writeFileSync(path.join(store, expired), 'QA');
  writeFileSync(path.join(store, retained), 'QA');
  const pull = ['--local-dir', store];
  assert.match(cli('pull-backup', [...pull, '--check-age'], { status: 1 }), /BACKUP_OVERDUE/);
  cli('pull-backup', pull, { localSite: true, status: 1, variables: { NODE_EXTRA_CA_CERTS: '' } });
  assert.deepEqual(readdirSync(store).sort(), [expired, retained].sort());
  cli('pull-backup', pull, { localSite: true });
  cli('pull-backup', [...pull, '--check-age']);
  assert.ok(!existsSync(path.join(store, expired)));
  assert.ok(existsSync(path.join(store, retained)));
  const [name] = readdirSync(store).sort().reverse();
  const bytes = readFileSync(path.join(store, name));
  assert.equal(bytes.subarray(0, 4).toString(), 'LTB1');
  assert.ok(!bytes.includes(Buffer.from('SQLite format 3')) && !bytes.includes(Buffer.from(expected.latestAttempt.id)));
  assert.equal(statSync(path.join(store, name)).mode & 0o777, 0o600);

  // 最新文件损坏时，选择下一个通过认证和核对的快照。
  bytes[bytes.length - 1] ^= 1;
  const damaged = path.join(store, nameAt(0));
  writeFileSync(damaged, bytes);
  const target = path.join(work, 'restored');
  const result = cli('restore-backup', [store, target]);
  assert.match(result, /副本解密或认证失败/);
  const report = JSON.parse(readFileSync(path.join(target, 'drill-report.json')));
  assert.deepEqual(report.counts, expected.counts);
  assert.deepEqual(report.latestAttempt, expected.latestAttempt);
  assert.equal(report.bankVersion, release.bank.digest);
  assert.equal(report.archive, name);
  assert.equal(report.practice.resumed, group.group.id);
  assert.equal(report.practice.answered, 1);
  assert.equal(report.practice.createdForDrill, false);
  assert.equal(report.counts.exams, 1);
  const recovered = new Database(path.join(target, 'snapshot.db'), { readonly: true, fileMustExist: true });
  try {
    assert.deepEqual(JSON.parse(recovered.prepare('SELECT answers FROM exams WHERE id = ?').pluck().get(examId))[examQuestion], ['T']);
    assert.equal(recovered.prepare('SELECT explanation FROM questions WHERE id = ?').pluck().get(id), '演练中写入的解析');
  } finally { recovered.close(); }
  assert.ok(report.elapsedMs > 0);
  assert.equal(createHash('sha256').update(readFileSync(path.join(target, 'snapshot.db'))).digest('hex'), report.sha256);
  t.diagnostic(`隔离恢复 ${report.elapsedMs} ms，${JSON.stringify(report.counts)}`);

  assert.match(cli('restore-backup', [store, target], { status: 1 }), /EEXIST/);
  const wrongKey = { LT_BACKUP_KEY: randomBytes(32).toString('hex') };
  const rejected = path.join(work, 'wrong-key');
  cli('restore-backup', [path.join(store, name), rejected], { variables: wrongKey, status: 1 });
  assert.deepEqual(readdirSync(rejected), []);
  const emptyHistory = path.join(work, 'empty-history');
  cli('restore-backup', [path.join(store, name), emptyHistory], { variables: {
    LIANTIANGE_SMOKE_USER: unusedAccount.email, LIANTIANGE_SMOKE_PASSWORD: unusedAccount.password,
  } });
  const emptyReport = JSON.parse(readFileSync(path.join(emptyHistory, 'drill-report.json')));
  assert.equal(emptyReport.practice.createdForDrill, true);
  assert.deepEqual(emptyReport.counts, expected.counts);
  const manifest = path.join(work, 'dist/bank-release.json');
  writeFileSync(manifest, JSON.stringify({ ...release, appVersion: 'other-qa-build' }));
  try {
    assert.match(cli('restore-backup', [path.join(store, name), path.join(work, 'version-mismatch')], { status: 1 }), /需要应用/);
  } finally { writeFileSync(manifest, JSON.stringify(release)); }

  const exported = await request('/api/admin/backup', { headers: { cookie: admin } });
  assert.equal(exported.headers.get('cache-control'), 'no-store');
  const meta = JSON.parse(Buffer.from(exported.headers.get('x-backup-metadata'), 'base64url'));
  assert.deepEqual(meta.counts, expected.counts);
  // 即使密文和哈希均有效，业务数或 SQLite 外键不符也不能发布恢复库。
  const plain = path.join(work, 'reference-check.db');
  copyFileSync(path.join(target, 'snapshot.db'), plain);
  const key = Buffer.from(readFileSync(env.LT_BACKUP_KEY_FILE, 'utf8'), 'hex');
  for (const reason of ['业务计数', 'foreign_key_check']) {
    const recorded = { ...meta, appVersion: release.appVersion };
    if (reason === '业务计数') recorded.counts = { ...expected.counts, favorites: expected.counts.favorites + 1 };
    else {
      const invalid = new Database(plain);
      invalid.pragma('foreign_keys = OFF');
      invalid.prepare('INSERT INTO favorites (user_id, question_id, created_at) VALUES (?, ?, ?)').run('unknown', id, meta.createdAt);
      invalid.close();
    }
    const raw = readFileSync(plain);
    recorded.bytes = raw.length;
    recorded.sha256 = createHash('sha256').update(raw).digest('hex');
    const archive = path.join(work, reason + '.ltb');
    const dir = path.join(work, reason);
    await encryptDownload(new Response(raw, { headers: {
      'content-type': 'application/vnd.sqlite3', 'x-backup-metadata': Buffer.from(JSON.stringify(recorded)).toString('base64url'),
    } }), archive, key);
    assert.match(cli('restore-backup', [archive, dir], { status: 1 }), new RegExp(reason));
    assert.deepEqual(readdirSync(dir), []);
  }
  meta.sha256 = '0'.repeat(64);
  const suspect = new Response(exported.body, { headers: {
    'content-type': 'application/vnd.sqlite3', 'x-backup-metadata': Buffer.from(JSON.stringify(meta)).toString('base64url'),
  } });
  await assert.rejects(encryptDownload(suspect, path.join(work, 'invalid.part'), randomBytes(32)), /SHA-256/);
});
