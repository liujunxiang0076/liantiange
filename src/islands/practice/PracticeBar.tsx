/**
 * 底部操作条（PRD M2 / Q13）：上一题 / 收藏 / 下一题；
 * 多选时中位换成「提交」主按钮（提交后恢复常规操作条）。
 */
import { ActionBar, BarButton } from '../ui/ActionBar.tsx';

export interface PracticeBarProps {
  /** 与页面内容容器对齐（默认 max-w-page） */
  containerClassName?: string;
  isFirst: boolean;
  isLast: boolean;
  favorited: boolean;
  favoriteBusy: boolean;
  /** 多选且未判分时显示「提交」 */
  needsSubmit: boolean;
  submitDisabled: boolean;
  submitting: boolean;
  finishing: boolean;
  onPrev: () => void;
  onNext: () => void;
  onToggleFavorite: () => void;
  onSubmit: () => void;
}

export function PracticeBar({
  containerClassName = 'max-w-page',
  isFirst,
  isLast,
  favorited,
  favoriteBusy,
  needsSubmit,
  submitDisabled,
  submitting,
  finishing,
  onPrev,
  onNext,
  onToggleFavorite,
  onSubmit,
}: PracticeBarProps): JSX.Element {
  const submitButton = (
    <button
      type="button"
      onClick={onSubmit}
      disabled={submitDisabled || submitting}
      className="flex h-[44px] min-w-[120px] items-center justify-center rounded-control bg-brand px-6 text-body font-medium text-white transition-colors duration-press active:bg-brand-press disabled:bg-line disabled:text-ink-2"
    >
      {submitting ? '判分中…' : '提交'}
    </button>
  );

  const nextLabel = isLast ? (finishing ? '正在出结果…' : '看结果') : '下一题';

  return (
    <ActionBar
      containerClassName={containerClassName}
      variant="practice"
      left={<BarButton label="上一题" onClick={onPrev} disabled={isFirst} />}
      center={
        needsSubmit ? (
          submitButton
        ) : (
          <BarButton
            label={favoriteBusy ? '…' : favorited ? '★ 已收藏' : '☆ 收藏'}
            onClick={onToggleFavorite}
            active={favorited}
            disabled={favoriteBusy}
          />
        )
      }
      right={
        <button
          type="button"
          onClick={onNext}
          disabled={finishing}
          className={`flex min-h-[44px] items-center justify-center rounded-control px-4 text-aux font-medium transition-colors duration-press ${
            isLast ? 'bg-brand text-white active:bg-brand-press' : 'text-brand active:bg-brand-soft'
          }`}
        >
          {nextLabel}
          <span aria-hidden="true" className="ml-1">
            →
          </span>
        </button>
      }
    />
  );
}
