/**
 * 专项选择（抽屉内容，PRD Q5 / 5.2）：按题型练 + 按篇章练。
 *
 * 关键约束：**必须显式带 type 或 passageId** 再建组，
 * 不允许「全科随机」（混题型会退化成平铺取 N 题，可能拿到半篇）。
 */
import type { PassageSummary, QuestionType, SubjectWithCounts } from '../shared/types.ts';
import { TYPE_META } from '../shared/constants.ts';

export interface TopicSheetProps {
  subject: SubjectWithCounts;
  busy: boolean;
  error: string | null;
  onStart: (type: QuestionType, passageId: string | null) => void;
}

export function TopicSheet({ subject, busy, error, onStart }: TopicSheetProps): JSX.Element {
  const passagesByType = new Map<QuestionType, PassageSummary[]>();
  for (const passage of subject.passages) {
    const list = passagesByType.get(passage.type as QuestionType) ?? [];
    list.push(passage);
    passagesByType.set(passage.type as QuestionType, list);
  }

  return (
    <div className="flex flex-col gap-6">
      <p className="text-aux text-ink-2">
        {subject.questionCount} 题 · 已练 {subject.attemptedCount} 题。选一个题型开始，练 20 题为一组。
      </p>

      {subject.byType.map((row) => {
        const passages = passagesByType.get(row.type) ?? [];
        return (
          <section key={row.type} className="flex flex-col gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => onStart(row.type, null)}
              className="flex min-h-[52px] items-center justify-between rounded-control border border-line px-4 text-left transition-colors duration-tap active:bg-surface-2 disabled:opacity-60"
            >
              <span className="text-body font-medium text-ink">{row.label}</span>
              <span className="text-aux tabular-nums text-ink-2">
                {row.total} 题{row.attempted > 0 ? ` · 已练 ${row.attempted}` : ''}
              </span>
            </button>

            {passages.length > 0 ? (
              <ul className="flex flex-col divide-y divide-line rounded-control border border-line">
                {passages.map((passage) => (
                  <li key={passage.id}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onStart(row.type, passage.id)}
                      className="flex min-h-[48px] w-full items-center justify-between gap-2 px-4 text-left active:bg-surface-2 disabled:opacity-60"
                    >
                      <span className="truncate text-aux text-ink">{passage.title}</span>
                      <span className="shrink-0 text-tiny tabular-nums text-ink-2">
                        {passage.questionCount} 题
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}

            {passages.length > 0 ? (
              <p className="text-tiny text-ink-2">
                点标题可整组练该篇章（{TYPE_META[row.type].label}题按篇成组，不会拆半篇）
              </p>
            ) : null}
          </section>
        );
      })}

      {error ? <p className="text-aux text-wrong">{error}</p> : null}
      {busy ? <p className="text-aux text-ink-2">正在组题…</p> : null}
    </div>
  );
}
