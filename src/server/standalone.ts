import { start as startNode } from '@astrojs/node/server.js';
export { createExports } from '@astrojs/node/server.js';

export async function start(...args: Parameters<typeof startNode>) {
  // preview 自己监听端口，standalone 由 Node 适配器监听。两种入口都恢复已启动的任务。
  startNode(...args);
  const { wakeExplanationBatch } = await import('./lib/explanation-batch.ts');
  wakeExplanationBatch();
}
