/**
 * id 生成（ARCHITECTURE 11.2）。
 * 前缀 + 8 位 base36（毫秒时间戳低位 + 随机位），单用户场景足够唯一。
 */
import { randomBytes } from 'node:crypto';

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

function randomBase36(length: number): string {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += ALPHABET[(bytes[i] ?? 0) % ALPHABET.length];
  }
  return out;
}

/** 8 位 base36 随机串 */
export function shortId(length: number = 8): string {
  return randomBase36(Math.max(4, Math.min(24, length)));
}

export function newUserId(): string {
  return `u_${shortId()}`;
}

export function newGroupId(): string {
  return `g_${shortId()}`;
}

export function newAttemptId(): string {
  return `a_${shortId()}`;
}

export function newExamId(): string {
  return `e_${shortId()}`;
}

export function newImportLogId(): string {
  return `imp_${shortId()}`;
}

/** 会话 token：32 字节随机 hex（只在 cookie 里出现，DB 只存哈希） */
export function newSessionToken(): string {
  return randomBytes(32).toString('hex');
}
