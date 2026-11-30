/**
 * 服务端环境配置（fail fast）。
 *
 * 说明：Astro 只把 PUBLIC_ / VITE_ 前缀变量注入 import.meta.env，
 * 因此这里自己读 .env（并回落到 process.env），保证 `astro dev`、
 * `node dist/server/entry.mjs` 与 CLI 脚本（scripts/*.mjs）三条路径行为一致。
 */
import fs from 'node:fs';
import path from 'node:path';

export interface ServerEnv {
  sessionSecret: string;
  dbPath: string;
  port: number;
  nodeEnv: string;
  isProduction: boolean;
}

interface RawConfig {
  values: Record<string, string>;
}

let rawCache: RawConfig | null = null;
let envCache: ServerEnv | null = null;

function parseDotEnv(content: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

function readRaw(): RawConfig {
  if (rawCache) return rawCache;
  const values: Record<string, string> = {};
  const envFile = path.resolve(process.cwd(), '.env');
  if (fs.existsSync(envFile)) {
    const parsed = parseDotEnv(fs.readFileSync(envFile, 'utf8'));
    for (const [k, v] of Object.entries(parsed)) values[k] = v;
  }
  // process.env 优先级高于 .env（便于一行临时覆盖，例如 PORT=4400 pnpm dev）
  for (const key of ['SESSION_SECRET', 'DB_PATH', 'DB_FILE', 'PORT', 'NODE_ENV']) {
    const fromProcess = process.env[key];
    if (typeof fromProcess === 'string' && fromProcess.length > 0) values[key] = fromProcess;
  }
  rawCache = { values };
  return rawCache;
}

/** 只取数据库路径，不校验 SESSION_SECRET（CLI 脚本可用） */
export function getDbFilePath(): string {
  const raw = readRaw().values;
  const configured = raw['DB_PATH'] ?? raw['DB_FILE'] ?? 'data/liantiange.db';
  return path.isAbsolute(configured) ? configured : path.resolve(process.cwd(), configured);
}

export function getPort(): number {
  const raw = readRaw().values;
  const parsed = Number(raw['PORT'] ?? '4321');
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 4321;
}

/** 完整配置（缺失关键项直接抛错，服务启动即失败） */
export function getEnv(): ServerEnv {
  if (envCache) return envCache;
  const raw = readRaw().values;
  const secret = raw['SESSION_SECRET'] ?? '';
  if (secret.length < 16) {
    throw new Error(
      '[env] 缺少 SESSION_SECRET（至少 16 字符）。请复制 .env.example 为 .env 并填入随机值：\n' +
        '  node -e "console.log(require(\'node:crypto\').randomBytes(32).toString(\'hex\'))"',
    );
  }
  const nodeEnv = raw['NODE_ENV'] ?? 'development';
  envCache = {
    sessionSecret: secret,
    dbPath: getDbFilePath(),
    port: getPort(),
    nodeEnv,
    isProduction: nodeEnv === 'production',
  };
  return envCache;
}

/** 仅测试/CLI 用：丢弃缓存 */
export function resetEnvCache(): void {
  rawCache = null;
  envCache = null;
}
