import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';
import react from '@astrojs/react';

// 练题阁 V1：单进程（Astro SSR 页面 + Hono API + better-sqlite3）
// 红线：better-sqlite3 是原生模块，必须 external，否则 vite 打包失败。
export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  integrations: [react()],
  // 开发工具条在 390×844 下会盖住底部主操作条（提交 / 确认交卷点不到），关掉
  devToolbar: { enabled: false },
  server: {
    port: Number(process.env.PORT ?? 4321),
    host: true,
  },
  vite: {
    ssr: {
      external: ['better-sqlite3'],
    },
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
  },
});
