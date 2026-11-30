/**
 * QA 用隔离测试库重建脚本：把「真实库」快照成一份独立库（`data/qa.db`），
 * 让会改状态的回归用例（判分/错题本/考试/改密码/限流）不污染用户正在用的库。
 *
 * 为什么用 VACUUM INTO 而不是 cp：
 *   SQLite 处于 WAL 模式时，磁盘上的 .db 主文件可能不含最新事务（数据在 -wal 里），
 *   直接 cp 会拷到不一致快照；VACUUM INTO 由 SQLite 自己产出一致性副本。
 *
 * 用法：
 *   node tests/qa-reset-db.mjs                 # data/liantiange.db → data/qa.db
 *   SRC=data/x.db DEST=data/y.db node tests/qa-reset-db.mjs
 *   DB_PATH=data/qa.db PORT=4399 pnpm dev      # 用隔离库起独立服务
 *   LT_BASE=http://127.0.0.1:4399 LT_DB=data/qa.db LT_ALLOW_MUTATION=1 pnpm test:qa:api
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');

const source = process.env.SRC ?? 'data/liantiange.db';
const target = process.env.DEST ?? 'data/qa.db';

if (!fs.existsSync(source)) {
  console.error(`[qa-reset-db] 源库不存在：${source}`);
  process.exit(1);
}
if (path.resolve(source) === path.resolve(target)) {
  console.error('[qa-reset-db] 源库与目标库不能相同（会覆盖真实库）');
  process.exit(1);
}

for (const suffix of ['', '-wal', '-shm']) {
  const file = target + suffix;
  if (!fs.existsSync(file)) continue;
  try {
    fs.unlinkSync(file);
  } catch (error) {
    console.error(
      `[qa-reset-db] 无法删除 ${file}（多半是 qa 服务还在跑，占着文件句柄）。\n` +
        `  先停掉那个 dev server，再重跑本脚本。原始错误：${error.message}`,
    );
    process.exit(1);
  }
}

const reader = new Database(source, { readonly: true });
reader.exec(`VACUUM INTO '${target}'`);
reader.close();

const copy = new Database(target);
const count = (table) => copy.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get().c;
console.log(
  `[qa-reset-db] ${source} → ${target} | questions=${count('questions')} attempts=${count(
    'attempts',
  )} wrong_book=${count('wrong_book')} exams=${count('exams')}`,
);
copy.close();
