/**
 * 数据库连接单例（ARCHITECTURE 1.3 / 3）。
 *
 * - 进程内唯一连接；挂在 globalThis 上避免 vite HMR 重复建连
 * - 连接参数（WAL / busy_timeout / foreign_keys）只在本地连接层设置，不写进迁移 SQL
 * - 首次访问时自动执行 migrations/*.sql（幂等）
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
  try {
    conn.pragma('journal_mode = WAL');
    conn.pragma('busy_timeout = 5000');
    conn.pragma('foreign_keys = ON');
    runMigrations(conn);
    return conn;
  } catch (error) {
    conn.close();
    throw error;
  }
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

/** 在实际访问时打开单例，冷启动坏库也能进入探针并返回 503；后续请求可重试。 */
export const db: Db = new Proxy({} as Db, {
  get(_target, key) {
    const connection = getDb();
    const member = Reflect.get(connection, key);
    return typeof member === 'function' ? member.bind(connection) : member;
  },
});

/**
 * 事务助手：多表写必须包在这里。
 * better-sqlite3 的 transaction 同步执行，嵌套调用会自动降级为 SAVEPOINT。
 */
export function tx<T>(fn: () => T): T {
  return db.transaction(fn)();
}

/** 路由定义可复用事务函数，锁和连接均在请求实际写入时获取。 */
export function immediateTransaction<A extends unknown[], T>(fn: (...args: A) => T) {
  return (...args: A): T => db.transaction(fn).immediate(...args);
}

/** 健康检查用：确认连接可读 */
export function pingDatabase(): boolean {
  db.prepare('SELECT id FROM questions LIMIT 1').get();
  return true;
}
