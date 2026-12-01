import { AsyncLocalStorage } from 'node:async_hooks';
import { appVersion } from './release.ts';

export const requestLog = new AsyncLocalStorage<{ requestId: string; started: number }>();

export function logEvent(category: string, fields: Record<string, string | number> = {}) {
  const context = requestLog.getStore();
  console.error(JSON.stringify({ category, release: appVersion(), requestId: context?.requestId ?? null,
    durationMs: context ? Math.round(performance.now() - context.started) : null, ...fields }));
}
