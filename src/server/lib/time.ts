/**
 * 时间工具（ARCHITECTURE 11.3）。
 * 全站时间列统一用 UTC ISO-8601 毫秒精度字符串。
 */

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;

/** 当前时刻 ISO 字符串 */
export function nowIso(): string {
  return new Date().toISOString();
}

/** ISO + 天数（可为负） */
export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(iso) + days * MS_PER_DAY).toISOString();
}

/** ISO + 秒数 */
export function addSeconds(iso: string, seconds: number): string {
  return new Date(Date.parse(iso) + seconds * 1000).toISOString();
}

/** 两个时间点之间的秒数（end - start，最小 0） */
export function diffSeconds(startIso: string, endIso: string): number {
  const start = Date.parse(startIso);
  const end = Date.parse(endIso);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.max(0, Math.round((end - start) / 1000));
}

/** a 是否早于 b */
export function isBefore(a: string, b: string): boolean {
  return Date.parse(a) < Date.parse(b);
}

/** a 是否已到期（now >= iso） */
export function hasReached(iso: string, now: string): boolean {
  return Date.parse(now) >= Date.parse(iso);
}

/**
 * 按客户端时区把 UTC ISO 折算成「本地日期」键 YYYY-MM-DD。
 * tzOffset 语义与 `getTimezoneOffset()` 一致：UTC+8 → -480。
 */
export function dayKey(iso: string, tzOffsetMin: number = -480): string {
  const utcMs = Date.parse(iso);
  if (!Number.isFinite(utcMs)) return '';
  const localMs = utcMs - tzOffsetMin * MS_PER_MINUTE;
  return new Date(localMs).toISOString().slice(0, 10);
}

/** 今天（客户端时区）的日期键 */
export function todayKey(tzOffsetMin: number = -480): string {
  return dayKey(nowIso(), tzOffsetMin);
}

/** 最近 days 天的日期键（升序，末位为今天） */
export function recentDayKeys(days: number, tzOffsetMin: number = -480): string[] {
  const safeDays = Math.max(1, Math.min(120, Math.trunc(days)));
  const today = todayKey(tzOffsetMin);
  const out: string[] = [];
  for (let i = safeDays - 1; i >= 0; i -= 1) {
    out.push(new Date(Date.parse(`${today}T00:00:00.000Z`) - i * MS_PER_DAY).toISOString().slice(0, 10));
  }
  return out;
}

/** 把本地日期键换算回该本地日 00:00 对应的 UTC ISO（用于区间查询上界） */
export function dayStartUtcIso(dateKey: string, tzOffsetMin: number = -480): string {
  const localMidnightUtcMs = Date.parse(`${dateKey}T00:00:00.000Z`);
  return new Date(localMidnightUtcMs + tzOffsetMin * MS_PER_MINUTE).toISOString();
}

/** 本地日的次日 00:00 对应 UTC ISO（左闭右开区间上界） */
export function nextDayStartUtcIso(dateKey: string, tzOffsetMin: number = -480): string {
  const localMidnightUtcMs = Date.parse(`${dateKey}T00:00:00.000Z`) + MS_PER_DAY;
  return new Date(localMidnightUtcMs + tzOffsetMin * MS_PER_MINUTE).toISOString();
}
