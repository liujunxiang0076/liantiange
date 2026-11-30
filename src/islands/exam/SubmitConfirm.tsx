/**
 * 交卷二次确认（PRD 5.6 / 8.2）：必须写明「还有 N 题未答」；已答 0 题时额外提示。
 */
import { BottomSheet } from '../ui/BottomSheet.tsx';

export interface SubmitConfirmProps {
  open: boolean;
  unanswered: number;
  answered: number;
  total: number;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function SubmitConfirm({
  open,
  unanswered,
  answered,
  total,
  busy,
  onCancel,
  onConfirm,
}: SubmitConfirmProps): JSX.Element {
  return (
    <BottomSheet open={open} onClose={onCancel} title="交卷确认" height="auto">
      <div className="flex flex-col gap-2 pb-2">
        <p className="text-body text-ink">
          还有 <span className="font-semibold tabular-nums text-wrong">{unanswered}</span> 题未答
        </p>
        <p className="text-aux text-ink-2">
          已答 {answered} / {total} 题。交卷后统一判分，不能修改答案。
        </p>
        {answered === 0 ? <p className="text-aux text-wrong">你还没有作答</p> : null}

        <div className="mt-6 flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="flex h-[44px] flex-1 items-center justify-center rounded-control border border-line bg-white text-aux text-ink-2 active:bg-surface-2"
          >
            继续答题
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className="flex h-[44px] flex-[1.4] items-center justify-center rounded-control bg-brand text-body font-medium text-white active:bg-brand-press disabled:opacity-70"
          >
            {busy ? '正在交卷…' : '确认交卷'}
          </button>
        </div>
      </div>
    </BottomSheet>
  );
}
