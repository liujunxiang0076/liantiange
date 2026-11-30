/**
 * 顶部进度（sticky）：题号/篇号 + 进度条 + 篇章内进度 + 答题卡入口。
 * A6：进度条宽度过渡 240ms；sticky 时贴住 AppHeader 下方并避开安全区。
 */
import { ProgressBar } from '../ui/ProgressBar.tsx';

export interface ProgressHeaderProps {
  /** 0 基当前下标 */
  index: number;
  total: number;
  /** 主标签：散题为「第 X / N 题」，篇章题为「第 X / N 篇」（避免与「第 k/10 空」重复计数） */
  topLabel: string;
  /** 篇章题时的「篇章名 · 第 X / 10 空」 */
  sectionLabel: string | null;
  onOpenSheet: () => void;
}

export function ProgressHeader({
  index,
  total,
  topLabel,
  sectionLabel,
  onOpenSheet,
}: ProgressHeaderProps): JSX.Element {
  const current = Math.min(index + 1, total);
  return (
    <div
      className="sticky z-20 -mx-4 border-b border-line bg-white/95 px-4 pt-2 pb-2 backdrop-blur"
      style={{ top: 'calc(52px + var(--safe-t))' }}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 flex-1 truncate text-aux text-ink-2">
          <span className="font-medium text-ink">{topLabel}</span>
          {sectionLabel ? <span className="ml-2 text-ink-2">{sectionLabel}</span> : null}
        </p>
        <button
          type="button"
          onClick={onOpenSheet}
          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control px-2 text-aux text-brand active:bg-brand-soft"
        >
          答题卡
        </button>
      </div>
      <div className="mt-1">
        <ProgressBar
          ratio={total > 0 ? current / total : 0}
          label={`进度 ${total > 0 ? current : 0}/${total}`}
        />
      </div>
    </div>
  );
}
