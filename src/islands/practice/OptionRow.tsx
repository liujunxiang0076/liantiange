/**
 * 单选项行（PRD A1/A2/A3）：整行可点、高 ≥48px、五态（idle/pressed/selected/correct/wrong）。
 * 判分后整行变色 + 图标，不只靠颜色区分（图标 + 文案）。
 */
export type OptionState = 'idle' | 'selected' | 'correct' | 'wrong';

export interface OptionRowProps {
  optionKey: string;
  text: string;
  state: OptionState;
  disabled: boolean;
  onClick: () => void;
}

const STATE_CLASS: Record<OptionState, string> = {
  idle: 'border-line bg-white text-ink active:bg-surface-2',
  selected: 'border-brand bg-brand-soft text-ink',
  correct: 'border-correct-line bg-correct-soft text-ink',
  wrong: 'border-wrong-line bg-wrong-soft text-ink',
};

const KEY_CLASS: Record<OptionState, string> = {
  idle: 'border-line bg-white text-ink-2',
  selected: 'border-brand bg-white text-brand',
  correct: 'border-correct bg-correct text-white',
  wrong: 'border-wrong bg-wrong text-white',
};

export function OptionRow({
  optionKey,
  text,
  state,
  disabled,
  onClick,
}: OptionRowProps): JSX.Element {
  const isJudge = optionKey === 'T' || optionKey === 'F';
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={state === 'selected'}
      aria-disabled={disabled}
      className={`flex min-h-[48px] w-full items-center gap-4 rounded-control border px-4 py-2 text-left transition-colors duration-color disabled:cursor-default ${STATE_CLASS[state]}`}
    >
      <span
        className={`flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-[4px] border text-tiny font-medium ${KEY_CLASS[state]}`}
        aria-hidden="true"
      >
        {isJudge ? (optionKey === 'T' ? '✓' : '✕') : optionKey}
      </span>
      <span className="min-w-0 flex-1 text-body leading-[1.7]">{text}</span>
      {state === 'correct' ? (
        <span className="shrink-0 text-aux font-medium text-correct" aria-label="正确答案">
          ✓
        </span>
      ) : null}
      {state === 'wrong' ? (
        <span className="shrink-0 text-aux font-medium text-wrong" aria-label="你的选择错误">
          ✕
        </span>
      ) : null}
    </button>
  );
}
