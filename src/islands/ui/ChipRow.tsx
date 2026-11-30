/**
 * 可横向滚动的筛选 chip 行（PRD 5.5：只滚筛选，不滚页面；chip 高 36、字号 13）。
 *
 * `bleed`：默认 true，用 `-mx-4 px-4` 让 chip 行在带 padding 的容器里贴边滚动（首页/筛选
 * 整行场景）。当 chip 行与右侧固定元素（如状态筛选）并排时，负边距会向右溢出 16px 压到
 * 邻居身上，此时必须传 `bleed={false}`。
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
  bleed?: boolean;
}

export function ChipRow({
  options,
  value,
  onChange,
  ariaLabel,
  bleed = true,
}: ChipRowProps): JSX.Element {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`${
        bleed ? '-mx-4 px-4' : ''
      } flex snap-x gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden`}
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
