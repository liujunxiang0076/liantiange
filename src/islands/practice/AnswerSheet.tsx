/**
 * 答题卡（网格 + 按篇章分组，PRD 5.3 / M1）：
 *   已答填充（主色浅底）/ 未答描边 / 当前题描边加粗；单元 ≥44px。
 * 同时用于移动端抽屉（BottomSheet 内容）与桌面端右栏（内联）。
 */
export interface AnswerSheetSection {
  key: string;
  title: string;
  /** 该组内的题目下标（0 基） */
  indexes: number[];
}

export interface AnswerSheetProps {
  sections: AnswerSheetSection[];
  index: number;
  answeredIds: Set<string>;
  questionIds: string[];
  onPick: (index: number) => void;
}

export function AnswerSheet({
  sections,
  index,
  answeredIds,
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
              const answered = answeredIds.has(questionId);
              const current = itemIndex === index;
              return (
                <button
                  key={questionId || itemIndex}
                  type="button"
                  onClick={() => onPick(itemIndex)}
                  aria-current={current ? 'step' : undefined}
                  aria-label={`第 ${itemIndex + 1} 题${answered ? '，已作答' : '，未作答'}`}
                  className={`flex h-[44px] w-full items-center justify-center rounded-control border text-aux tabular-nums transition-colors duration-tap ${
                    answered
                      ? 'border-brand bg-brand-soft text-brand'
                      : 'border-line bg-white text-ink-2'
                  } ${current ? 'ring-2 ring-brand ring-offset-1' : ''}`}
                >
                  {itemIndex + 1}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
