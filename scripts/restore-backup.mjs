#!/usr/bin/env node
import { randomBytes } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import Database from 'better-sqlite3';
import { fileChecksum, snapshotFacts } from '../src/server/lib/snapshot.ts';
import { releaseFile } from '../src/server/lib/release.ts';
import { archivePattern, backupKey, decryptArchive } from './lib/backup-archive.mjs';
import { listArchives } from './lib/backup-store.mjs';
import { drillPractice } from './lib/drill-practice.mjs';

async function verifyCopy(file, meta) {
  if ((await stat(file)).size !== meta.bytes || await fileChecksum(file) !== meta.sha256) throw new Error('快照校验和不符');
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    if (!isDeepStrictEqual(db.pragma('integrity_check'), [{ integrity_check: 'ok' }])) throw new Error('integrity_check 失败');
    if (db.pragma('foreign_key_check').length) throw new Error('foreign_key_check 失败');
    const expected = { bankVersion: meta.bankVersion, counts: meta.counts, latestAttempt: meta.latestAttempt };
    if (!isDeepStrictEqual(snapshotFacts(db), expected)) throw new Error('题库、最近作答或业务计数与快照记录不符');
  } finally {
    db.close();
  }
}

async function restoreLatest(files, dir, key, expectedVersion) {
  for (const archive of files) {
    const stage = await mkdtemp(path.join(dir, '.verify-'));
    const file = path.join(stage, 'snapshot.db');
    try {
      let meta;
      try {
        meta = await decryptArchive(archive, file, key);
      } catch (error) {
        console.error('[restore] 副本解密或认证失败', path.basename(archive), error.message);
        continue;
      }
      if (meta.appVersion !== expectedVersion) {
        throw new Error(`最近副本需要应用 ${meta.appVersion}，当前为 ${expectedVersion}；请使用匹配的构建重新演练`);
      }
      try {
        const namedTime = archivePattern.exec(path.basename(archive))?.[1];
        if (namedTime && Number(namedTime) !== Date.parse(meta.createdAt)) throw new Error('文件名与认证的快照时间不符');
        await verifyCopy(file, meta);
      } catch (error) {
        console.error('[restore] 副本核对失败', path.basename(archive), error.message);
        continue;
      }
      await rename(file, path.join(dir, 'snapshot.db'));
      return { archive: path.basename(archive), ...meta };
    } finally {
      await rm(stage, { force: true, recursive: true });
    }
  }
  throw new Error('未找到通过认证、SQLite 检查和业务核对的副本');
}

async function runDrill(file, expectedVersion) {
  const db = new Database(file, { fileMustExist: true });
  try {
    // 仅改演练工作副本，避免恢复后自动续跑真实模型任务。
    db.prepare("UPDATE ai_explanation_config SET batch_state = 'paused', api_key = '' WHERE id = 1").run();
    process.env.DB_PATH = file;
    process.env.SESSION_SECRET = randomBytes(32).toString('hex');
    process.env.ASTRO_NODE_AUTOSTART = 'disabled';
    const { renderRequest, releaseVersion } = await import(pathToFileURL(path.resolve('dist/server/entry.mjs')));
    if (releaseVersion !== expectedVersion) throw new Error('SSR 构建版本与快照记录不符');
    const request = (route, options) => renderRequest(new Request(new URL(route, 'https://localhost'), options));
    return await drillPractice(request, db, process.env.LIANTIANGE_SMOKE_USER, process.env.LIANTIANGE_SMOKE_PASSWORD);
  } finally {
    db.close();
  }
}

async function main() {
  const start = performance.now();
  const [source, target] = process.argv.slice(2);
  if (process.argv.length !== 4) throw new Error('用法：node scripts/restore-backup.mjs <密文文件或目录> <全新目录>');
  if (!process.env.LIANTIANGE_SMOKE_USER || !process.env.LIANTIANGE_SMOKE_PASSWORD) throw new Error('请注入演练普通账号凭据');
  await stat('dist/server/entry.mjs');
  const { appVersion } = JSON.parse(await readFile(releaseFile, 'utf8'));
  const key = await backupKey();
  const files = (await stat(source)).isDirectory()
    ? (await listArchives(source)).map(name => path.join(source, name)) : [source];
  if (!files.length) throw new Error('目录内没有已完成的卷外副本');
  const dir = path.resolve(target);
  await mkdir(dir, { mode: 0o700 }); // 独占创建，拒绝覆盖已有文件或目录
  const meta = await restoreLatest(files, dir, key, appVersion);
  console.log('[restore] integrity_check=ok foreign_key_check=0', JSON.stringify(meta));
  const file = path.join(dir, 'drill.db');
  await copyFile(path.join(dir, 'snapshot.db'), file, constants.COPYFILE_EXCL);
  const practice = await runDrill(file, meta.appVersion);
  const elapsedMs = Math.round(performance.now() - start);
  const report = { checkedAt: new Date().toISOString(), elapsedMs, ...meta, practice };
  await writeFile(path.join(dir, 'drill-report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  console.log(`[restore] 普通账号登录、续练、结果页通过，用时 ${elapsedMs} ms，报告 ${path.join(dir, 'drill-report.json')}`);
}

main().catch(error => {
  console.error('[restore]', error.message);
  process.exitCode = 1;
});
