/**
 * 答题页状态机宿主（PRD 5.3 / ARCHITECTURE 7.3）—— 全站最高优先级页面。
 *
 * 红线：
 *  1) 绝不预取答案：只有 POST /api/attempts 返回后才拿到 answer / explanation
 *  2) 判分后锁定本题（不可改答案、不可重复提交）
 *  3) 跳过（未作答直接下一题）不写 attempts，「下一题」始终可用
 *  4) 本地暂存未提交进度（lt:progress:<groupId>），服务端 answeredQuestionIds 优先
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AttemptResult, PracticeGroupDetail, QuestionDTO } from '../shared/types.ts';
import { TYPE_META } from '../shared/constants.ts';
import { apiDelete, apiGet, apiPost, errorMessage } from '../lib/api.ts';
import { clearProgress, readProgress, saveProgress } from '../lib/storage.ts';
import { ActionBar, BarButton } from './ui/ActionBar.tsx';
import { BottomSheet } from './ui/BottomSheet.tsx';
import { ErrorLine } from './ui/ErrorLine.tsx';
import { Skeleton } from './ui/Skeleton.tsx';
import { AnswerSheet } from './practice/AnswerSheet.tsx';
import type { AnswerSheetSection } from './practice/AnswerSheet.tsx';
import { ExplanationPanel } from './practice/ExplanationPanel.tsx';
import { FeedbackPanel } from './practice/FeedbackPanel.tsx';
import { PassagePanel } from './practice/PassagePanel.tsx';
import { PracticeBar } from './practice/PracticeBar.tsx';
import { ProgressHeader } from './practice/ProgressHeader.tsx';
import { QuestionCard } from './practice/QuestionCard.tsx';
import type { JudgeResultView } from './practice/QuestionCard.tsx';

export interface PracticeAppProps {
  groupId: string | null;
  questionId: string | null;
}

type Status = 'loading' | 'ready' | 'empty' | 'error';

interface ResumeResponse {
  group: { id: string } | null;
}

interface FavoriteListResponse {
  items: Array<{ questionId: string }>;
}

export function PracticeApp({ groupId, questionId }: PracticeAppProps): JSX.Element {
  const [status, setStatus] = useState<Status>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [detail, setDetail] = useState<PracticeGroupDetail | null>(null);
  const [index, setIndex] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [results, setResults] = useState<Record<string, JudgeResultView>>({});
  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [passageOpen, setPassageOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const startedAtRef = useRef<number>(Date.now());

  const questions: QuestionDTO[] = detail?.questions ?? [];
  const total = questions.length;
  const current = questions[index] ?? null;
  const currentResult = current ? (results[current.id] ?? null) : null;

  // ---------- 载入练习组 ----------
  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    const run = async (): Promise<void> => {
      setStatus('loading');
      setLoadError(null);
      try {
        let gid = groupId;
        if (!gid) {
          const resumed = await apiGet<ResumeResponse>('/api/practice/resume', controller.signal);
          gid = resumed.group?.id ?? null;
        }
        if (!gid) {
          if (active) setStatus('empty');
          return;
        }
        const payload = await apiGet<PracticeGroupDetail>(
          `/api/practice/groups/${gid}`,
          controller.signal,
        );
        if (!active) return;
        if (payload.group.finishedAt) {
          window.location.assign(`/result?group=${payload.group.id}`);
          return;
        }
        setDetail(payload);
        const local = readProgress(payload.group.id);
        let start = Math.min(payload.group.cursor, Math.max(0, payload.questions.length - 1));
        if (questionId) {
          const found = payload.questions.findIndex((item) => item.id === questionId);
          if (found >= 0) start = found;
        }
        setIndex(start);
        const target = payload.questions[start];
        setSelected(target ? (local.answers[target.id] ?? []) : []);
        setStatus('ready');
        startedAtRef.current = Date.now();
      } catch (caught) {
        if (!active) return;
        if (caught instanceof DOMException && caught.name === 'AbortError') return;
        setLoadError(errorMessage(caught));
        setStatus('error');
      }
    };

    void run();
    return () => {
      active = false;
      controller.abort();
    };
  }, [groupId, questionId, reloadKey]);

  // ---------- 收藏初始状态（一次拿全量，判分接口不返回收藏态） ----------
  useEffect(() => {
    if (status !== 'ready') return;
    const controller = new AbortController();
    apiGet<FavoriteListResponse>('/api/favorites?limit=100', controller.signal)
      .then((payload) => {
        setFavorites(new Set(payload.items.map((item) => item.questionId)));
      })
      .catch(() => {
        // 收藏态拿不到不影响做题
      });
    return () => controller.abort();
  }, [status]);

  // ---------- 判分 ----------
  const submit = useCallback(
    async (answer: string[]) => {
      if (!detail || !current || submitting) return;
      setSubmitting(true);
      setSubmitError(null);
      try {
        const result = await apiPost<AttemptResult>('/api/attempts', {
          questionId: current.id,
          answer,
          groupId: detail.group.id,
          elapsedMs: Date.now() - startedAtRef.current,
        });
        setResults((previous) => ({
          ...previous,
          [current.id]: {
            correct: result.correct,
            answer: result.answer,
            explanation: result.explanation,
            source: result.source,
          },
        }));
        setDetail((previous) =>
          previous
            ? {
                ...previous,
                answeredQuestionIds: previous.answeredQuestionIds.includes(current.id)
                  ? previous.answeredQuestionIds
                  : [...previous.answeredQuestionIds, current.id],
                group: {
                  ...previous.group,
                  answered: result.group?.answered ?? previous.group.answered,
                  correct: result.group?.correct ?? previous.group.correct,
                  cursor: result.group?.cursor ?? previous.group.cursor,
                },
              }
            : previous,
        );
        const local = readProgress(detail.group.id);
        delete local.answers[current.id];
        local.cursor = Math.max(local.cursor, index + 1);
        saveProgress(detail.group.id, local);
      } catch (caught) {
        setSubmitError(errorMessage(caught));
      } finally {
        setSubmitting(false);
      }
    },
    [detail, current, submitting, index],
  );

  // ---------- 选项 ----------
  const persistDraft = useCallback(
    (answers: string[]) => {
      if (!detail || !current) return;
      const local = readProgress(detail.group.id);
      local.answers[current.id] = answers;
      local.cursor = index;
      saveProgress(detail.group.id, local);
    },
    [detail, current, index],
  );

  const onSelect = useCallback(
    (key: string) => {
      if (!current || currentResult) return;
      if (current.type === 'multiple') {
        const next = selected.includes(key)
          ? selected.filter((item) => item !== key)
          : [...selected, key];
        setSelected(next);
        persistDraft(next);
        return;
      }
      setSelected([key]);
      persistDraft([key]);
      void submit([key]);
    },
    [current, currentResult, selected, persistDraft, submit],
  );

  // ---------- 导航 ----------
  const finish = useCallback(async () => {
    if (!detail || finishing) return;
    setFinishing(true);
    try {
      const payload = await apiPost<{ resultUrl: string }>(
        `/api/practice/groups/${detail.group.id}/finish`,
      );
      clearProgress(detail.group.id);
      window.location.assign(payload.resultUrl);
    } catch (caught) {
      setSubmitError(errorMessage(caught));
      setFinishing(false);
    }
  }, [detail, finishing]);

  const goTo = useCallback(
    (nextIndex: number) => {
      if (!detail) return;
      const bounded = Math.max(0, Math.min(total - 1, nextIndex));
      setIndex(bounded);
      setSubmitError(null);
      const local = readProgress(detail.group.id);
      const target = questions[bounded];
      setSelected(target ? (local.answers[target.id] ?? []) : []);
    },
    [detail, total, questions],
  );

  const goNext = useCallback(() => {
    if (index + 1 >= total) {
      void finish();
      return;
    }
    goTo(index + 1);
  }, [index, total, finish, goTo]);

  // ---------- 键盘（桌面）：A–E / T F 选择，Enter 下一题 ----------
  useEffect(() => {
    if (status !== 'ready') return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        goNext();
        return;
      }
      if (!current || currentResult) return;
      const key = event.key.toUpperCase();
      if (current.type === 'judge' || current.type === 'reading_judge') {
        if (key === 'T' || key === '1') onSelect('T');
        if (key === 'F' || key === '2') onSelect('F');
        return;
      }
      if (['A', 'B', 'C', 'D', 'E'].includes(key)) {
        if (current.options.some((option) => option.key === key)) onSelect(key);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [status, current, currentResult, onSelect, goNext]);

  // ---------- 收藏 ----------
  const toggleFavorite = useCallback(async () => {
    if (!current || favoriteBusy) return;
    setFavoriteBusy(true);
    const isFavorite = favorites.has(current.id);
    try {
      if (isFavorite) {
        await apiDelete(`/api/favorites/${current.id}`);
        setFavorites((previous) => {
          const next = new Set(previous);
          next.delete(current.id);
          return next;
        });
      } else {
        await apiPost('/api/favorites', { questionId: current.id });
        setFavorites((previous) => new Set(previous).add(current.id));
      }
    } catch {
      // 收藏失败不影响答题，静默
    } finally {
      setFavoriteBusy(false);
    }
  }, [current, favoriteBusy, favorites]);

  // ---------- 派生：分组 / 答题卡 ----------
  const sections = useMemo<AnswerSheetSection[]>(() => {
    const out: AnswerSheetSection[] = [];
    questions.forEach((question, itemIndex) => {
      if (question.passageId) {
        const last = out[out.length - 1];
        if (last && last.key === question.passageId) {
          last.indexes.push(itemIndex);
          return;
        }
        const passage = detail?.passages.find((item) => item.id === question.passageId);
        out.push({
          key: question.passageId,
          title: passage?.title ?? '篇章',
          indexes: [itemIndex],
        });
        return;
      }
      out.push({ key: `single-${itemIndex}`, title: '', indexes: [itemIndex] });
    });
    return out;
  }, [questions, detail]);

  const answeredIds = useMemo(() => {
    const set = new Set(detail?.answeredQuestionIds ?? []);
    for (const key of Object.keys(results)) set.add(key);
    return set;
  }, [detail, results]);

  const currentPassage = useMemo(() => {
    if (!current?.passageId || !detail) return null;
    return detail.passages.find((passage) => passage.id === current.passageId) ?? null;
  }, [current, detail]);

  const sectionLabel = useMemo(() => {
    if (!current?.passageId) return null;
    const section = sections.find((item) => item.key === current.passageId);
    if (!section) return null;
    const position = section.indexes.indexOf(index) + 1;
    const unit = current.type === 'cloze' ? '空' : '题';
    return `${section.title} · 第 ${position} / ${section.indexes.length} ${unit}`;
  }, [current, sections, index]);

  // ---------- 渲染 ----------
  if (status === 'loading') {
    // PRD 5.3 加载态：进度条与操作条立即可见，只有题干区是骨架（不整页白屏）
    return (
      <>
        <div className="flex w-full flex-col md:py-4">
          <ProgressHeader index={0} total={0} sectionLabel={null} onOpenSheet={() => undefined} />
          <div className="flex flex-col gap-2 pt-4">
            <Skeleton height="24px" width="92%" />
            <Skeleton height="24px" width="72%" />
          </div>
          <div className="mt-4 flex flex-col gap-2">
            <Skeleton height="48px" />
            <Skeleton height="48px" />
            <Skeleton height="48px" />
            <Skeleton height="48px" />
          </div>
        </div>
        <ActionBar
          variant="practice"
          left={<BarButton label="上一题" onClick={() => undefined} disabled />}
          center={<BarButton label="收藏" onClick={() => undefined} disabled />}
          right={<BarButton label="下一题" onClick={() => undefined} disabled />}
        />
      </>
    );
  }

  if (status === 'error') {
    return (
      <div className="py-10">
        <ErrorLine
          message={loadError ?? '取题失败'}
          onRetry={() => setReloadKey((value) => value + 1)}
        />
      </div>
    );
  }

  if (status === 'empty' || !detail || !current) {
    return (
      <div className="flex flex-col items-center gap-4 py-16">
        <p className="text-aux text-ink-2">还没有进行中的练习</p>
        <a
          href="/"
          className="flex h-[48px] min-w-[160px] items-center justify-center rounded-control bg-brand text-body font-medium text-white active:bg-brand-press"
        >
          去首页开始
        </a>
      </div>
    );
  }

  const needsSubmit = current.type === 'multiple' && currentResult === null;

  return (
    <>
      <div className="flex w-full flex-col md:flex-row md:gap-6 md:py-4">
        {currentPassage ? (
          <aside className="md:sticky md:top-[calc(52px+var(--safe-t))] md:w-[44%] md:shrink-0 md:self-start">
            <PassagePanel
              passage={currentPassage}
              mobileOpen={passageOpen}
              onToggle={() => setPassageOpen((value) => !value)}
            />
          </aside>
        ) : null}

        <div className="min-w-0 flex-1">
          <ProgressHeader
            index={index}
            total={total}
            sectionLabel={sectionLabel}
            onOpenSheet={() => setSheetOpen(true)}
          />

          <div className="pt-4">
            <QuestionCard
              question={current}
              selected={selected}
              result={currentResult}
              onSelect={onSelect}
            />

            {currentResult ? (
              <>
                <FeedbackPanel
                  correct={currentResult.correct}
                  rightAnswer={currentResult.answer}
                  userAnswer={selected}
                />
                <ExplanationPanel
                  explanation={currentResult.explanation}
                  source={currentResult.source}
                />
              </>
            ) : null}

            {submitError ? (
              <ErrorLine
                message={submitError}
                onRetry={needsSubmit ? () => void submit(selected) : undefined}
              />
            ) : null}

            <p className="mt-4 text-tiny text-ink-2">
              {TYPE_META[current.type].label}
              {currentPassage ? ' · 篇章题' : ''} · 未作答可直接点「下一题」跳过
            </p>
          </div>
        </div>

        {/* 桌面端：答题卡常驻右栏 */}
        <aside className="hidden md:block md:w-[200px] md:shrink-0 md:sticky md:top-[calc(52px+var(--safe-t))]">
          <div className="rounded-card border border-line bg-white p-4">
            <p className="mb-2 text-tiny text-ink-2">答题卡</p>
            <div className="max-h-[60dvh] overflow-y-auto">
              <AnswerSheet
                sections={sections}
                index={index}
                answeredIds={answeredIds}
                questionIds={questions.map((item) => item.id)}
                onPick={goTo}
              />
            </div>
          </div>
        </aside>
      </div>

      <PracticeBar
        isFirst={index === 0}
        isLast={index + 1 >= total}
        favorited={favorites.has(current.id)}
        favoriteBusy={favoriteBusy}
        needsSubmit={needsSubmit}
        submitDisabled={selected.length === 0 || submitting}
        submitting={submitting}
        finishing={finishing}
        onPrev={() => goTo(index - 1)}
        onNext={goNext}
        onToggleFavorite={() => void toggleFavorite()}
        onSubmit={() => void submit(selected)}
      />

      <BottomSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="答题卡"
        height="70dvh"
      >
        <AnswerSheet
          sections={sections}
          index={index}
          answeredIds={answeredIds}
          questionIds={questions.map((item) => item.id)}
          onPick={(nextIndex) => {
            goTo(nextIndex);
            setSheetOpen(false);
          }}
        />
      </BottomSheet>
    </>
  );
}

export default PracticeApp;
