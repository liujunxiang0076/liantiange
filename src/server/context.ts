/**
 * Hono 应用上下文类型 + 通用请求助手。
 * （对 ARCHITECTURE 文件清单的补充：为 route 与 middleware 提供共享的 AppEnv 定义，
 *  避免 app.ts ←→ routes/* 之间形成运行时循环依赖。）
 */
import type { Context } from 'hono';
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from '../shared/constants.ts';

export interface AppEnv {
  Variables: {
    /** requireSession 注入 */
    userId: string;
    userEmail: string;
    /** sessions.id（token 哈希） */
    sessionId: string;
    requestId: string;
    errorCategory?: string;
    ip: string;
  };
}

export type AppContext = Context<AppEnv>;

/** 取当前登录用户 id（requireSession 之后必定存在） */
export function requireUserId(c: AppContext): string {
  const userId = c.get('userId');
  if (!userId) {
    // 运行期不应到这里：requireSession 已挡在前面
    throw new Error('[ctx] userId 缺失：路由未挂 requireSession');
  }
  return userId;
}

/** 宽松读取 JSON body，非法 JSON 返回空对象交给 zod 报错 */
export async function readJsonBody(c: AppContext): Promise<unknown> {
  try {
    const body: unknown = await c.req.json();
    return body;
  } catch {
    return {};
  }
}

/** 读取查询参数为字符串（缺省返回 undefined） */
export function queryParam(c: AppContext, name: string): string | undefined {
  const value = c.req.query(name);
  return value === undefined || value === '' ? undefined : value;
}

/** 读取整数查询参数，非法时返回 undefined */
export function queryInt(c: AppContext, name: string): number | undefined {
  const raw = queryParam(c, name);
  if (raw === undefined) return undefined;
  const parsed = Number(raw);
  return Number.isInteger(parsed) ? parsed : undefined;
}

/** 客户端 IP（限流用） */
export function clientIp(c: AppContext): string {
  const forwarded = c.req.header('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0];
    if (first && first.trim()) return first.trim();
  }
  return c.req.header('x-real-ip') ?? '127.0.0.1';
}

/** 统一分页：limit 默认 20，最大 100 */
export function parseLimit(c: AppContext, fallback: number = DEFAULT_PAGE_SIZE): number {
  const value = queryInt(c, 'limit');
  if (value === undefined) return fallback;
  if (value <= 0) return fallback;
  return Math.min(value, MAX_PAGE_SIZE);
}

export function parseOffset(c: AppContext): number {
  const value = queryInt(c, 'offset');
  return value === undefined || value < 0 ? 0 : value;
}
