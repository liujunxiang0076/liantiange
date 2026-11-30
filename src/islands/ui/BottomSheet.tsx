/**
 * 底部抽屉（唯一实现，PRD M1 / ARCHITECTURE 7.5）。
 * 职责：44px 抓手 + 遮罩点击关闭 + Esc + 滚动锁 + role=dialog/aria-modal + 焦点移入归还
 *       + translateY 动画（.sheet-panel，reduced-motion 自动降级）+ 内容区独立滚动 + 底部安全区
 */
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

export interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  /** 抽屉高度：默认 min(60dvh, 内容高) */
  height?: 'auto' | '60dvh' | '70dvh' | '80dvh';
  footer?: ReactNode;
  children: ReactNode;
}

const HEIGHT_STYLE: Record<NonNullable<BottomSheetProps['height']>, string> = {
  auto: 'auto',
  '60dvh': '60dvh',
  '70dvh': '70dvh',
  '80dvh': '80dvh',
};

export function BottomSheet({
  open,
  onClose,
  title,
  height = '60dvh',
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

  const isAuto = height === 'auto';

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" role="presentation">
      <button
        type="button"
        aria-label="关闭"
        onClick={onClose}
        className="absolute inset-0 h-full w-full cursor-default bg-ink/40"
        tabIndex={-1}
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title ?? '更多操作'}
        className="sheet-panel relative flex w-full max-w-page flex-col rounded-t-card bg-white outline-none"
        style={{
          maxHeight: '85dvh',
          height: isAuto ? undefined : HEIGHT_STYLE[height],
          paddingBottom: 'var(--safe-b)',
        }}
      >
        <div className="flex h-[44px] shrink-0 items-center justify-between border-b border-line px-4">
          <span className="text-aux text-ink-2">{title}</span>
          <button
            type="button"
            onClick={onClose}
            className="-mr-2 flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control text-aux text-ink-2 active:bg-surface-2"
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
