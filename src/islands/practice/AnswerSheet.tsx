/**
 * 答题卡（网格 + 按篇章分组，PRD 5.3 / M1）：
 *   已判题按正误着色，当前题另加外圈；单元 ≥44px。
 * 同时用于移动端抽屉（BottomSheet 内容）与桌面端右栏（内联）。
 */
import type { PracticeGroupDetail } from '../../shared/types.ts';

export interface AnswerSheetSection {
  key: string;
  title: string;
  /** 该组内的题目下标（0 基） */
  indexes: number[];
}

export interface AnswerSheetProps {
  sections: AnswerSheetSection[];
  index: number;
  results: PracticeGroupDetail['results'];
  questionIds: string[];
  onPick: (index: number) => void;
}

export function AnswerSheet({
  sections,
  index,
  results,
  questionIds,
  onPick,
}: AnswerSheetProps): JSX.Element {
  return (
    <div className="flex flex-col gap-4">
      {sections.map((section) => (
        <div key={section.key} className="flex flex-col gap-2">
          {section.title ? (
            <p className="truncate text-tiny text-ink-2">{section.title}</p>
          ) : null}
          <div className="grid grid-cols-5 gap-2 md:grid-cols-3">
            {section.indexes.map((itemIndex) => {
              const questionId = questionIds[itemIndex] ?? '';
              const result = results[questionId];
              const state = result ? (result.correct ? '答对' : '答错') : '未作答';
              const color = result
                ? (result.correct ? 'border-correct-line bg-correct-soft text-correct' : 'border-wrong-line bg-wrong-soft text-wrong')
                : 'border-line bg-white text-ink-2';
              const current = itemIndex === index;
              return (
                <button
                  key={questionId || itemIndex}
                  type="button"
                  onClick={() => onPick(itemIndex)}
                  aria-current={current ? 'step' : undefined}
                  aria-label={`第 ${itemIndex + 1} 题，${state}`}
                  className={`flex h-[44px] w-full items-center justify-center gap-1 rounded-control border text-aux tabular-nums transition-colors duration-tap ${color} ${current ? 'ring-2 ring-brand ring-offset-1' : ''}`}
                >
                  {itemIndex + 1}
                  {result && <span aria-hidden="true">{result.correct ? '✓' : '×'}</span>}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
