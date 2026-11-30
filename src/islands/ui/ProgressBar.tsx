/**
 * 进度条（A6：宽度过渡 240ms ease-out）。
 * 填充条带 min-width，避免 1/140 时渲染成一个 1px「脏点」；0 时不渲染填充。
 */
export interface ProgressBarProps {
  /** 0–1 */
  ratio: number;
  label?: string;
  /** 填充条最小宽度（px），默认 6 */
  minFill?: number;
}

export function ProgressBar({ ratio, label, minFill = 6 }: ProgressBarProps): JSX.Element {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  const percent = clamped * 100;
  return (
    <div
      className="h-1 w-full overflow-hidden rounded-full bg-surface-2"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(percent)}
      aria-label={label ?? '进度'}
    >
      {clamped > 0 ? (
        <div
          className="h-full rounded-full bg-brand transition-[width] duration-[240ms] ease-out"
          style={{ width: `max(${minFill}px, ${percent}%)` }}
        />
      ) : null}
    </div>
  );
}
