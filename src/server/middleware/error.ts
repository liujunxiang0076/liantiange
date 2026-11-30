/**
 * 统一异常 → 错误码映射（ARCHITECTURE 4.1 / 11.4）。
 */
import type { ErrorHandler } from 'hono';
import { ZodError } from 'zod';
import type { AppEnv } from '../context.ts';
import { ERROR_STATUS } from '../../shared/constants.ts';
import type { ErrorCode } from '../../shared/types.ts';
import { fail } from '../respond.ts';

/** 业务异常：路由里 throw new AppError('NOT_FOUND', '题组不存在') */
export class AppError extends Error {
  readonly code: ErrorCode;

  readonly details: unknown;

  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.details = details ?? null;
  }
}

export interface ZodIssueSummary {
  path: string;
  message: string;
}

function zodDetails(error: ZodError): ZodIssueSummary[] {
  return error.issues.map((issue) => ({
    path: issue.path.map((p) => String(p)).join('.'),
    message: issue.message,
  }));
}

export const serverErrorHandler: ErrorHandler<AppEnv> = (error, c) => {
  const requestId = c.get('requestId') ?? '-';
  if (error instanceof AppError) {
    return fail(c, error.code, error.message, error.details);
  }
  if (error instanceof ZodError) {
    return fail(c, 'INVALID_INPUT', '参数校验失败', zodDetails(error));
  }
  console.error('[api]', requestId, c.req.method, c.req.path, error);
  return fail(c, 'INTERNAL', '服务异常，请稍后重试');
};

export function errorStatus(code: ErrorCode): number {
  return ERROR_STATUS[code];
}
