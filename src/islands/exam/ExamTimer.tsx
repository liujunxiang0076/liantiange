/**
 * 倒计时（PRD 5.6 / A13）：以服务端 expiresAt 为唯一基准，本地时钟只用于展示。
 * 最后 5 分钟数字转红（150ms 颜色过渡），不闪烁、不整屏铺红。
 */
import { useEffect, useRef, useState } from 'react';
import { mmss } from '../../lib/format.ts';

export interface ExamTimerProps {
  expiresAt: string;
  answered: number;
  total: number;
  saveStatus?: string | null;
  onExpire: () => void;
}

const WARN_SECONDS = 5 * 60;

export function ExamTimer({ expiresAt, answered, total, saveStatus, onExpire }: ExamTimerProps): JSX.Element {
  const [remaining, setRemaining] = useState(() =>
    Math.max(0, Math.ceil((Date.parse(expiresAt) - Date.now()) / 1000)),
  );
  const firedDeadline = useRef<string | null>(null);

  useEffect(() => {
    const tick = (): void => {
      const next = Math.max(0, Math.ceil((Date.parse(expiresAt) - Date.now()) / 1000));
      setRemaining(next);
      if (next <= 0 && firedDeadline.current !== expiresAt) {
        firedDeadline.current = expiresAt;
        onExpire();
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt, onExpire]);

  const warning = remaining <= WARN_SECONDS;

  return (
    <div
      className="sticky z-20 -mx-4 flex items-center justify-between border-b border-line bg-white/95 px-4 py-2 backdrop-blur"
      style={{ top: 'calc(52px + var(--safe-t))' }}
    >
      <p className="text-aux text-ink-2">
        已答 <span className="tabular-nums text-ink">{answered}</span> / {total}
        <span role="status" className="ml-2 text-tiny">{saveStatus}</span>
        <span className="ml-2 text-tiny">离开页面后仍会计时</span>
      </p>
      <p
        className={`text-body font-semibold tabular-nums transition-colors duration-color ${
          warning ? 'text-wrong' : 'text-ink'
        }`}
        role="timer"
        aria-live="off"
      >
        {mmss(remaining)}
      </p>
    </div>
  );
}
