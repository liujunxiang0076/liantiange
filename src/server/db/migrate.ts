/**
 * 迁移执行器：按文件名顺序执行 migrations/*.sql，并记录 schema_migrations。
 * 幂等：已执行的文件跳过；SQL 本身也全是 CREATE ... IF NOT EXISTS。
 */
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

export function migrationsDir(): string {
  return path.resolve(process.cwd(), 'migrations');
}

export function runMigrations(db: Database.Database): MigrationResult {
  const dir = migrationsDir();
  if (!fs.existsSync(dir)) {
    throw new Error(`[migrate] 找不到迁移目录：${dir}`);
  }
  db.exec(
    'CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)',
  );
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  const doneRows = db.prepare('SELECT name FROM schema_migrations').all() as Array<{ name: string }>;
  const done = new Set(doneRows.map((r) => r.name));
  const applied: string[] = [];
  const skipped: string[] = [];
  const insert = db.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)');

  for (const file of files) {
    if (done.has(file)) {
      skipped.push(file);
      continue;
    }
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    db.exec('BEGIN');
    try {
      db.exec(sql);
      insert.run(file, new Date().toISOString());
      db.exec('COMMIT');
      applied.push(file);
    } catch (error) {
      db.exec('ROLLBACK');
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`[migrate] ${file} 执行失败：${message}`);
    }
  }

  return { applied, skipped };
}
