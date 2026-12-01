/**
 * 开考确认卡（PRD 5.6 / 8.1）：科目、题数、总分、时长（可改）、及格线、试卷结构。
 * 点「开始考试」才计时（时间基准在服务端）。
 */
import { EXAM_DURATION_OPTIONS, EXAM_PRESETS } from '../../shared/constants.ts';
import type { SubjectId } from '../../shared/types.ts';

export interface ExamIntroCardProps {
  subjectId: SubjectId;
  durationMin: number;
  busy: boolean;
  error: string | null;
  onSubjectChange: (subjectId: SubjectId) => void;
  onDurationChange: (minutes: number) => void;
  onStart: () => void;
}

const SUBJECTS: Array<{ id: SubjectId; name: string }> = [
  { id: 'english4', name: '大学英语（4）' },
  { id: 'autocontrol', name: '自动控制原理' },
];

export function ExamIntroCard({
  subjectId,
  durationMin,
  busy,
  error,
  onSubjectChange,
  onDurationChange,
  onStart,
}: ExamIntroCardProps): JSX.Element {
  const preset = EXAM_PRESETS[subjectId];
  const sectionSummary = preset.sections.map(({ label, count }) => `${label} ${count} 题`).join('、');

  return (
    <section className="flex flex-col gap-6 py-4" aria-label="考试设置">
      <div className="flex flex-col gap-2">
        <h1 className="text-num font-semibold text-ink">模拟考试</h1>
        <p className="text-aux text-ink-2">
          本卷共 {preset.totalQuestions} 题，包括{sectionSummary}。
          {subjectId === 'english4' && '语法、翻译和找不同可在专项练习中作答。'}
          交卷后可查看成绩和答案。
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-tiny text-ink-2">选择科目</span>
        <div className="grid grid-cols-2 gap-2">
          {SUBJECTS.map((subject) => {
            const selected = subject.id === subjectId;
            return (
              <button
                key={subject.id}
                type="button"
                aria-pressed={selected}
                onClick={() => onSubjectChange(subject.id)}
                className={`flex min-h-[52px] items-center justify-center rounded-control border px-2 text-aux transition-colors duration-tap ${
                  selected
                    ? 'border-brand bg-brand-soft font-medium text-brand'
                    : 'border-line bg-white text-ink-2'
                }`}
              >
                {subject.name}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-tiny text-ink-2">时长（可改）</span>
        <div className="grid grid-cols-4 gap-2">
          {EXAM_DURATION_OPTIONS.map((minutes) => {
            const selected = minutes === durationMin;
            return (
              <button
                key={minutes}
                type="button"
                aria-pressed={selected}
                onClick={() => onDurationChange(minutes)}
                className={`flex h-[44px] items-center justify-center rounded-control border text-aux tabular-nums transition-colors duration-tap ${
                  selected ? 'border-brand bg-brand-soft text-brand' : 'border-line bg-white text-ink-2'
                }`}
              >
                {minutes} 分
              </button>
            );
          })}
        </div>
      </div>

      <div className="rounded-card border border-line bg-white">
        <div className="grid grid-cols-3 border-b border-line bg-surface-2 px-4 py-2 text-tiny text-ink-2">
          <span>结构</span>
          <span className="text-right">题数</span>
          <span className="text-right">分值</span>
        </div>
        {preset.sections.map((section) => (
          <div
            key={section.type}
            className="grid grid-cols-3 items-center border-b border-line px-4 py-2 text-aux last:border-b-0"
          >
            <span className="text-ink">{section.label}</span>
            <span className="text-right tabular-nums text-ink-2">{section.count}</span>
            <span className="text-right tabular-nums text-ink-2">
              {section.count}×{section.points}={section.subtotal}
            </span>
          </div>
        ))}
        <div className="flex items-center justify-between px-4 py-2 text-aux">
          <span className="text-ink-2">总分 / 及格线</span>
          <span className="tabular-nums text-ink">
            {preset.totalScore} / {preset.passLine}
          </span>
        </div>
      </div>

      {error ? <p className="text-aux text-wrong">{error}</p> : null}

      <button
        type="button"
        onClick={onStart}
        disabled={busy}
        className="flex h-[48px] w-full items-center justify-center rounded-control bg-brand text-body font-medium text-white transition-colors duration-press active:bg-brand-press disabled:opacity-70"
      >
        {busy ? '正在组卷…' : '开始考试'}
      </button>
    </section>
  );
}
