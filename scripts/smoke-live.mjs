#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { releaseFile } from '../src/server/lib/release.ts';

const base = URL.parse(process.argv[2]);
if (
  process.argv.length !== 3 || !base ||
  !['https:', 'http:'].includes(base.protocol) || base.username || base.password
) {
  console.error('用法：pnpm smoke:live <部署地址>（HTTP 或 HTTPS 站点根地址）');
  process.exit(2);
}

async function request(path, options = {}) {
  const response = await fetch(new URL(path, base), {
    ...options,
    redirect: 'manual',
    signal: AbortSignal.timeout(15_000),
  });
  return { status: response.status, headers: response.headers, body: await response.text() };
}

async function check(label, run) {
  try {
    const reason = await run();
    console.log(`[通过] ${label} — ${reason}`);
  } catch (error) {
    process.exitCode = 1;
    console.error(`[失败] ${label} — ${error.cause?.code ?? error.message}`);
  }
}

function expect200({ status }) {
  if (status !== 200) throw new Error(`预期 HTTP 200，收到 HTTP ${status}`);
}

function apiData(response) {
  expect200(response);
  let payload;
  try {
    payload = JSON.parse(response.body);
  } catch {
    throw new Error('HTTP 200，响应无法解析为 JSON');
  }
  if (payload?.error !== null || !payload.data) throw new Error('HTTP 200，接口未返回成功数据');
  return payload.data;
}

await check('健康检查 GET /api/health', async () => {
  const response = await request('/api/health');
  const data = apiData(response);
  if (data.ok !== true || !data.requestId || data.requestId !== response.headers.get('x-request-id')) throw new Error('HTTP 200，数据库健康检查未通过');
  return 'HTTP 200，数据库可读';
});

let cookie;
await check('登录 POST /api/auth/login', async () => {
  const email = process.env.LIANTIANGE_SMOKE_USER?.trim();
  const password = process.env.LIANTIANGE_SMOKE_PASSWORD;
  if (!email || !password) {
    throw new Error('请设置 LIANTIANGE_SMOKE_USER 和 LIANTIANGE_SMOKE_PASSWORD');
  }
  const response = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (apiData(response).user?.email !== email.toLowerCase()) {
    throw new Error('登录响应中的账号不符');
  }
  cookie = response.headers
    .getSetCookie()
    .map((header) => header.split(';', 1)[0])
    .find((pair) => /^lt_session=\S+$/.test(pair));
  if (!cookie) throw new Error('登录响应缺少有效的 lt_session Cookie');
  return 'HTTP 200，已取得会话 Cookie';
});

function getWithSession(path) {
  if (!cookie) throw new Error('登录未取得会话，无法检查此页');
  return request(path, { headers: { cookie } });
}

for (const [label, path] of [['首页', '/'], ['错题本', '/wrong']]) {
  await check(`${label} GET ${path}`, async () => {
    const response = await getWithSession(path);
    expect200(response);
    const isHtml = response.headers.get('content-type')?.startsWith('text/html');
    if (!isHtml || !response.body.includes('data-shell="app"')) {
      throw new Error('HTTP 200，响应缺少已登录页面的 HTML 布局');
    }
    return '已登录页面直接返回 HTTP 200';
  });
}

await check('普通账号 GET /admin/banks', async () => {
  const { status, headers, body } = await getWithSession('/admin/banks');
  if (![301, 302, 303, 307, 308].includes(status)) {
    throw new Error(`收到 HTTP ${status}，普通账号应重定向到首页，请核对账号权限`);
  }
  const location = headers.get('location');
  const target = location && URL.parse(location, new URL('/admin/banks', base));
  if (target?.href !== `${base.origin}/`) {
    throw new Error(`HTTP ${status} 的 Location 未指向同源首页 /`);
  }
  if (/<(?:title|h1)\b[^>]*>\s*题库管理/i.test(body)) {
    throw new Error('重定向响应中含有题库管理页正文');
  }
  return `HTTP ${status}，重定向到同源首页 /`;
});

await check('题库内容 GET /api/banks/version', async () => {
  const { bank } = JSON.parse(readFileSync(releaseFile, 'utf8'));
  const actual = apiData(await getWithSession('/api/banks/version'));
  if (actual.total !== bank.total || actual.digest !== bank.digest) {
    throw new Error(`BANK_MISMATCH 期望 ${bank.total}/${bank.digest}，实为 ${actual.total}/${actual.digest}`);
  }
  return `${actual.total} 题，SHA-256 ${actual.digest}`;
});
