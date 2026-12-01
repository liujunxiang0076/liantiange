/**
 * Hono 应用装配（ARCHITECTURE 1.1 / 4）。
 *
 * 唯一入口：src/pages/api/[...path].ts → app.fetch(request)
 * 单例挂 globalThis，避免 vite HMR 重复建连 / 重复注册路由。
 *
 * 鉴权约定：除 POST /api/auth/login 与 GET /api/health 外，所有路由都挂了 requireSession。
 */
import { Hono } from 'hono';
import type { AppEnv } from './context.ts';
import { serverErrorHandler } from './middleware/error.ts';
import { requestLog, logEvent } from './lib/observability.ts';
import { backupRoutes } from './routes/backup.ts';
import { fail } from './respond.ts';
import { attemptRoutes } from './routes/attempts.ts';
import { adminAiRoutes } from './routes/admin-ai-explanations.ts';
import { authRoutes } from './routes/auth.ts';
import { bankRoutes } from './routes/banks.ts';
import { examRoutes } from './routes/exams.ts';
import { favoriteRoutes } from './routes/favorites.ts';
import { healthRoutes } from './routes/health.ts';
import { practiceRoutes } from './routes/practice.ts';
import { questionRoutes } from './routes/questions.ts';
import { statsRoutes } from './routes/stats.ts';
import { subjectRoutes } from './routes/subjects.ts';
import { wrongRoutes } from './routes/wrong.ts';

const APP_KEY = '__lt_app__';

export function createApp(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // ① requestId（日志与排错用）
  app.use('*', (c, next) => {
    const incoming = c.req.header('x-request-id');
    const requestId = incoming && incoming.length > 0 ? incoming : crypto.randomUUID();
    c.set('requestId', requestId);
    c.header('x-request-id', requestId);
    return requestLog.run({ requestId, started: performance.now() }, async () => {
      await next();
      if (c.res.status >= 400) {
        logEvent(c.get('errorCategory') ?? `HTTP_${c.res.status}`, { status: c.res.status, method: c.req.method, route: c.req.routePath });
      }
    });
  });

  // ② 统一异常 → { data:null, error:{code,message} }
  app.onError(serverErrorHandler);

  // ③ 未匹配路由
  app.notFound((c) => fail(c, 'NOT_FOUND', `接口不存在：${c.req.method} ${c.req.path}`));

  // ④ 公开路由（不挂 requireSession）
  app.route('/api/health', healthRoutes);
  app.route('/api/auth', authRoutes);

  // ⑤ 需要登录的路由（各自在模块内 use('*', requireSession)）
  app.route('/api/subjects', subjectRoutes);
  app.route('/api/questions', questionRoutes);
  app.route('/api/practice', practiceRoutes);
  app.route('/api/attempts', attemptRoutes);
  app.route('/api/wrong', wrongRoutes);
  app.route('/api/favorites', favoriteRoutes);
  app.route('/api/exams', examRoutes);
  app.route('/api/stats', statsRoutes);
  app.route('/api/banks', bankRoutes);
  app.route('/api/admin/backup', backupRoutes);
  app.route('/api/admin/ai-explanations', adminAiRoutes);

  return app;
}

type GlobalWithApp = typeof globalThis & { [APP_KEY]?: Hono<AppEnv> };

/**
 * 单例挂 globalThis（满足「一个进程一个 app」），
 * 但每次模块重新求值（vite HMR）都会用新实例覆盖它——
 * 否则改了路由后在 dev 下会一直命中旧 app（路由不生效）。
 * 真正的连接复用由 src/server/db/index.ts 的 globalThis 单例负责。
 */
const moduleApp = createApp();
(globalThis as GlobalWithApp)[APP_KEY] = moduleApp;

export function getApp(): Hono<AppEnv> {
  return (globalThis as GlobalWithApp)[APP_KEY] ?? moduleApp;
}
