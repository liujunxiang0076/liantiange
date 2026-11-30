/**
 * 近 14 天练习量柱状图（PRD 5.7）：
 * 14 个等宽槽位（空日给 2px 浅灰基座，视觉上能看出「有 14 天」）、
 * 首/中/末三个日期标签、tap 显示当日题数、只用主色一色、无 hover 依赖。
 */
import { useState } from 'react';
import type { DailyPoint } from '../shared/types.ts';
import { shortDate } from '../lib/format.ts';

export interface DailyBarsProps {
  daily: DailyPoint[];
}

function label(isoDate: string): string {
  return shortDate(`${isoDate}T00:00:00.000Z`).replace('-', '/');
}

export function DailyBars({ daily }: DailyBarsProps): JSX.Element {
  const [selected, setSelected] = useState<number | null>(null);
  const max = Math.max(1, ...daily.map((point) => point.attempted));
  const current = selected !== null ? daily[selected] : null;
  const first = daily[0];
  const middle = daily[Math.floor(daily.length / 2)];
  const last = daily[daily.length - 1];

  return (
    <section className="flex flex-col gap-2" aria-label="近 14 天练习量">
      <div className="flex items-baseline justify-between">
        <h2 className="text-aux font-medium text-ink">近 14 天</h2>
        <p className="text-tiny text-ink-2" aria-live="polite">
          {current ? `${label(current.date)} · ${current.attempted} 题 / 正确 ${current.correct}` : '点柱子看当天题数'}
        </p>
      </div>

      <div className="rounded-card border border-line bg-white p-4">
        <div className="flex h-[80px] items-end gap-[2px] md:h-[120px]" role="group">
          {daily.map((point, index) => {
            const hasValue = point.attempted > 0;
            const ratio = hasValue ? Math.max(0.06, point.attempted / max) : 0;
            const active = selected === index;
            return (
              <button
                key={point.date}
                type="button"
                onClick={() => setSelected(active ? null : index)}
                aria-pressed={active}
                aria-label={`${label(point.date)} 练习 ${point.attempted} 题`}
                className="flex h-full flex-1 flex-col justify-end"
              >
                {hasValue ? (
                  <span
                    className={`w-full rounded-[2px] bg-brand transition-[height] duration-count ease-out ${
                      active ? 'opacity-100' : 'opacity-80'
                    }`}
                    style={{ height: `${Math.round(ratio * 100)}%`, minHeight: '8px' }}
                  />
                ) : (
                  <span className="h-[2px] w-full rounded-full bg-line" />
                )}
              </button>
            );
          })}
        </div>

        {first && middle && last ? (
          <div className="mt-2 flex justify-between text-tiny tabular-nums text-ink-2">
            <span>{label(first.date)}</span>
            <span>{label(middle.date)}</span>
            <span>{label(last.date)}</span>
          </div>
        ) : null}
      </div>
    </section>
  );
}

export default DailyBars;
