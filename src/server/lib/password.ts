/**
 * 密码哈希：PBKDF2-SHA256，≥100000 迭代，16 字节随机盐，恒定时间比较。
 * 存储格式：pbkdf2$sha256$<iterations>$<saltBase64>$<hashBase64>
 *
 * 注意：本文件也被 CLI 脚本（scripts/create-user.mjs 等）通过 Node 原生 TS 类型擦除直接 import，
 * 因此只能使用「可擦除语法」（不得使用 enum / namespace / 参数属性）。
 */
import { pbkdf2 as pbkdf2Callback, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { PBKDF2_ITERATIONS, PBKDF2_KEYLEN, PBKDF2_SALT_BYTES } from '../../shared/constants.ts';

const pbkdf2 = promisify(pbkdf2Callback);

const ALGORITHM = 'sha256';
const PREFIX = 'pbkdf2';

/** 本地缓存的哑哈希：邮箱不存在时也跑一次 PBKDF2，避免时序泄露账号是否存在 */
let dummySalt: Buffer | null = null;

export async function hashPassword(
  plain: string,
  iterations: number = PBKDF2_ITERATIONS,
): Promise<string> {
  const salt = randomBytes(PBKDF2_SALT_BYTES);
  const derived = (await pbkdf2(plain, salt, iterations, PBKDF2_KEYLEN, ALGORITHM)) as Buffer;
  return `${PREFIX}$${ALGORITHM}$${iterations}$${salt.toString('base64')}$${derived.toString('base64')}`;
}

export interface ParsedHash {
  iterations: number;
  salt: Buffer;
  hash: Buffer;
}

export function parseHash(stored: string): ParsedHash | null {
  const parts = stored.split('$');
  if (parts.length !== 5) return null;
  const [prefix, algo, iterationsRaw, saltRaw, hashRaw] = parts as [
    string,
    string,
    string,
    string,
    string,
  ];
  if (prefix !== PREFIX || algo !== ALGORITHM) return null;
  const iterations = Number(iterationsRaw);
  if (!Number.isInteger(iterations) || iterations < 100_000) return null;
  try {
    return {
      iterations,
      salt: Buffer.from(saltRaw, 'base64'),
      hash: Buffer.from(hashRaw, 'base64'),
    };
  } catch {
    return null;
  }
}

export async function verifyPassword(plain: string, stored: string): Promise<boolean> {
  const parsed = parseHash(stored);
  if (!parsed) return false;
  const derived = (await pbkdf2(
    plain,
    parsed.salt,
    parsed.iterations,
    parsed.hash.length,
    ALGORITHM,
  )) as Buffer;
  if (derived.length !== parsed.hash.length) return false;
  return timingSafeEqual(derived, parsed.hash);
}

/**
 * 账号不存在时调用：消耗与真实校验同量级的时间，避免用响应耗时探测邮箱是否注册。
 */
export async function simulateVerify(plain: string): Promise<void> {
  if (!dummySalt) dummySalt = randomBytes(PBKDF2_SALT_BYTES);
  await pbkdf2(plain, dummySalt, PBKDF2_ITERATIONS, PBKDF2_KEYLEN, ALGORITHM);
}
