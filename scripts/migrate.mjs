#!/usr/bin/env node
/**
 * 建库 / 迁移 CLI（与服务器启动时的自动迁移共用同一套 SQL，均幂等）。
 * 用法：pnpm migrate
 */
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { getDbFilePath } from '../src/server/env.ts';
import { runMigrations } from '../src/server/db/migrate.ts';

const file = getDbFilePath();
fs.mkdirSync(path.dirname(file), { recursive: true });

const db = new Database(file);
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');
db.pragma('foreign_keys = ON');

const result = runMigrations(db);
const tables = db
  .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
  .all()
  .map((row) => row.name);

db.close();

console.log(`[migrate] 数据库：${file}`);
if (result.applied.length > 0) {
  console.log(`[migrate] 已执行：${result.applied.join(', ')}`);
} else {
  console.log('[migrate] 无需执行（已是最新）');
}
if (result.skipped.length > 0) {
  console.log(`[migrate] 已跳过：${result.skipped.join(', ')}`);
}
console.log(`[migrate] 表（${tables.length}）：${tables.join(', ')}`);
