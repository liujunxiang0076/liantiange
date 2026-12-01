/**
 * 解析区（PRD 5.3 / 红线段）：就地展开、150ms 淡入、不跳页不弹窗。
 * 视觉：去掉边框与圆角，浅底 + 左侧 2px 灰竖线（避免看起来像禁用输入框）。
 * 原件无解析 → 只显示「暂无解析」+ 来源文件名，不留空盒、不编造任何内容。
 */
import { normalizeQuestionText } from '../../lib/format.ts';

export interface ExplanationPanelProps {
  explanation: string | null;
  source: string | null;
}

export function ExplanationPanel({ explanation, source }: ExplanationPanelProps): JSX.Element {
  return (
    <section
      aria-label="解析"
      className="fade-in mt-4 border-l-2 border-line bg-surface-2 py-2 pl-4 pr-2"
    >
      <h3 className="text-aux font-medium text-ink-2">解析</h3>
      {explanation ? (
        <p className="mt-1 whitespace-pre-wrap break-words text-body leading-[1.7] text-ink">
          {normalizeQuestionText(explanation)}
        </p>
      ) : (
        <p className="mt-1 text-aux text-ink-2">
          暂无解析
          {source ? <span className="text-ink-2/80"> · 来源：{source}</span> : null}
        </p>
      )}
    </section>
  );
}
