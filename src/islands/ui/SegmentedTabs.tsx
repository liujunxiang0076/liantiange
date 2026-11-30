/**
 * 分段控件（44px 高，PRD 5.5 错题/收藏 tab）。
 */
export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  badge?: number;
}

export interface SegmentedTabsProps<T extends string> {
  options: ReadonlyArray<SegmentOption<T>>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
}

export function SegmentedTabs<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: SegmentedTabsProps<T>): JSX.Element {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="flex h-[44px] w-full items-center rounded-control border border-line bg-surface-2 p-1"
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(option.value)}
            className={`flex h-[36px] flex-1 items-center justify-center gap-1 rounded-[4px] text-aux transition-colors duration-tap ${
              selected ? 'bg-white font-medium text-ink shadow-soft' : 'text-ink-2'
            }`}
          >
            {option.label}
            {typeof option.badge === 'number' ? (
              <span className="tabular-nums text-tiny text-ink-2">{option.badge}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
