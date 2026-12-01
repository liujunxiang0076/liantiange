/**
 * 展示格式化：全部手写，不引 dayjs/date-fns。
 * 时间一律 UTC ISO 字符串进，本地时区出。
 */

/** 0.7734 → "77%"（accuracy 是 0–1 小数） */
export function percent(value: number, digits = 0): string {
  if (!Number.isFinite(value)) return '—';
  return `${(value * 100).toFixed(digits)}%`;
}

/** 秒 → "mm:ss"（倒计时 / 用时） */
export function mmss(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/** 秒 → "12 分 34 秒" / "45 秒"（结果页用时） */
export function humanDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  if (minutes === 0) return `${seconds} 秒`;
  return seconds === 0 ? `${minutes} 分` : `${minutes} 分 ${seconds} 秒`;
}

/** ISO → "11-30 18:05" */
export function dateTime(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

/** ISO → "11-30" */
export function shortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit' }).format(date);
}

/** 相对时间："刚刚 / 3 分钟前 / 2 小时前 / 昨天 / 11-28" */
export function relativeTime(iso: string | null): string {
  if (!iso) return '—';
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return '—';
  const diffSec = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  if (diffSec < 172800) return '昨天';
  if (diffSec < 604800) return `${Math.floor(diffSec / 86400)} 天前`;
  return shortDate(iso);
}

/** 答案数组 → "A、C"；空 → "未答" */
export function answerText(keys: string[]): string {
  if (!keys || keys.length === 0) return '未答';
  return keys.map((key) => (key === 'T' ? '正确' : key === 'F' ? '错误' : key)).join('、');
}

/** 修复英文缩写中多余的空白，保留 drivers’ needs 等所有格的词间距。 */
export function normalizeQuestionText(text: string): string {
  return text.replace(/([a-z]['’])\s+(?=(?:ll|re|ve|[dmst])\b)/gi, '$1');
}

/** 题干摘要：压空白 + 截断 */
export function summary(text: string, max = 60): string {
  const clean = normalizeQuestionText(text).replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max)}…`;
}

/** 本地时区偏移（分钟），直接给 /api/stats 用 */
export function localTzOffset(): number {
  return typeof window === 'undefined' ? -480 : new Date().getTimezoneOffset();
}
