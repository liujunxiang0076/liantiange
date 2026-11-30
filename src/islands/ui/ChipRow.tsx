/**
 * 可横向滚动的筛选 chip 行（PRD 5.5：只滚筛选，不滚页面；chip 高 36、字号 13）。
 */
export interface ChipOption {
  value: string;
  label: string;
}

export interface ChipRowProps {
  options: ReadonlyArray<ChipOption>;
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
}

export function ChipRow({ options, value, onChange, ariaLabel }: ChipRowProps): JSX.Element {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="-mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            className={`flex h-[36px] shrink-0 snap-start items-center justify-center whitespace-nowrap rounded-full border px-4 text-aux transition-colors duration-tap ${
              selected
                ? 'border-brand bg-brand-soft text-brand'
                : 'border-line bg-white text-ink-2'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
