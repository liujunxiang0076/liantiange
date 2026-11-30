#!/usr/bin/env node
/**
 * 创建（或重置）唯一账号。
 *
 * 用法：
 *   node scripts/create-user.mjs --email you@example.com --password 你的密码
 *   node scripts/create-user.mjs                # 用默认账号
 *   LT_EMAIL=... LT_PASSWORD=... node scripts/create-user.mjs
 *
 * 站点是单用户：已存在其它邮箱时默认拒绝新增（--force 可强制）。
 * 密码只以 PBKDF2-SHA256 哈希形式落库，脚本不写入任何明文文件。
 */
import { PASSWORD_MIN_LENGTH } from '../src/shared/constants.ts';
import * as usersDb from '../src/server/db/users.ts';
import { hashPassword } from '../src/server/lib/password.ts';

const DEFAULT_EMAIL = 'admin@liantiange.local';
const DEFAULT_PASSWORD = 'liantiange2026';

function argValue(name) {
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && typeof process.argv[index + 1] === 'string') return process.argv[index + 1];
  return undefined;
}

async function main() {
  const email = (argValue('email') ?? process.env.LT_EMAIL ?? DEFAULT_EMAIL).trim().toLowerCase();
  const password = argValue('password') ?? process.env.LT_PASSWORD ?? DEFAULT_PASSWORD;
  const force = process.argv.includes('--force');

  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    console.error(`[create-user] 邮箱格式不正确：${email}`);
    process.exit(1);
  }
  if (password.length < PASSWORD_MIN_LENGTH) {
    console.error(`[create-user] 密码至少 ${PASSWORD_MIN_LENGTH} 位`);
    process.exit(1);
  }

  const existing = usersDb.findByEmail(email);
  const otherUsers = usersDb.countUsers() - (existing ? 1 : 0);
  if (!existing && otherUsers > 0 && !force) {
    console.error(
      '[create-user] 站点为单用户，已存在其它账号。如需强制新增请加 --force，或直接用已有邮箱执行（会重置密码）。',
    );
    const rows = usersDb.listAll();
    for (const row of rows) console.error(`  已有账号：${row.email}`);
    process.exit(1);
  }

  const passwordHash = await hashPassword(password);
  const { created, user } = usersDb.upsertUserPassword({ email, passwordHash });

  console.log(`[create-user] ${created ? '已创建' : '已更新（密码已重置）'}：${user.email}`);
  console.log(`[create-user] user id：${user.id}`);
  console.log(
    '[create-user] 密码以 PBKDF2-SHA256（100000 迭代，16 字节盐）哈希存储；如使用默认密码，请尽快在 /me 修改。',
  );
}

main().catch((error) => {
  console.error('[create-user] 异常：', error);
  process.exit(1);
});
