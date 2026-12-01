/**
 * localStorage 读写（唯一键名来源，ARCHITECTURE 11.6）。
 * 只存「未提交的进度 / 标记 / 一次性动画标记」，不存答案与统计。
 */
const PREFIX = 'lt';

export const STORAGE_KEYS = {
  /** 未提交的一组练习进度：{ answers: Record<qid,string[]>, cursor:number } */
  progress: (groupId: string): string => `${PREFIX}:progress:${groupId}`,
  /** 练习组题目顺序（刷新后若服务端组已失效仍能重看） */
  groupOrder: (groupId: string): string => `${PREFIX}:order:${groupId}`,
  /** 考试标记题：string[] */
  examMarks: (examId: string): string => `${PREFIX}:exam:marks:${examId}`,
  /** 考试作答草稿：Record<qid,string[]>（超时/断网也能救回） */
  examAnswers: (examId: string): string => `${PREFIX}:exam:answers:${examId}`,
  examFirstAnswer: (examId: string): string => `${PREFIX}:exam:first-answer:${examId}`,
  /** 首页科目卡进度条动画只播一次 */
  seenHome: (): string => `${PREFIX}:seen:home`,
} as const;

function getStore(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readJson<T>(key: string, fallback: T): T {
  const store = getStore();
  if (!store) return fallback;
  try {
    const raw = store.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeJson(key: string, value: unknown): void {
  const store = getStore();
  if (!store) return;
  try {
    store.setItem(key, JSON.stringify(value));
  } catch {
    // 配额满 / 隐私模式：静默失败（进度仍以服务端为准）
  }
}

export function removeKey(key: string): void {
  const store = getStore();
  if (!store) return;
  try {
    store.removeItem(key);
  } catch {
    // ignore
  }
}

export function hasKey(key: string): boolean {
  const store = getStore();
  if (!store) return false;
  try {
    return store.getItem(key) !== null;
  } catch {
    return false;
  }
}

/** 未提交的练习进度 */
export interface LocalProgress {
  answers: Record<string, string[]>;
  cursor: number;
}

export function readProgress(groupId: string, fallbackCursor = 0): LocalProgress {
  const value = readJson<LocalProgress>(STORAGE_KEYS.progress(groupId), { answers: {}, cursor: fallbackCursor });
  return {
    answers: value.answers && typeof value.answers === 'object' ? value.answers : {},
    cursor: Number.isFinite(value.cursor) ? value.cursor : fallbackCursor,
  };
}

export function saveProgress(groupId: string, progress: LocalProgress): void {
  writeJson(STORAGE_KEYS.progress(groupId), progress);
}

export function clearProgress(groupId: string): void {
  removeKey(STORAGE_KEYS.progress(groupId));
}
