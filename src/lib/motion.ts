/**
 * 动效：JS 侧唯一读取点。
 * CSS 侧由 global.css 的 --dur-* 变量在 prefers-reduced-motion 下统一归零。
 */
import { useEffect, useRef, useState } from 'react';

export const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * 数字 count-up（A9）：只播一次，reduced-motion 下直接跳终值。
 * 返回当前显示值。
 */
export function useCountUp(target: number, durationMs = 400, play = true): number {
  const [value, setValue] = useState(target);
  const playedRef = useRef(false);

  useEffect(() => {
    if (!play) {
      setValue(target);
      return;
    }
    if (playedRef.current) {
      setValue(target);
      return;
    }
    playedRef.current = true;

    if (prefersReducedMotion() || durationMs <= 0) {
      setValue(target);
      return;
    }

    let frame = 0;
    const start = performance.now();
    const from = 0;
    const tick = (now: number): void => {
      const progress = Math.min(1, (now - start) / durationMs);
      const eased = 1 - (1 - progress) * (1 - progress);
      setValue(Math.round(from + (target - from) * eased));
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, durationMs, play]);

  return value;
}
