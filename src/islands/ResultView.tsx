/**
 * 结果页（PRD 5.4）：回答「下一步练什么」，而不是只报分数。
 * 分数（count-up 淡入）→ 按题型小结（已按错误数降序）→ 错题对照 → 重练错题 / 返回首页。
 */
import { useCallback, useEffect, useState } from 'react';
import { EXAM_PRESETS } from '../shared/constants.ts';
import type { ExamResult, GroupResult, ResultByTypeRow, ResultReviewItem } from '../shared/types.ts';
import { apiGet, apiPost, errorMessage } from '../lib/api.ts';
import { answerText, humanDuration, normalizeQuestionText, percent, summary } from '../lib/format.ts';
import { ErrorLine } from './ui/ErrorLine.tsx';
import { Skeleton } from './ui/Skeleton.tsx';
import { ExplanationPanel, ExplanationProvider } from './practice/ExplanationPanel.tsx';

export interface ResultViewProps {
  aiEnabled: boolean;
  kind: 'group' | 'exam';
  id: string;
}

type ResultData = GroupResult | ExamResult;

function praiseFor(accuracy: number): string | null {
  if (accuracy >= 0.95) return '几乎全对';
  if (accuracy >= 0.8) return '稳';
  return null;
}

function accuracyColor(accuracy: number, passRatio: number): string {
  return accuracy >= passRatio ? 'text-correct' : 'text-wrong';
}

function TypeTable({ rows, withScore, passRatio }: {
  rows: ResultByTypeRow[];
  withScore: boolean;
  passRatio: number;
}): JSX.Element {
  return (
    <div className="overflow-hidden rounded-card border border-line bg-white">
      <div
        className={`grid ${withScore ? 'grid-cols-4' : 'grid-cols-3'} border-b border-line bg-surface-2 px-4 py-2 text-tiny text-ink-2`}
      >
        <span>题型</span>
        <span className="text-right">题数</span>
        <span className="text-right">正确率</span>
        {withScore ? <span className="text-right">得分</span> : null}
      </div>
      {rows.map((row) => (
        <div
          key={row.type}
          className={`grid ${withScore ? 'grid-cols-4' : 'grid-cols-3'} items-center border-b border-line px-4 py-2 text-aux last:border-b-0`}
        >
          <span className="text-ink">{row.label}</span>
          <span className="text-right tabular-nums text-ink-2">{row.total}</span>
          <span
            className={`text-right tabular-nums ${accuracyColor(row.accuracy, passRatio)}`}
          >
            {percent(row.accuracy)}
          </span>
          {withScore ? (
            <span className="text-right tabular-nums text-ink-2">
              {row.score ?? 0}/{row.fullScore ?? 0}
            </span>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function WrongList({
  items,
  onReview,
  busy,
}: {
  items: ResultReviewItem[];
  onReview?: (id: string) => void;
  busy: boolean;
}): JSX.Element {
  if (items.length === 0) {
    // 空状态左对齐（不悬在页面中间）；调用方负责同时隐藏「点错题重看」提示
    return <p className="py-3 text-left text-aux text-ink-2">本组没有错题</p>;
  }
  return (
    <ul className="flex flex-col divide-y divide-line overflow-hidden rounded-card border border-line bg-white">
      {items.map((item) => {
        const content = (
          <>
            <p className="truncate text-aux text-ink">{summary(item.stem, 48)}</p>
            <p className="mt-1 text-tiny text-ink-2">
              我的答案 <span className="text-wrong">{answerText(item.userAnswer)}</span>
              <span className="mx-1">·</span>
              正确 <span className="text-correct">{answerText(item.answer)}</span>
            </p>
          </>
        );
        return (
          <li key={item.questionId}>
            {onReview ? (
              <button
                type="button" disabled={busy} onClick={() => onReview(item.questionId)}
                className="block w-full text-left min-h-[48px] px-4 py-2 transition-colors duration-tap active:bg-surface-2"
              >
                {content}
              </button>
            ) : (
              <div className="px-4 py-2">{content}</div>
            )}
            <ExplanationPanel questionId={item.questionId} explanation={item.explanation} aiGenerated={item.aiGenerated} />
          </li>
        );
      })}
    </ul>
  );
}

export function ResultView({ kind, id, aiEnabled }: ResultViewProps): JSX.Element {
  const [data, setData] = useState<ResultData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState<'wrong' | 'next' | null>(null);
  const retrying = starting !== null;
  const [retryError, setRetryError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError(null);
    const path =
      kind === 'exam' ? `/api/exams/${id}/result` : `/api/practice/groups/${id}/result`;
    apiGet<ResultData>(path, controller.signal)
      .then((payload) => {
        if (!active) return;
        setData(payload);
        setLoading(false);
      })
      .catch((caught: unknown) => {
        if (!active) return;
        if (caught instanceof DOMException && caught.name === 'AbortError') return;
        setError(errorMessage(caught));
        setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [kind, id, reloadKey]);

  const startGroup = useCallback(async (options: NonNullable<GroupResult['nextPractice']> | {
    mode: 'wrong'; questionId?: string; limit: number;
  }) => {
    if (!data) return;
    setStarting(options.mode === 'wrong' ? 'wrong' : 'next');
    setRetryError(null);
    try {
      const payload = await apiPost<{ group: { id: string } }>('/api/practice/groups', {
        subjectId: data.subjectId,
        ...options,
      });
      window.location.assign(`/practice?group=${payload.group.id}`);
    } catch (caught) {
      setRetryError(errorMessage(caught));
      setStarting(null);
    }
  }, [data]);
  const retryWrong = (questionId?: string) => startGroup({ mode: 'wrong', questionId, limit: 20 });

  if (loading) {
    return (
      <div className="flex flex-col gap-4 py-6">
        <Skeleton height="48px" width="50%" />
        <Skeleton height="20px" width="70%" />
        <Skeleton height="120px" />
        <Skeleton height="160px" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex flex-col items-center gap-2 py-16">
        <p className="text-aux text-ink-2">未找到该次练习记录</p>
        <ErrorLine message={error ?? ''} onRetry={() => setReloadKey((value) => value + 1)} />
        <a href="/" className="text-aux text-brand">
          返回首页
        </a>
      </div>
    );
  }

  const isExam = data.kind === 'exam';
  const nextPractice = data.kind === 'group' ? data.nextPractice : null;
  const total = isExam ? data.correct + data.wrongCount + data.unanswered : data.total;
  const correct = data.correct;
  const accuracy = total > 0 ? correct / total : 0;
  const preset = EXAM_PRESETS[data.subjectId];
  const passRatio = isExam ? data.passLine / data.total : preset.passLine / preset.totalScore;
  const scoreColor = isExam ? (data.passed ? 'text-correct' : 'text-wrong') : accuracyColor(accuracy, passRatio);
  const duration = data.usedSec === null ? '用时未记录' : `用时 ${humanDuration(data.usedSec)}`;
  const completion = isExam ? `未答 ${data.unanswered} 题` : data.skippedCount ? `跳过 ${data.skippedCount} 题` : '全部作答';
  const groupId = data.kind === 'group' ? data.id : null;
  const praise = praiseFor(accuracy);

  return (
    <ExplanationProvider enabled={aiEnabled}>
      <div className="flex flex-col gap-6 py-4 pb-[calc(var(--bar-h)+var(--safe-b)+24px)]">
        <header className="score-in flex flex-col gap-1">
          <p className="text-tiny text-ink-2">{isExam ? '模拟考试' : '本组练习'}</p>
          <p className={`text-numlg font-semibold leading-none tabular-nums ${scoreColor}`}>
            {isExam ? data.score : correct}
            <span className="text-body text-ink-2">
              {isExam ? ` / ${data.total} 分` : ` / ${total} 题`}
            </span>
          </p>
          <p className="text-aux text-ink-2">
            正确率 <span className={accuracyColor(accuracy, passRatio)}>{percent(accuracy)}</span>
            {` · ${duration} · ${completion}`}
          </p>
          {isExam ? (
            <p className={`text-aux font-medium ${scoreColor}`}>
              {data.passed ? '及格' : '未及格'}
              {data.autoSubmitted ? ' · 已按超时时刻自动交卷' : ''}
            </p>
          ) : null}
          {praise ? <p className="text-aux text-brand">{praise}</p> : null}
          {/* 「还有 N 题没做」与 meta 里的「跳过 N 题」重复，不再重复渲染 */}
          {!isExam &&
          (data as GroupResult).hint &&
          !(data as GroupResult).hint?.startsWith('还有') ? (
            <p className="text-aux text-ink-2">{(data as GroupResult).hint}</p>
          ) : null}
        </header>

        <section className="flex flex-col gap-2" aria-label="按题型小结">
          <h2 className="text-aux font-medium text-ink">按题型</h2>
          <TypeTable rows={data.byType} withScore={isExam} passRatio={passRatio} />
          <p className="text-tiny text-ink-2">
            多选题需全部选对才计分；错得最多的题型排在最前。
          </p>
        </section>

        <section className="flex flex-col gap-2" aria-label="错题">
          <h2 className="text-aux font-medium text-ink">
            错题（{data.wrongItems.length}）
          </h2>
          <WrongList items={data.wrongItems} onReview={groupId ? retryWrong : undefined} busy={retrying} />
          {groupId && data.wrongItems.length > 0 ? (
            <p className="text-tiny text-ink-2">点任意错题可单独重答，原练习结果保留</p>
          ) : null}
        </section>

        <details>
          <summary className="cursor-pointer py-2 text-aux font-medium text-ink">
            答对题目（{data.correctItems.length}）
          </summary>
          {data.correctItems.length === 0 ? (
            <p className="py-3 text-aux text-ink-2">本次没有答对的题目</p>
          ) : (
            <ul className="divide-y divide-line rounded-card border border-line bg-white">
              {data.correctItems.map((item) => (
                <li key={item.questionId} className="space-y-1 px-4 py-2 text-aux">
                  <p className="whitespace-pre-wrap break-words text-ink">{normalizeQuestionText(item.stem)}</p>
                  {item.options.length > 0 ? (
                    <ul className="text-ink-2">
                      {item.options.map(({ key, text }) => <li key={key}>{key}. {normalizeQuestionText(text)}</li>)}
                    </ul>
                  ) : null}
                  <p className="text-tiny text-ink-2">
                    我的答案 {answerText(item.userAnswer)} · 正确答案 {answerText(item.answer)}
                  </p>
                  <ExplanationPanel questionId={item.questionId} explanation={item.explanation} aiGenerated={item.aiGenerated} />
                </li>
              ))}
            </ul>
          )}
        </details>

      </div>

      <div className="fixed-bar z-30">
        {retryError ? <p role="alert" className="px-4 pt-2 text-center text-aux text-wrong">{retryError}</p> : null}
        <div className="mx-auto flex h-[56px] w-full max-w-page items-center gap-2 px-4">
          <a
            href="/"
            className="flex h-[44px] flex-1 items-center justify-center rounded-control border border-line bg-white text-aux text-ink-2 active:bg-surface-2"
          >
            返回首页
          </a>
          {nextPractice && (
            <button type="button" disabled={retrying} onClick={() => void startGroup(nextPractice)}
              className="flex h-[44px] flex-1 items-center justify-center rounded-control border border-line text-aux font-medium text-brand active:bg-brand-soft">
              {starting === 'next' ? '正在组题…' : '练下一组'}
            </button>
          )}
          <button
            type="button"
            onClick={() => void retryWrong()}
            disabled={retrying || data.wrongItems.length === 0}
            className="flex h-[44px] flex-[2] items-center justify-center rounded-control border border-transparent bg-brand text-body font-medium text-white transition-colors duration-press active:bg-brand-press disabled:border-line disabled:bg-white disabled:text-ink-2"
          >
            {starting === 'wrong' ? '正在组题…' : '重练错题'}
          </button>
        </div>
      </div>
    </ExplanationProvider>
  );
}

export default ResultView;
