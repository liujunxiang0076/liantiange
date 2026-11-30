#!/usr/bin/env node
/**
 * 忘密码时本地重置哈希（PRD X6：不实现在线找回）。
 * 用法：node scripts/reset-password.mjs --email you@example.com --password 新密码
 */
import { PASSWORD_MIN_LENGTH } from '../src/shared/constants.ts';
import * as usersDb from '../src/server/db/users.ts';
import * as sessionsDb from '../src/server/db/sessions.ts';
import { hashPassword } from '../src/server/lib/password.ts';

function argValue(name) {
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && typeof process.argv[index + 1] === 'string') return process.argv[index + 1];
  return undefined;
}

async function main() {
  const email = (argValue('email') ?? process.env.LT_EMAIL ?? '').trim().toLowerCase();
  const password = argValue('password') ?? process.env.LT_PASSWORD ?? '';

  if (!email) {
    console.error('[reset-password] 必须提供 --email');
    process.exit(1);
  }
  if (password.length < PASSWORD_MIN_LENGTH) {
    console.error(`[reset-password] 密码至少 ${PASSWORD_MIN_LENGTH} 位`);
    process.exit(1);
  }

  const user = usersDb.findByEmail(email);
  if (!user) {
    console.error(`[reset-password] 账号不存在：${email}`);
    process.exit(1);
  }

  usersDb.updatePassword(user.id, await hashPassword(password));
  // 重置密码后踢掉所有已登录设备
  const revoked = sessionsDb.deleteOtherSessions(user.id, '');
  console.log(`[reset-password] 已重置：${user.email}；已失效会话 ${revoked} 个`);
}

main().catch((error) => {
  console.error('[reset-password] 异常：', error);
  process.exit(1);
});
