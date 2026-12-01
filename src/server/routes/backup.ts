import { mkdtemp, open, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import Database from 'better-sqlite3';
import { Hono } from 'hono';
import type { AppEnv } from '../context.ts';
import { db } from '../db/index.ts';
import { isAdmin } from '../lib/page-auth.ts';
import { appVersion } from '../lib/release.ts';
import { fileChecksum, snapshotFacts } from '../lib/snapshot.ts';
import { requireSession } from '../middleware/auth.ts';
import { AppError } from '../middleware/error.ts';

export const backupRoutes = new Hono<AppEnv>();
backupRoutes.use('*', requireSession);

backupRoutes.get('/', async c => {
  if (!isAdmin(c.get('userEmail'))) throw new AppError('NOT_FOUND', '页面不存在');
  if (new URL(c.req.url).protocol !== 'https:') throw new AppError('INVALID_INPUT', '备份导出需要 HTTPS');

  const dir = await mkdtemp(path.join(os.tmpdir(), 'lt-snapshot-'));
  const file = path.join(dir, 'snapshot.db');
  try {
    const createdAt = new Date().toISOString();
    await db.backup(file);
    const copy = new Database(file, { readonly: true, fileMustExist: true });
    let facts;
    try { facts = snapshotFacts(copy); } finally { copy.close(); }
    const bytes = (await stat(file)).size;
    const metadata = { format: 1, createdAt, appVersion: appVersion(), sha256: await fileChecksum(file), bytes, ...facts };
    // Linux 上打开后即可 unlink；客户端取消或慢速下载均不会在磁盘遗留副本。
    const handle = await open(file, 'r');
    const stream = handle.createReadStream();
    const signal = c.req.raw.signal;
    const abort = () => { stream.destroy(); };
    if (signal.aborted) abort();
    else {
      signal.addEventListener('abort', abort, { once: true });
      stream.once('close', () => signal.removeEventListener('abort', abort));
    }
    return c.body(Readable.toWeb(stream) as ReadableStream<Uint8Array>, 200, {
      'Content-Type': 'application/vnd.sqlite3', 'Cache-Control': 'no-store',
      'Content-Length': String(bytes), 'Content-Disposition': 'attachment; filename="snapshot.db"',
      'X-Backup-Metadata': Buffer.from(JSON.stringify(metadata)).toString('base64url'),
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
