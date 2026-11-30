/**
 * 数据库连接单例（ARCHITECTURE 1.3 / 3）。
 *
 * - 进程内唯一连接；挂在 globalThis 上避免 vite HMR 重复建连
 * - 连接参数（WAL / busy_timeout / foreign_keys）只在本地连接层设置，不写进迁移 SQL
 * - 首次 import 时自动执行 migrations/*.sql（幂等）
 */
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { getDbFilePath } from '../env.ts';
import { runMigrations } from './migrate.ts';

export type Db = Database.Database;

interface DbHolder {
  db: Db;
  file: string;
}

const HOLDER_KEY = '__lt_db_holder__';

type GlobalWithDb = typeof globalThis & { [HOLDER_KEY]?: DbHolder };

function openDatabase(file: string): Db {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const conn = new Database(file);
  conn.pragma('journal_mode = WAL');
  conn.pragma('busy_timeout = 5000');
  conn.pragma('foreign_keys = ON');
  runMigrations(conn);
  return conn;
}

export function getDb(): Db {
  const g = globalThis as GlobalWithDb;
  const file = getDbFilePath();
  const holder = g[HOLDER_KEY];
  if (holder && holder.file === file) return holder.db;
  if (holder) {
    try {
      holder.db.close();
    } catch {
      // 关闭失败不阻塞：进程即将换库
    }
  }
  const db = openDatabase(file);
  g[HOLDER_KEY] = { db, file };
  return db;
}

/** 全局连接（import 即建连 + 迁移） */
export const db: Db = getDb();

/**
 * 事务助手：多表写必须包在这里。
 * better-sqlite3 的 transaction 同步执行，嵌套调用会自动降级为 SAVEPOINT。
 */
export function tx<T>(fn: () => T): T {
  return db.transaction(fn)();
}

/** 健康检查用：确认连接可读 */
export function pingDatabase(): boolean {
  const row = db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;
  return row?.ok === 1;
}
