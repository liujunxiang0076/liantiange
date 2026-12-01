import { spawnSync } from 'node:child_process';
import { readdir, rename, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { archivePattern, dayMs } from './backup-archive.mjs';

const remoteDir = 'liantiange-backups';

// 远端只接收已验完校验和的密文。SSH 的 User 与 known_hosts 在 Muse 的 VM 配置。
function sftp(commands) {
  const child = spawnSync('sftp', ['-b', '-', '-i', path.join(homedir(), '.ssh/id_ed25519'),
    '-oBatchMode=yes', '-oIdentitiesOnly=yes', '-oStrictHostKeyChecking=yes', '-oConnectTimeout=15', '111.229.153.186'],
  { input: commands.join('\n') + '\n', encoding: 'utf8', timeout: 300_000 });
  if (child.error || child.status !== 0) throw new Error(`卷外 SFTP 失败：${child.error?.message ?? child.stderr.trim()}`);
  return child.stdout;
}

function sftpPath(file) {
  if (/[\r\n\0]/.test(file)) throw new Error('本地路径含控制字符');
  return '"' + file.replace(/["\\]/g, '\\$&') + '"';
}

export async function listArchives(localDir) {
  const names = localDir ? await readdir(localDir) :
    sftp([`cd ${remoteDir}`, 'ls -1']).split(/\r?\n/).map(line => line.trimEnd());
  return names.filter(name => archivePattern.test(name)).sort().reverse();
}

export async function publishArchive(localDir, staged, name) {
  if (localDir) return rename(staged, path.join(localDir, name));
  const setup = [`-mkdir ${remoteDir}`, `chmod 700 ${remoteDir}`, `cd ${remoteDir}`];
  const part = `.${name}.part`;
  try {
    sftp([...setup, `put -p ${sftpPath(staged)} ${part}`, `rename ${part} ${name}`]);
  } catch (error) {
    try { sftp([`cd ${remoteDir}`, `-rm ${part}`]); } catch { /* 保留传输错误；临时文件不会被视为可恢复副本 */ }
    throw error;
  }
}

export async function pruneArchives(localDir, now) {
  const expired = (await listArchives(localDir)).filter(name => archiveTime(name) < now - 7 * dayMs);
  if (localDir) {
    for (const name of expired) await unlink(path.join(localDir, name)).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
  } else if (expired.length) {
    sftp([`cd ${remoteDir}`, ...expired.map(name => `-rm ${name}`)]);
    if ((await listArchives()).some(name => expired.includes(name))) throw new Error('远端过期备份清理未完成');
  }
}

export function archiveTime(name) {
  return Number(archivePattern.exec(name)[1]);
}

export async function checkAge(localDir) {
  const [latest] = await listArchives(localDir);
  const age = latest ? Date.now() - archiveTime(latest) : Infinity;
  if (age < -60_000 || age > dayMs) throw new Error(`最近可用副本：${latest ?? '无'}`);
  console.log(`[backup] 最近副本 ${latest}，距今 ${Math.max(0, Math.floor(age / 60000))} 分钟`);
}
