/**
 * 题干 + 选项列表（PRD 5.3）。
 * 判断题/阅读判断题后端返回 options=[]，这里按 type 渲染「正确 / 错误」两行（提交 T/F），
 * 绝不出现「选项为空」的空白页。
 */
import type { QuestionDTO } from '../../shared/types.ts';
import { normalizeQuestionText } from '../../lib/format.ts';
import { OptionRow } from './OptionRow.tsx';
import type { OptionState } from './OptionRow.tsx';

export interface JudgeResultView {
  correct: boolean;
  answer: string[];
  explanation: string | null;
  source: string | null;
}

export interface QuestionCardProps {
  question: QuestionDTO;
  /** 当前选中（未判分时为草稿，判分后为已提交答案） */
  selected: string[];
  /** 判分结果；null 表示未判分 */
  result: JudgeResultView | null;
  onSelect: (key: string) => void;
}

const JUDGE_OPTIONS = [
  { key: 'T', text: '正确' },
  { key: 'F', text: '错误' },
];

export function QuestionCard({
  question,
  selected,
  result,
  onSelect,
}: QuestionCardProps): JSX.Element {
  const isJudge = question.type === 'judge' || question.type === 'reading_judge';
  const options = isJudge ? JUDGE_OPTIONS : question.options;
  const locked = result !== null;

  const stateOf = (key: string): OptionState => {
    if (result) {
      if (result.answer.includes(key)) return 'correct';
      if (selected.includes(key)) return 'wrong';
      return 'idle';
    }
    return selected.includes(key) ? 'selected' : 'idle';
  };

  return (
    <div className="rise-in">
      <p className="whitespace-pre-wrap break-words text-stem leading-[1.7] text-ink">{normalizeQuestionText(question.stem)}</p>

      <div className="mt-4 flex flex-col gap-2" role="group" aria-label="选项">
        {options.map((option) => (
          <OptionRow
            key={option.key}
            optionKey={option.key}
            text={normalizeQuestionText(option.text) || (option.key === 'T' ? '正确' : option.key === 'F' ? '错误' : '')}
            state={stateOf(option.key)}
            disabled={locked}
            onClick={() => onSelect(option.key)}
          />
        ))}
      </div>

      {question.type === 'multiple' && !locked ? (
        <p className="mt-2 text-tiny text-ink-2">多选题需全部选对才计分，选完点「提交」。</p>
      ) : null}
    </div>
  );
}
