#!/usr/bin/env node
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { backupKey, dayMs, encryptDownload } from './lib/backup-archive.mjs';
import { checkAge, pruneArchives, publishArchive } from './lib/backup-store.mjs';
import { login, siteRequest } from './lib/site-session.mjs';

async function main() {
  const { values } = parseArgs({ options: { 'local-dir': { type: 'string' }, 'check-age': { type: 'boolean' } } });
  const directory = values['local-dir'];
  if (directory !== undefined && !directory.trim()) throw new Error('--local-dir 需要指定目录');
  const localDir = directory && path.resolve(directory);
  if (values['check-age']) {
    try { await checkAge(localDir); } catch (error) { throw new Error(`BACKUP_OVERDUE ${error.message}`); }
    return;
  }
  const base = new URL(process.env.LT_BACKUP_URL);
  if (base.protocol !== 'https:' || base.username || base.password || base.href !== base.origin + '/') {
    throw new Error('LT_BACKUP_URL 应为 HTTPS 站点根地址');
  }
  const key = await backupKey();
  const request = siteRequest(base);
  const { cookie } = await login(request, process.env.LT_BACKUP_USER, process.env.LT_BACKUP_PASSWORD);
  if (localDir) await mkdir(localDir, { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(path.join(localDir ?? tmpdir(), '.lt-pull-'));
  try {
    const response = await request('/api/admin/backup', { headers: { cookie } });
    const staged = path.join(dir, 'snapshot.part');
    const meta = await encryptDownload(response, staged, key);
    const at = Date.parse(meta.createdAt);
    const now = Date.now();
    if (at < now - dayMs || at > now + 60_000) throw new Error('BACKUP_OVERDUE 快照时间无效或超过 24 小时');
    const name = `lt-${at}-${randomBytes(8).toString('hex')}.ltb`;
    await publishArchive(localDir, staged, name);
    console.log(`[backup] 已保存 ${name}，版本 ${meta.appVersion}，SHA-256 ${meta.sha256}`);
    await pruneArchives(localDir, now);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error('[backup]', error.message);
  process.exitCode = 1;
});
