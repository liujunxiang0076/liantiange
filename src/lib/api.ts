/**
 * 前端 fetch 封装（ARCHITECTURE 11.5）。
 * - 解包 {data,error}；非 2xx 或 error 非空 → throw ApiError
 * - 401 唯一处理点：跳 /login?next=<当前地址>（登录页自身不跳，避免死循环）
 */
import type { ApiResponse, ErrorCode } from '../shared/types.ts';

export class ApiError extends Error {
  readonly code: ErrorCode;

  readonly status: number;

  readonly details: unknown;

  constructor(code: ErrorCode, status: number, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details ?? null;
  }
}

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'DELETE';
  json?: unknown;
  signal?: AbortSignal;
  keepalive?: boolean;
}

function redirectToLogin(): void {
  if (typeof window === 'undefined') return;
  if (window.location.pathname === '/login') return;
  const next = `${window.location.pathname}${window.location.search}`;
  window.location.assign(`/login?next=${encodeURIComponent(next)}`);
}

/** 唯一的请求入口 */
export async function api<T>(path: string, opts: ApiOptions = {}): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  const init: RequestInit = {
    method: opts.method ?? 'GET',
    credentials: 'same-origin',
    headers,
    signal: opts.signal,
    keepalive: opts.keepalive,
  };
  if (opts.json !== undefined) {
    headers['content-type'] = 'application/json';
    init.body = JSON.stringify(opts.json);
  }

  let response: Response;
  try {
    response = await fetch(path, init);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError('INTERNAL', 0, '网络异常，请重试');
  }

  let payload: ApiResponse<T> | null = null;
  try {
    payload = (await response.json()) as ApiResponse<T>;
  } catch {
    payload = null;
  }

  if (response.status === 401) {
    redirectToLogin();
    throw new ApiError('UNAUTHORIZED', 401, payload?.error?.message ?? '登录已过期，请重新登录');
  }

  if (!response.ok || !payload || payload.error !== null) {
    const detail = payload?.error;
    throw new ApiError(
      detail?.code ?? 'INTERNAL',
      response.status,
      detail?.message ?? '服务异常，请重试',
      detail?.details,
    );
  }

  return payload.data;
}

export const apiGet = <T>(path: string, signal?: AbortSignal): Promise<T> =>
  api<T>(path, { signal });

export const apiPost = <T>(path: string, json?: unknown): Promise<T> =>
  api<T>(path, { method: 'POST', json });

export const apiDelete = <T>(path: string): Promise<T> => api<T>(path, { method: 'DELETE' });

/** 把未知异常转成可展示的一行文案 */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return '发生未知错误，请重试';
}
