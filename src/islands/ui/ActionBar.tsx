/**
 * 底部固定操作条（唯一实现，PRD M2）。
 * 高 56px + 安全区；通栏；页面滚动时不动（global.css .fixed-bar）。
 */
import type { ReactNode } from 'react';

export interface ActionBarButton {
  label: string;
  onClick: () => void;
  loading?: boolean;
  disabled?: boolean;
}

export interface ActionBarProps {
  left?: ReactNode;
  center?: ReactNode;
  right?: ReactNode;
  /** 通栏主按钮（单主操作页面用） */
  primary?: ActionBarButton;
  variant?: 'practice' | 'exam' | 'single';
  /** 操作条内部容器宽度（与页面内容容器对齐，默认 max-w-page） */
  containerClassName?: string;
}

export function ActionBar({
  left,
  center,
  right,
  primary,
  variant = 'single',
  containerClassName = 'max-w-page',
}: ActionBarProps): JSX.Element {
  const isSingle = variant === 'single' || Boolean(primary);

  return (
    <div className="fixed-bar z-30">
      <div
        className={`mx-auto flex h-[56px] w-full items-center gap-2 px-4 ${containerClassName}`}
      >
        {isSingle && primary ? (
          <button
            type="button"
            onClick={primary.onClick}
            disabled={primary.disabled || primary.loading}
            className="flex h-[44px] w-full items-center justify-center rounded-control bg-brand text-body font-medium text-white transition-colors duration-press active:bg-brand-press disabled:bg-line disabled:text-ink-2"
          >
            {primary.loading ? '处理中…' : primary.label}
          </button>
        ) : (
          <>
            <div className="flex min-w-0 flex-1 items-center justify-start">{left}</div>
            <div className="flex shrink-0 items-center justify-center">{center}</div>
            <div className="flex min-w-0 flex-1 items-center justify-end">{right}</div>
          </>
        )}
      </div>
    </div>
  );
}

/** 操作条里的次级按钮（≥44px 命中区，透明背景） */
export function BarButton({
  label,
  onClick,
  disabled = false,
  active = false,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
}): JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={`flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control px-2 text-aux transition-colors duration-press ${
        disabled ? 'text-line' : active ? 'text-brand' : 'text-ink-2 active:bg-surface-2'
      }`}
    >
      {label}
    </button>
  );
}
