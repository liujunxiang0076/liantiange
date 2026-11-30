/**
 * 判分结论行（PRD A3）：整行色块 + 图标 + 文案，aria-live=polite 播报。
 * 绿色 #16A34A / 红色 #DC2626 为唯一强信号，不允许只用灰色暗示。
 */
import { answerText } from '../../lib/format.ts';

export interface FeedbackPanelProps {
  correct: boolean;
  rightAnswer: string[];
  userAnswer: string[];
}

export function FeedbackPanel({
  correct,
  rightAnswer,
  userAnswer,
}: FeedbackPanelProps): JSX.Element {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`mt-4 flex items-center gap-2 rounded-control border px-4 py-2 text-aux ${
        correct
          ? 'border-correct-line bg-correct-soft text-correct'
          : 'border-wrong-line bg-wrong-soft text-wrong'
      }`}
    >
      <span aria-hidden="true" className="text-body font-semibold">
        {correct ? '✓' : '✕'}
      </span>
      <span className="font-medium">{correct ? '回答正确' : '回答错误'}</span>
      {correct ? null : (
        <span className="min-w-0 flex-1 truncate text-ink">
          正确答案：{answerText(rightAnswer)}
          <span className="text-ink-2">（你的答案：{answerText(userAnswer)}）</span>
        </span>
      )}
    </div>
  );
}
