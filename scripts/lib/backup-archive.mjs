import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';

// LTB1 | 12 字节随机 IV | 4 字节元数据长度 | 加密的元数据和 SQLite 字节 | 16 字节 GCM 标签。
// 前缀作为 AAD 一并认证。拉取端只以密文形式写临时文件。
const magic = Buffer.from('LTB1');
const prefixSize = 20;
const tagSize = 16;
const maxMetadata = 8192;
export const archivePattern = /^lt-(\d{13})-[0-9a-f]{16}\.ltb$/;
export const dayMs = 86_400_000;

export async function backupKey() {
  const value = process.env.LT_BACKUP_KEY ?? (process.env.LT_BACKUP_KEY_FILE &&
    (await readFile(process.env.LT_BACKUP_KEY_FILE, 'utf8')).trim());
  if (!value || !/^[0-9a-f]{64}$/i.test(value)) throw new Error('请从环境或本地密钥文件提供 32 字节十六进制备份密钥');
  return Buffer.from(value, 'hex');
}

function parseMetadata(bytes) {
  if (!bytes.length || bytes.length > maxMetadata) throw new Error('快照元数据长度无效');
  const meta = JSON.parse(bytes);
  if (meta.format !== 1 || !meta.appVersion || !Number.isFinite(Date.parse(meta.createdAt))
    || !/^[a-f0-9]{64}$/.test(meta.sha256) || !/^[a-f0-9]{64}$/.test(meta.bankVersion)
    || !Number.isSafeInteger(meta.bytes) || meta.bytes <= 0 || !meta.counts || !('latestAttempt' in meta)) {
    throw new Error('快照元数据不完整');
  }
  return meta;
}

export async function encryptDownload(response, file, key) {
  if (response.status !== 200 || response.headers.get('content-type') !== 'application/vnd.sqlite3' || !response.body) {
    throw new Error(`备份接口未返回 SQLite 快照（HTTP ${response.status}）`);
  }
  const raw = Buffer.from(response.headers.get('x-backup-metadata') ?? '', 'base64url');
  const meta = parseMetadata(raw);
  const iv = randomBytes(12);
  const prefix = Buffer.concat([magic, iv, Buffer.alloc(4)]);
  prefix.writeUInt32BE(raw.length, 16);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(prefix);
  async function* encrypt() {
    yield prefix;
    yield cipher.update(raw);
    const hash = createHash('sha256');
    let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.length;
      hash.update(chunk);
      yield cipher.update(chunk);
    }
    if (bytes !== meta.bytes || hash.digest('hex') !== meta.sha256) throw new Error('下载字节数或 SHA-256 不符');
    yield cipher.final();
    yield cipher.getAuthTag();
  }
  await pipeline(encrypt(), createWriteStream(file, { flags: 'wx', mode: 0o600 }));
  return meta;
}

async function readAt(handle, offset, length) {
  const buffer = Buffer.alloc(length);
  let progress = 0;
  while (progress < length) {
    const { bytesRead } = await handle.read(buffer, progress, length - progress, offset + progress);
    if (!bytesRead) throw new Error('副本截断');
    progress += bytesRead;
  }
  return buffer;
}

export async function decryptArchive(file, destination, key) {
  const handle = await open(file, 'r');
  try {
    const size = (await handle.stat()).size;
    const prefix = await readAt(handle, 0, prefixSize);
    const length = prefix.readUInt32BE(16);
    const start = prefixSize + length;
    if (!prefix.subarray(0, 4).equals(magic) || !length || length > maxMetadata || start >= size - tagSize) {
      throw new Error('副本头无效或文件截断');
    }
    const decipher = createDecipheriv('aes-256-gcm', key, prefix.subarray(4, 16));
    decipher.setAAD(prefix);
    decipher.setAuthTag(await readAt(handle, size - tagSize, tagSize));
    const raw = decipher.update(await readAt(handle, prefixSize, length));
    // 直到 pipeline 校验标签成功，调用方都不会打开或发布这个私有暂存文件。
    await pipeline(createReadStream(file, { fd: handle.fd, autoClose: false, start, end: size - tagSize - 1 }),
      decipher, createWriteStream(destination, { flags: 'wx', mode: 0o600 }));
    return parseMetadata(raw);
  } finally {
    await handle.close();
  }
}
