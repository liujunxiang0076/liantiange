/**
 * 近 14 天练习量柱状图（PRD 5.7）：只用主色一色；移动端 tap 显示当日题数，不依赖 hover。
 */
import { useState } from 'react';
import type { DailyPoint } from '../shared/types.ts';

export interface DailyBarsProps {
  daily: DailyPoint[];
}

export function DailyBars({ daily }: DailyBarsProps): JSX.Element {
  const [selected, setSelected] = useState<number | null>(null);
  const max = Math.max(1, ...daily.map((point) => point.attempted));
  const current = selected !== null ? daily[selected] : null;

  return (
    <section className="flex flex-col gap-2" aria-label="近 14 天练习量">
      <h2 className="text-aux font-medium text-ink">近 14 天</h2>
      <div className="rounded-card border border-line bg-white p-4">
        <div className="flex h-[80px] items-end gap-1 md:h-[120px]" role="group">
          {daily.map((point, index) => {
            const ratio = point.attempted / max;
            const active = selected === index;
            return (
              <button
                key={point.date}
                type="button"
                onClick={() => setSelected(active ? null : index)}
                aria-pressed={active}
                aria-label={`${point.date} 练习 ${point.attempted} 题`}
                className="flex h-full flex-1 flex-col justify-end rounded-[2px]"
              >
                <span
                  className={`w-full rounded-[2px] transition-[height] duration-count ease-out ${
                    point.attempted > 0 ? 'bg-brand' : 'bg-surface-2'
                  } ${active ? 'opacity-100' : point.attempted > 0 ? 'opacity-90' : 'opacity-100'}`}
                  style={{ height: `${Math.max(4, Math.round(ratio * 100))}%` }}
                />
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-tiny text-ink-2" aria-live="polite">
          {current ? `${current.date} · ${current.attempted} 题（正确 ${current.correct}）` : '点柱子看当天题数'}
        </p>
      </div>
    </section>
  );
}

export default DailyBars;
