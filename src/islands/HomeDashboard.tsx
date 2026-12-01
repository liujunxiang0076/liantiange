/**
 * 首页仪表盘 island（PRD 5.2）。
 *
 * 只做三件事：① 今日进度三列（数字 count-up 一次）② 专项选择抽屉（不新增路由）
 * ③ 用事件委托接管科目卡主按钮（[data-open-sheet]），让静态 Astro 卡片也能开抽屉。
 * 科目卡与「继续上次练习」条由 index.astro 直接 SSR（零 JS，首屏即有真实数字）。
 */
import { useCallback, useEffect, useState } from 'react';
import type { SubjectId, SubjectWithCounts } from '../shared/types.ts';
import { apiPost, errorMessage } from '../lib/api.ts';
import { percent } from '../lib/format.ts';
import { useCountUp } from '../lib/motion.ts';
import { STORAGE_KEYS, hasKey, writeJson } from '../lib/storage.ts';
import { BottomSheet } from './ui/BottomSheet.tsx';
import { TopicSheet } from './TopicSheet.tsx';

export interface HomeStats {
  attempted: number;
  correct: number;
  accuracy: number;
  wrongPending: number;
}

export interface HomeDashboardProps {
  /** null = 统计查询失败（降级为「—」+ 一行提示，不影响开刷） */
  today: HomeStats | null;
  subjects: SubjectWithCounts[];
}

export function HomeDashboard({ today, subjects }: HomeDashboardProps): JSX.Element {
  const [sheetSubject, setSheetSubject] = useState<SubjectId | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shouldAnimate] = useState(() => {
    if (typeof window === 'undefined') return false;
    return !hasKey(STORAGE_KEYS.seenHome());
  });

  const attempted = useCountUp(today?.attempted ?? 0, 400, shouldAnimate);
  const correctRate = useCountUp(Math.round((today?.accuracy ?? 0) * 100), 400, shouldAnimate);

  useEffect(() => {
    if (!shouldAnimate) return;
    writeJson(STORAGE_KEYS.seenHome(), Date.now());
  }, [shouldAnimate]);

  // 科目卡主按钮 → 打开该科专项抽屉（静态 HTML 也能触发）
  useEffect(() => {
    const onClick = (event: MouseEvent): void => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const trigger = target.closest('[data-open-sheet]');
      if (!(trigger instanceof HTMLElement)) return;
      const value = trigger.dataset.openSheet;
      if (value === 'autocontrol' || value === 'english4') {
        event.preventDefault();
        setError(null);
        setSheetSubject(value);
      }
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);

  const closeSheet = useCallback(() => setSheetSubject(null), []);

  const startGroup = useCallback(
    async (subjectId: SubjectId, type: string, passageId: string | null) => {
      setStarting(true);
      setError(null);
      try {
        const payload = await apiPost<{ group: { id: string } }>('/api/practice/groups', {
          subjectId,
          type,
          mode: 'special',
          limit: 20,
          ...(passageId ? { passageId } : {}),
        });
        window.location.assign(`/practice?group=${payload.group.id}`);
      } catch (caught) {
        setError(errorMessage(caught));
        setStarting(false);
      }
    },
    [],
  );

  const activeSubject = subjects.find((subject) => subject.id === sheetSubject) ?? null;

  return (
    <>
      <section aria-label="今日进度" className="rounded-card border border-line bg-white p-4">
        <div className="grid grid-cols-3 gap-2">
          <div className="flex flex-col gap-1">
            <span className="text-num font-semibold leading-none tabular-nums text-ink">
              {today ? attempted : '—'}
            </span>
            <span className="text-tiny text-ink-2">今日作答次数</span>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-num font-semibold leading-none tabular-nums text-ink">
              {today ? (today.attempted > 0 ? `${correctRate}%` : '—') : '—'}
            </span>
            <span className="text-tiny text-ink-2">正确率</span>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-num font-semibold leading-none tabular-nums text-ink">
              {today ? today.wrongPending : '—'}
            </span>
            <span className="text-tiny text-ink-2">待复习</span>
          </div>
        </div>
        {today ? null : (
          <p className="mt-2 text-tiny text-ink-2">统计暂时不可用，科目卡与继续练习不受影响</p>
        )}
      </section>

      <BottomSheet
        open={activeSubject !== null}
        onClose={closeSheet}
        title={activeSubject ? `${activeSubject.name} · 选择练什么` : '选择练什么'}
      >
        {activeSubject ? (
          <TopicSheet
            subject={activeSubject}
            busy={starting}
            error={error}
            onStart={(type, passageId) => void startGroup(activeSubject.id, type, passageId)}
          />
        ) : null}
      </BottomSheet>
    </>
  );
}

export default HomeDashboard;

/** 供 Astro 侧复用：正确率空态文案 */
export const homeAccuracyText = (stats: HomeStats): string =>
  stats.attempted > 0 ? percent(stats.accuracy) : '—';
