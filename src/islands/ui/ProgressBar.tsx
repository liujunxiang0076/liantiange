/**
 * 进度条（A6：宽度过渡 240ms ease-out）。
 */
export interface ProgressBarProps {
  /** 0–1 */
  ratio: number;
  label?: string;
  thin?: boolean;
}

export function ProgressBar({ ratio, label, thin = false }: ProgressBarProps): JSX.Element {
  const percent = Math.max(0, Math.min(100, Math.round(ratio * 100)));
  return (
    <div
      className={`w-full overflow-hidden rounded-full bg-surface-2 ${thin ? 'h-1' : 'h-1'}`}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-label={label ?? '进度'}
    >
      <div
        className="h-full rounded-full bg-brand transition-[width] duration-[240ms] ease-out"
        style={{ width: `${percent}%` }}
      />
    </div>
  );
}
