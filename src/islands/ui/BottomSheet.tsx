/**
 * 底部抽屉（唯一实现，PRD M1 / ARCHITECTURE 7.5）。
 * 三件套：① 44px 抓手（36×4 圆角条）② 遮罩 40% 黑 + 点击关闭 ③ 高度自适应（max 80dvh，内容少就矮）
 * 另含：Esc 关闭、滚动锁、role=dialog/aria-modal、焦点移入归还、底部安全区、
 * translateY 入场（.sheet-panel，reduced-motion 自动降级）。
 */
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

export interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  /** 最高高度，默认 80dvh；内容少时自动变矮 */
  maxHeight?: '60dvh' | '70dvh' | '80dvh';
  /** 固定高度（极少用；默认不固定） */
  height?: string;
  footer?: ReactNode;
  children: ReactNode;
}

export function BottomSheet({
  open,
  onClose,
  title,
  maxHeight = '80dvh',
  height,
  footer,
  children,
}: BottomSheetProps): JSX.Element | null {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const openerRef = useRef<Element | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    openerRef.current = typeof document === 'undefined' ? null : document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const timer = window.setTimeout(() => panelRef.current?.focus(), 0);
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
      window.clearTimeout(timer);
      const opener = openerRef.current;
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" role="presentation">
      {/* 遮罩：40% 黑，随面板一起淡入；点击关闭 */}
      <div
        className="fade-in absolute inset-0 bg-[#0A0A0C]/40"
        onClick={onClose}
        aria-hidden="true"
      />

      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title ?? '更多操作'}
        className="sheet-panel relative flex w-full max-w-page flex-col rounded-t-card bg-white outline-none"
        style={{ maxHeight, height, paddingBottom: 'var(--safe-b)' }}
      >
        {/* 抓手：整条 44px 命中区，点它也能关 */}
        <button
          type="button"
          onClick={onClose}
          aria-label="收起"
          className="flex h-[44px] w-full shrink-0 items-center justify-center"
        >
          <span className="h-[4px] w-[36px] rounded-full bg-line" aria-hidden="true" />
        </button>

        <div className="flex shrink-0 items-center justify-between border-b border-line px-4 pb-2">
          <span className="truncate text-aux text-ink-2">{title}</span>
          <button
            type="button"
            onClick={onClose}
            className="-mr-2 flex min-h-[36px] min-w-[44px] items-center justify-center rounded-control px-2 text-tiny text-ink-2 active:bg-surface-2"
          >
            关闭
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">{children}</div>
        {footer ? <div className="shrink-0 border-t border-line p-4">{footer}</div> : null}
      </div>
    </div>
  );
}
