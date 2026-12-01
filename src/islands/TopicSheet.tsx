/**
 * 首页和练习页共用的专项选择器：可按题型或整篇开练，也可回到未完成组。
 */
import { useEffect, useRef, useState } from 'react';
import type { PassageSummary, PracticeGroupDTO, QuestionType, SubjectWithCounts } from '../shared/types.ts';
import { TYPE_META } from '../shared/constants.ts';
import { api, errorMessage } from '../lib/api.ts';
import { dateTime } from '../lib/format.ts';

export interface TopicSheetProps {
  subject: SubjectWithCounts;
  groups: PracticeGroupDTO[];
  compact?: boolean;
  currentGroup?: PracticeGroupDTO;
  disabled?: boolean;
}

const MODE_LABELS = {
  wrong: '错题重练', favorite: '收藏练习', random: '随机练习', sequential: '顺序练习', special: '专项练习',
};

export function TopicSheet({ subject, groups, compact, currentGroup, disabled }: TopicSheetProps): JSX.Element {
  const request = useRef<AbortController | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const busy = starting !== null || disabled;
  const resumable = groups.filter((group) =>
    (group.subjectId === null || group.subjectId === subject.id) && group.id !== currentGroup?.id);
  const passagesByType = new Map<QuestionType, PassageSummary[]>();
  for (const passage of subject.passages) {
    const list = passagesByType.get(passage.type as QuestionType) ?? [];
    list.push(passage);
    passagesByType.set(passage.type as QuestionType, list);
  }

  useEffect(() => () => request.current?.abort(), []);

  async function start(type: QuestionType, passageId?: string) {
    if (busy || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const key = passageId ?? type;
    setStarting(key);
    setFailure(null);
    try {
      const { group } = await api<{ group: PracticeGroupDTO }>('/api/practice/groups', {
        method: 'POST',
        json: { subjectId: subject.id, type, mode: 'special', passageId },
        signal: controller.signal,
      });
      if (!controller.signal.aborted) window.location.assign(`/practice?group=${group.id}`);
    } catch (error) {
      if (controller.signal.aborted) return;
      setFailure({ key, message: errorMessage(error) });
      setStarting(null);
    } finally {
      request.current = null;
    }
  }

  function errorFor(key: string) {
    return failure?.key === key ? <p role="alert" className="text-aux text-wrong">{failure.message}</p> : null;
  }

  return (
    <div className={compact ? 'flex flex-col gap-2' : 'flex flex-col gap-6'}>
      {resumable.length > 0 && (
        <details open={resumable.length <= 3}>
          <summary className="cursor-pointer py-2 text-aux text-ink-2">继续未完成的练习（{resumable.length}）</summary>
          {resumable.map((group) => {
            const passage = subject.passages.find((item) => item.id === group.passageId);
            const label = passage?.title ?? (group.type ? TYPE_META[group.type].label : MODE_LABELS[group.mode]);
            return (
              <a
                key={group.id}
                href={`/practice?group=${group.id}`}
                className="flex min-h-[44px] flex-wrap items-center justify-between gap-x-2 rounded-control px-2 text-aux text-brand hover:bg-brand-soft"
              >
                <span>{group.subjectId === null && '全部科目 · '}{label} · 已答 {group.answered}/{group.total}</span>
                <time dateTime={group.updatedAt} className="text-tiny text-ink-2">{dateTime(group.updatedAt)}</time>
              </a>
            );
          })}
        </details>
      )}
      {!compact && (
        <p className="text-aux text-ink-2">
          {subject.questionCount} 题 · 已练 {subject.attemptedCount} 题。每组默认 20 题，篇章整篇练习。
          {currentGroup ? '切换后可继续原组。' : ''}
        </p>
      )}

      {subject.byType.map((row) => {
        const passages = compact ? [] : passagesByType.get(row.type) ?? [];
        const active = subject.id === currentGroup?.subjectId && row.type === currentGroup.type;
        return (
          <section key={row.type} className="flex flex-col gap-2">
            <button
              type="button"
              disabled={busy}
              aria-current={active ? 'true' : undefined}
              onClick={() => void start(row.type)}
              className={`flex min-h-[44px] items-center justify-between gap-1 rounded-control border border-line px-2 text-left active:bg-surface-2 disabled:opacity-60 ${active ? 'bg-brand-soft text-brand' : 'text-ink'}`}
            >
              <span className={compact ? 'text-aux' : 'text-body font-medium'}>{row.label}</span>
              <span className="shrink-0 text-tiny tabular-nums text-ink-2">
                {starting === row.type ? '正在组题…' : `${row.total} 题`}
                {!compact && row.attempted > 0 ? ` · 已练 ${row.attempted}` : ''}
              </span>
            </button>
            {errorFor(row.type)}

            {passages.length > 0 ? (
              <ul className="flex flex-col divide-y divide-line rounded-control border border-line">
                {passages.map((passage) => (
                  <li key={passage.id}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void start(row.type, passage.id)}
                      className="flex min-h-[48px] w-full items-center justify-between gap-2 px-4 text-left active:bg-surface-2 disabled:opacity-60"
                    >
                      <span className="truncate text-aux text-ink">{passage.title}</span>
                      <span className="shrink-0 text-tiny tabular-nums text-ink-2">
                        {starting === passage.id ? '正在组题…' : `${passage.questionCount} 题`}
                      </span>
                    </button>
                    {errorFor(passage.id)}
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
    </div>
  );
}
