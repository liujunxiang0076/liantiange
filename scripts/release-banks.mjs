#!/usr/bin/env node
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import Database from 'better-sqlite3';
import { readBankSummary } from '../src/server/lib/bank-content.ts';
import { releaseFile } from '../src/server/lib/release.ts';
import { checkReleaseCounts, readBankSources, sourceSummary } from './lib/bank-source.mjs';
import { importBanks } from './lib/import-bank.mjs';

function main() {
  const args = process.argv.slice(2);
  const apply = args[0] === '--apply';
  if (args.length > 1 || (args.length === 1 && !apply)) throw new Error('用法：pnpm release:banks [--apply]');
  if (!path.isAbsolute(process.env.DB_PATH ?? '')) throw new Error('请显式设置挂载卷上现有数据库的绝对路径 DB_PATH');
  const file = realpathSync(process.env.DB_PATH);
  if (process.env.RAILWAY_VOLUME_MOUNT_PATH) {
    const relative = path.relative(realpathSync(process.env.RAILWAY_VOLUME_MOUNT_PATH), file);
    if (relative.startsWith('../') || path.isAbsolute(relative)) throw new Error('DB_PATH 不在 Railway 挂载卷上');
  }
  const { format, bank: expected } = JSON.parse(readFileSync(releaseFile, 'utf8'));
  if (format !== 1) throw new Error('发布清单格式不符');
  checkReleaseCounts(expected);
  const banks = readBankSources();
  if (!isDeepStrictEqual(expected, sourceSummary(banks))) throw new Error('BANK_MISMATCH 镜像 JSON 与构建清单不符');
  const db = new Database(file, { readonly: !apply, fileMustExist: true });
  try {
    db.pragma('foreign_keys = ON');
    const reconcile = db.transaction(() => {
      const actual = readBankSummary(db);
      if (isDeepStrictEqual(actual, expected)) {
        return { imported: false, actual };
      }
      console.error('BANK_MISMATCH', JSON.stringify({ expected, actual }));
      if (!apply) throw new Error('实库与清单不符，请核对卷和备份后受控导入');
      return { imported: true, ...importBanks(db, banks, expected) };
    });
    const outcome = apply ? reconcile.immediate() : reconcile();
    console.log(outcome.imported ? '[release-banks] 导入复算通过' : '[release-banks] 已一致，跳过导入', JSON.stringify(outcome));
  } finally {
    db.close();
  }
}
try { main(); } catch (error) {
  console.error('[release-banks]', error.message);
  process.exitCode = 1;
}
