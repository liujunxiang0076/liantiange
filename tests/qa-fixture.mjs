import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';

// 每个测试进程独占一份新库。导入器只读已签入的题库 JSON。
export function createQaDatabase() {
  const root = path.resolve('.tmp');
  mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(path.join(root, 'qa-'));
  const dbPath = path.join(directory, 'qa.db');
  const sessionSecret = randomBytes(32).toString('hex');
  const env = { ...process.env, DB_PATH: dbPath, SESSION_SECRET: sessionSecret };
  const stdio = ['ignore', 'ignore', 'inherit'];
  const remove = () => rmSync(directory, { recursive: true, force: true });

  function createUser(email = `qa-${randomUUID()}@example.test`) {
    const password = randomBytes(18).toString('hex');
    execFileSync(process.execPath, ['scripts/create-user.mjs', '--force'], {
      env: { ...env, LT_EMAIL: email, LT_PASSWORD: password },
      stdio,
    });
    return { email, password };
  }

  try {
    execFileSync(process.execPath, ['scripts/import-banks.mjs'], { env, stdio });
    // 题库对账接口通过这个账号名识别管理员。
    const admin = createUser('admin@liantiange.local');
    return { dbPath, sessionSecret, admin, createUser, remove };
  } catch (error) {
    remove();
    throw error;
  }
}

// 与 Astro 的 /api 入口使用同一 Request → Response 处理链，无需占用开发端口。
export async function createQaApi() {
  const fixture = createQaDatabase();
  process.env.DB_PATH = fixture.dbPath;
  process.env.SESSION_SECRET = fixture.sessionSecret;
  try {
    const { getApp } = await import('../src/server/app.ts');
    const { db } = await import('../src/server/db/index.ts');
    return {
      ...fixture,
      request: (url, options) => getApp().fetch(new Request(url, options)),
      close() {
        db.close();
        fixture.remove();
      },
    };
  } catch (error) {
    fixture.remove();
    throw error;
  }
}

// 显式指定 LT_BASE 时也可对已启动的 QA 服务做 HTTP 冒烟。
export async function qaApiTarget() {
  if (process.env.LT_BASE) {
    return {
      base: process.env.LT_BASE,
      request: fetch,
      email: process.env.LT_EMAIL ?? 'admin@liantiange.local',
      password: process.env.LT_PASSWORD ?? 'liantiange2026',
      dbPath: process.env.LT_DB,
      mutate: process.env.LT_ALLOW_MUTATION === '1',
    };
  }
  const fixture = await createQaApi();
  return {
    ...fixture, ...fixture.admin,
    base: 'http://qa.test', mutate: true,
  };
}
