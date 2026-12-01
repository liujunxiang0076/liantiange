import { createContext, useContext, useState, type ReactNode } from 'react';
import { apiPost, errorMessage } from '../../lib/api.ts';
import { normalizeQuestionText } from '../../lib/format.ts';
import type { ExplanationData } from '../../shared/types.ts';

interface Generation {
  busy?: boolean;
  result?: ExplanationData;
  error?: string;
}

export const ExplanationContext = createContext<{
  enabled: boolean;
  byQuestion: Record<string, Generation>;
  generate: (id: string, force: boolean) => Promise<void>;
} | null>(null);

/** 同一页面切题或切换桌面/手机布局时，生成进度和结果始终跟随题号。 */
export function ExplanationProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const [byQuestion, setByQuestion] = useState<Record<string, Generation>>({});
  const update = (id: string, changes: Generation) =>
    setByQuestion((prev) => ({ ...prev, [id]: { ...prev[id], ...changes } }));
  async function generate(id: string, force: boolean) {
    if (byQuestion[id]?.busy) return;
    update(id, { busy: true, error: undefined });
    try {
      const result = await apiPost<ExplanationData>(`/api/questions/${encodeURIComponent(id)}/explain`, { force });
      update(id, { busy: false, result });
    } catch (error) {
      update(id, { busy: false, error: errorMessage(error) });
    }
  }
  return <ExplanationContext.Provider value={{ enabled, byQuestion, generate }}>{children}</ExplanationContext.Provider>;
}

export function ExplanationPanel({ questionId, explanation, aiGenerated, notes }: ExplanationData & { questionId: string }) {
  const context = useContext(ExplanationContext);
  const state = context?.byQuestion[questionId];
  const current = state?.result ?? { explanation, aiGenerated };
  const annotations = state?.result?.notes ?? notes;
  const answerChanged = (state?.result ? state.result.notes : notes)?.answerChanged;
  const hasExplanation = !!current.explanation;
  const actionText = hasExplanation ? '重新解析' : 'AI 生成解析';
  const busyText = hasExplanation ? '正在重新生成解析…' : '正在生成解析…';
  return (
    <section aria-label="解析" className="fade-in mt-2 border-l-2 border-line bg-surface-2 py-2 pl-4 pr-2">
      <h3 className="text-aux font-medium text-ink-2">解析</h3>
      <div aria-live="polite">
        {annotations?.manual && <p className="mt-1 text-aux text-ink">人工说明 · {annotations.manual}</p>}
        {answerChanged && <p className="mt-1 text-aux text-ink">待复核 · 此 AI 解析按旧标准答案生成。</p>}
        {annotations?.review && <p className="mt-1 text-aux text-ink">待复核 · {annotations.review}</p>}
        {current.explanation ? (
          <>
            {(current.aiGenerated || current.explanation !== annotations?.manual) && (
              <p className="mt-1 whitespace-pre-wrap break-words text-body leading-[1.7] text-ink">
                {normalizeQuestionText(current.explanation)}
              </p>
            )}
            {current.aiGenerated && <small className="text-tiny text-ink-2">AI 生成解析，仅供参考</small>}
          </>
        ) : (
          <p className="mt-1 text-aux text-ink-2">暂无解析</p>
        )}
        {state?.busy && <p role="status" className="mt-1 text-aux text-ink-2">大概需要半分钟，可以先做下一题。</p>}
        {context?.enabled && (
          <button type="button" disabled={state?.busy} className="block min-h-[44px] text-aux text-brand disabled:text-ink-2"
            onKeyDown={(event) => { if (event.key === 'Enter') event.stopPropagation(); }}
            onClick={() => void context.generate(questionId, hasExplanation)}>
            {state?.busy ? busyText : actionText}
          </button>
        )}
        {state?.error && <p className="text-aux text-wrong">{state.error}</p>}
      </div>
    </section>
  );
}
