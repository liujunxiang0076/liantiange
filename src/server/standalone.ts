import { appVersion } from './lib/release.ts';
import { NodeApp } from 'astro/app/node';
import { createExports as createNodeExports, start as startNode } from '@astrojs/node/server.js';
// 恢复演练用同一构建处理本地 Request，隔离库无需监听网络端口。
export function createExports(...args: Parameters<typeof createNodeExports>) {
  let drillApp: NodeApp | undefined;
  return {
    ...createNodeExports(...args),
    releaseVersion: appVersion(),
    renderRequest(request: Request) {
      drillApp ??= new NodeApp(args[0]);
      return drillApp.render(request, { addCookieHeader: true });
    },
  };
}

export async function start(...args: Parameters<typeof startNode>) {
  // preview 自己监听端口，standalone 由 Node 适配器监听。两种入口都恢复已启动的任务。
  startNode(...args);
  const { wakeExplanationBatch } = await import('./lib/explanation-batch.ts');
  wakeExplanationBatch();
}
