/**
 * 考试答题卡（PRD 5.6）：已答填充 / 未答描边 / 标记带小点；单元 ≥44px，网格 6–7 列。
 */
import type { QuestionDTO } from '../../shared/types.ts';

export interface ExamSheetProps {
  questions: QuestionDTO[];
  answers: Record<string, string[]>;
  marks: Set<string>;
  index: number;
  onPick: (index: number) => void;
}

export function ExamSheet({ questions, answers, marks, index, onPick }: ExamSheetProps): JSX.Element {
  return (
    <div className="grid grid-cols-5 gap-2 md:grid-cols-3">
      {questions.map((question, itemIndex) => {
        const answered = (answers[question.id] ?? []).length > 0;
        const marked = marks.has(question.id);
        const current = itemIndex === index;
        return (
          <button
            key={question.id}
            type="button"
            onClick={() => onPick(itemIndex)}
            aria-current={current ? 'step' : undefined}
            aria-label={`第 ${itemIndex + 1} 题${answered ? '，已答' : '，未答'}${marked ? '，已标记' : ''}`}
            className={`relative flex h-[44px] w-full items-center justify-center rounded-control border text-aux tabular-nums transition-colors duration-tap ${
              answered ? 'border-brand bg-brand-soft text-brand' : 'border-line bg-white text-ink-2'
            } ${current ? 'ring-2 ring-brand ring-offset-1' : ''}`}
          >
            {itemIndex + 1}
            {marked ? (
              <span
                aria-hidden="true"
                className="absolute right-1 top-1 h-[4px] w-[4px] rounded-full bg-wrong"
              />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
