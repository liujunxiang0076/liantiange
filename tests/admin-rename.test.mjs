import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import Database from 'better-sqlite3';
import { runMigrations } from '../src/server/db/migrate.ts';
import { createQaApi, createQaDatabase } from './qa-fixture.mjs';
import { createPageRenderer } from './qa-rendered-pages.mjs';

const migration = '006_rename_admin.sql';
const renameSql = readFileSync(new URL(`../migrations/${migration}`, import.meta.url), 'utf8');

test('旧邮箱改名为 Admin 后，原会话和新登录都能打开 /admin/banks', async (t) => {
  const fixture = await createQaApi();
  t.after(() => fixture.close());
  const base = 'http://qa.test';
  const render = await createPageRenderer(t, base);
  const { db } = await import('../src/server/db/index.ts');

  async function login(email) {
    const response = await fixture.request(new URL('/api/auth/login', base), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: fixture.admin.password }),
    });
    assert.equal(response.status, 200);
    const { data } = await response.json();
    return { user: data.user, cookie: response.headers.get('set-cookie').split(';')[0] };
  }

  async function checkBanksPage(cookie) {
    const response = await render('admin/banks', '/admin/banks', cookie);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /<h1\b[^>]*>题库管理<\/h1>/);
  }

  const legacy = await login('admin@liantiange.local');
  await checkBanksPage(legacy.cookie);

  // 夹具先建库再创建旧账号。移除该条迁移记录，模拟已有账号和会话的升级。
  db.prepare('DELETE FROM schema_migrations WHERE name = ?').run(migration);
  assert.deepEqual(runMigrations(db).applied, [migration]);
  db.exec(renameSql);
  assert.equal(db.prepare('SELECT changes()').pluck().get(), 0);
  await checkBanksPage(legacy.cookie);

  const renamed = await login('Admin');
  assert.equal(renamed.user.email, 'admin');
  assert.equal(renamed.user.id, legacy.user.id);
  await checkBanksPage(renamed.cookie);
});

test('admin 已存在时迁移保留两个账号的原始记录', (t) => {
  const fixture = createQaDatabase();
  t.after(fixture.remove);
  fixture.createUser('admin');
  const db = new Database(fixture.dbPath);
  try {
    const users = db.prepare('SELECT * FROM users ORDER BY email');
    const before = users.all();
    assert.deepEqual(before.map((user) => user.email), ['admin', 'admin@liantiange.local']);
    db.exec(renameSql);
    assert.deepEqual(users.all(), before);
  } finally {
    db.close();
  }
});
