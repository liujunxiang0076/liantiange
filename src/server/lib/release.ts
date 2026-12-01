import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

export const releaseFile = 'dist/bank-release.json';

/** Railway 构建时带提交 SHA。无发布标识的本地构建使用代码指纹，离线也能核对版本。 */
export function buildAppVersion(): string {
  const release = process.env.RAILWAY_GIT_COMMIT_SHA || process.env.APP_RELEASE;
  if (release) return release;
  const hash = createHash('sha256');
  for (const root of ['src', 'migrations', 'scripts']) {
    for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath, entry.name)).sort()) {
      hash.update(entry).update('\0').update(readFileSync(entry)).update('\0');
    }
  }
  for (const file of ['package.json', 'pnpm-lock.yaml', 'astro.config.mjs', 'data/explanations.json', 'data/explanations-review.json']) {
    hash.update(readFileSync(file));
  }
  return `local-${hash.digest('hex')}`;
}

// SSR 版本在构建时固定；直接从源码运行时识别当前源码。
declare const __LIANTIANGE_BUILD_VERSION__: string;
let version: string | undefined;
export function appVersion(): string {
  if (typeof __LIANTIANGE_BUILD_VERSION__ !== 'undefined') return __LIANTIANGE_BUILD_VERSION__;
  return version ??= buildAppVersion();
}
