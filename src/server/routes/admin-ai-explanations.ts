import { Hono } from 'hono';
import { z } from 'zod';
import type { ExplanationBatchResult } from '../../shared/types.ts';
import { readJsonBody, type AppEnv } from '../context.ts';
import { countMissing, getAiStatus, getModelConfig, nextMissing, saveConfig } from '../db/ai-explanations.ts';
import { explainQuestion, testConnection } from '../lib/ai-explanations.ts';
import { isAdmin } from '../lib/page-auth.ts';
import { requireSession } from '../middleware/auth.ts';
import { AppError } from '../middleware/error.ts';
import { ok } from '../respond.ts';

export const adminAiRoutes = new Hono<AppEnv>();

adminAiRoutes.use('*', requireSession, (c, next) => {
  if (!isAdmin(c.get('userEmail'))) throw new AppError('NOT_FOUND', '页面不存在');
  c.header('Cache-Control', 'no-store');
  return next();
});

const configSchema = z.object({
  baseUrl: z.string().trim().max(2048).refine((value) => {
    try {
      const url = new URL(value);
      return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
    } catch { return false; }
  }, 'Base URL 需为 HTTP(S) 地址，请移除账号、查询参数和片段').transform((url) => url.replace(/\/+$/, '')),
  model: z.string().trim().min(1, '请填写模型名').max(255),
  apiKey: z.string().trim().max(4096).regex(/^[!-~]*$/, 'API Key 格式无效').nullable().optional()
    .transform((key) => key === '' ? undefined : key),
});

adminAiRoutes.get('/', (c) => ok(c, getAiStatus()));

adminAiRoutes.post('/', async (c) => {
  const parsed = configSchema.safeParse(await readJsonBody(c));
  if (!parsed.success) throw new AppError('INVALID_INPUT', parsed.error.issues[0].message);
  saveConfig(parsed.data);
  return ok(c, getAiStatus());
});

adminAiRoutes.post('/test', async (c) => {
  const parsed = configSchema.partial().safeParse(await readJsonBody(c));
  if (!parsed.success) throw new AppError('INVALID_INPUT', parsed.error.issues[0].message);
  const saved = getModelConfig();
  const changes = parsed.data;
  await testConnection({
    baseUrl: changes.baseUrl ?? saved.baseUrl,
    model: changes.model ?? saved.model,
    apiKey: changes.apiKey === undefined ? saved.apiKey : changes.apiKey ?? '',
  });
  return ok(c, getAiStatus());
});

/** 一次 HTTP 请求最多处理一题。游标让管理员可以越过失败题继续下一批。 */
adminAiRoutes.post('/batch', async (c) => {
  const after = c.req.query('after') ?? '';
  const questionId = nextMissing(after) ?? (after ? nextMissing('') : null);
  let error: string | null = null;
  if (questionId) {
    try {
      await explainQuestion(questionId);
    } catch (caught) {
      if (!(caught instanceof AppError)) throw caught;
      error = caught.message;
    }
  }
  return ok<ExplanationBatchResult>(c, {
    questionId, processed: questionId ? 1 : 0, succeeded: questionId && !error ? 1 : 0,
    failed: error ? 1 : 0, remaining: countMissing(), error,
  });
});
