/**
 * 统一响应封装：{ data, error }（ARCHITECTURE 4.1）。
 */
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { ERROR_STATUS } from '../shared/constants.ts';
import type { ApiResponse, ErrorCode } from '../shared/types.ts';

export function ok<T>(c: Context, data: T, status: ContentfulStatusCode = 200): Response {
  const body: ApiResponse<T> = { data, error: null };
  return c.json(body, status);
}

export function fail(
  c: Context,
  code: ErrorCode,
  message: string,
  details?: unknown,
): Response {
  const body: ApiResponse<never> = {
    data: null,
    error: { code, message, details: details ?? null },
  };
  return c.json(body, ERROR_STATUS[code] as ContentfulStatusCode);
}
