/**
 * 答题页状态机宿主（PRD 5.3 / ARCHITECTURE 7.3）—— 全站最高优先级页面。
 *
 * 红线：
 *  1) 绝不预取答案：只显示已提交题目的答案和解析
 *  2) 判分后锁定本题（不可改答案、不可重复提交）
 *  3) 跳过（未作答直接下一题）不写 attempts，「下一题」始终可用
 *  4) 本地暂存未提交进度（lt:progress:<groupId>），服务端 answeredQuestionIds 优先
 *
 * 布局：
 *  <1100（lg 以下）单栏：篇章折叠 + 答题卡抽屉
 *  ≥1100 无篇章：左题型栏 200 / 题目 ≤720 / 右答题卡 220
 *  ≥1100 有篇章：左题型栏 200 / 篇章 42% / 题目 flex-1（答题卡走抽屉，避免挤扁题目区）
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AttemptResult,
  PracticeGroupDetail,
  PracticeGroupDTO,
  QuestionDTO,
  SubjectWithCounts,
} from '../shared/types.ts';
import { TYPE_META } from '../shared/constants.ts';
import { apiGet, apiPost, errorMessage } from '../lib/api.ts';
import { useAsync } from '../lib/useAsync.ts';
import { useMedia } from '../lib/useMedia.ts';
import { clearProgress, readProgress, saveProgress } from '../lib/storage.ts';
import { TopicSheet } from './TopicSheet.tsx';
import { ActionBar, BarButton } from './ui/ActionBar.tsx';
import { BottomSheet } from './ui/BottomSheet.tsx';
import { ErrorLine } from './ui/ErrorLine.tsx';
import { Skeleton } from './ui/Skeleton.tsx';
import { AnswerSheet } from './practice/AnswerSheet.tsx';
import type { AnswerSheetSection } from './practice/AnswerSheet.tsx';
import { ExplanationPanel, ExplanationProvider } from './practice/ExplanationPanel.tsx';
import { FeedbackPanel } from './practice/FeedbackPanel.tsx';
import { PassagePanel } from './practice/PassagePanel.tsx';
import { PracticeBar } from './practice/PracticeBar.tsx';
import { ProgressHeader } from './practice/ProgressHeader.tsx';
import { QuestionCard } from './practice/QuestionCard.tsx';

export interface PracticeAppProps {
  aiEnabled: boolean;
  groupId: string | null;
  questionId: string | null;
}

type Status = 'loading' | 'ready' | 'empty' | 'error';

/** 答题页容器宽度（左 200 + 中 720 + 右 220 + 间距，居中） */
const CONTAINER = 'max-w-[1240px]';

interface ResumeResponse {
  group: PracticeGroupDTO | null;
  groups: PracticeGroupDTO[];
}

interface FavoriteListResponse {
  items: Array<{ questionId: string }>;
}

export function PracticeApp({ groupId, questionId, aiEnabled }: PracticeAppProps): JSX.Element {
  const [status, setStatus] = useState<Status>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [detail, setDetail] = useState<PracticeGroupDetail | null>(null);
  const [index, setIndex] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [topicsOpen, setTopicsOpen] = useState(false);
  const closeTopics = useCallback(() => setTopicsOpen(false), []);
  const [passageOpen, setPassageOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const startedAtRef = useRef<number>(Date.now());

  const questions: QuestionDTO[] = detail?.questions ?? [];
  const total = questions.length;
  const current = questions[index] ?? null;
  const currentResult = current ? (detail?.results[current.id] ?? null) : null;
  const wide = useMedia('(min-width: 1100px)');
  const topics = useAsync(async (signal) => {
    const [subjects, resume] = await Promise.all([
      apiGet<{ items: SubjectWithCounts[] }>('/api/subjects', signal),
      apiGet<ResumeResponse>('/api/practice/resume', signal),
    ]);
    return { subjects: subjects.items, groups: resume.groups };
  }, [], { enabled: status === 'ready' && (wide || topicsOpen), skipIfData: true });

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
          `/api/practice/groups/${encodeURIComponent(gid)}`,
          controller.signal,
        );
        if (!active) return;
        if (payload.group.finishedAt || (payload.group.total > 0 && payload.group.answered >= payload.group.total)) {
          window.location.assign(`/result?group=${payload.group.id}`);
          return;
        }
        setDetail(payload);
        const local = readProgress(payload.group.id, payload.group.cursor);
        let start = payload.group.cursor;
        const savedQuestion = payload.questions[local.cursor];
        if (savedQuestion && !payload.results[savedQuestion.id]) start = local.cursor;
        if (!payload.questions[start]) {
          // 已提交最后一题但前面有跳题时，从第一道未答题继续。
          start = Math.max(0, payload.questions.findIndex((item) => !payload.results[item.id]));
        }
        if (questionId) {
          const found = payload.questions.findIndex((item) => item.id === questionId);
          if (found >= 0) start = found;
        }
        if (!groupId) {
          const url = new URL(window.location.href);
          url.searchParams.set('group', payload.group.id);
          window.history.replaceState(window.history.state, '', url);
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
      if (!detail || !current || currentResult || submitting) return;
      setSubmitting(true);
      setSubmitError(null);
      try {
        const result = await apiPost<AttemptResult>('/api/attempts', {
          questionId: current.id,
          answer,
          groupId: detail.group.id,
          elapsedMs: Date.now() - startedAtRef.current,
        });
        setDetail((previous) =>
          previous
            ? {
                ...previous,
                results: {
                  ...previous.results,
                  [current.id]: {
                    userAnswer: answer,
                    correct: result.correct,
                    answer: result.answer,
                    explanation: result.explanation,
                    aiGenerated: result.aiGenerated,
                    source: result.source,
                  },
                },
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
    [detail, current, currentResult, submitting, index],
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
        {},
      );
      clearProgress(detail.group.id);
      window.location.assign(payload.resultUrl);
    } catch (caught) {
      setSubmitError(`${errorMessage(caught)}。已提交的答案已保存，请再次点击「看结果」。`);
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
      local.cursor = bounded;
      saveProgress(detail.group.id, local);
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
    if (status !== 'ready' || topicsOpen || sheetOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' ||
            (event.key === 'Enter' && target.closest('button, a'))) return;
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
  }, [status, topicsOpen, sheetOpen, current, currentResult, onSelect, goNext]);

  // ---------- 收藏 ----------
  const toggleFavorite = useCallback(async () => {
    if (!current || favoriteBusy) return;
    setFavoriteBusy(true);
    const isFavorite = favorites.has(current.id);
    try {
      if (isFavorite) {
        await apiPost('/api/favorites/remove', { questionId: current.id });
        setFavorites((previous) => {
          const next = new Set(previous);
          next.delete(current.id);
          return next;
        });
      } else {
        await apiPost('/api/favorites', { questionId: current.id });
        setFavorites((previous) => new Set(previous).add(current.id));
      }
    } catch (caught) {
      window.alert(errorMessage(caught));
    } finally {
      setFavoriteBusy(false);
    }
  }, [current, favoriteBusy, favorites]);

  // ---------- 派生：分组 / 答题卡 ----------
  // 关键：同一篇章的连续题合成一组；连续散题合成一组（否则每个题号都会独占一个 grid → 退化成单列）
  const sections = useMemo<AnswerSheetSection[]>(() => {
    const out: AnswerSheetSection[] = [];
    let loose: AnswerSheetSection | null = null;
    questions.forEach((question, itemIndex) => {
      if (question.passageId) {
        loose = null;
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
      if (!loose) {
        loose = { key: 'loose', title: '本组题目', indexes: [] };
        out.push(loose);
      }
      loose.indexes.push(itemIndex);
    });
    return out;
  }, [questions, detail]);

  const currentPassage = useMemo(() => {
    if (!current?.passageId || !detail) return null;
    return detail.passages.find((passage) => passage.id === current.passageId) ?? null;
  }, [current, detail]);

  /** 篇章题型只显示「第 X / N 篇」，避免与「第 k / 10 空」重复计数 */
  const topLabel = useMemo(() => {
    if (!current?.passageId) return `第 ${Math.min(index + 1, total)} / ${total} 题`;
    const passageSections = sections.filter((section) => section.key !== 'loose');
    const position = passageSections.findIndex((section) => section.key === current.passageId);
    return `第 ${Math.max(1, position + 1)} / ${passageSections.length} 篇`;
  }, [current, sections, index, total]);

  const sectionLabel = useMemo(() => {
    if (!current?.passageId) return null;
    const section = sections.find((item) => item.key === current.passageId);
    if (!section) return null;
    const position = section.indexes.indexOf(index) + 1;
    const unit = current.type === 'cloze' ? '空' : '题';
    return `${section.title} · 第 ${position} / ${section.indexes.length} ${unit}`;
  }, [current, sections, index]);

  const questionIds = useMemo(() => questions.map((item) => item.id), [questions]);
  const hasPassage = currentPassage !== null;

  // ---------- 渲染 ----------
  if (status === 'loading') {
    // PRD 5.3 加载态：进度条与操作条立即可见，只有题干区是骨架（不整页白屏）
    return (
      <>
        <div className={`mx-auto w-full ${CONTAINER} py-4`}>
          <ProgressHeader
            answered={0}
            total={0}
            topLabel="第 — / — 题"
            sectionLabel={null}
            onOpenSheet={() => undefined}
          />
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
          containerClassName={CONTAINER}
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

  function topicChooser(compact = false) {
    if (topics.error) return <ErrorLine message={errorMessage(topics.error)} onRetry={topics.retry} />;
    if (!topics.data || !detail) return <p className="p-2 text-aux text-ink-2">正在加载专项…</p>;
    return (
      <PracticeTopics
        {...topics.data}
        currentGroup={detail.group}
        compact={compact}
        disabled={submitting || finishing}
      />
    );
  }

  return (
    <ExplanationProvider enabled={aiEnabled}>
      <div className={`mx-auto w-full ${CONTAINER}`}>
        <div className="flex flex-col gap-4 lg:flex-row lg:gap-6 lg:py-4">
          {/* 左：题型切换（≥1100 常驻，解决「换题型必须回首页」） */}
          <aside className="hidden lg:block lg:w-[200px] lg:shrink-0">
            <div className="sticky top-[calc(52px+var(--safe-t))] max-h-[calc(100dvh-140px)] overflow-y-auto rounded-card border border-line p-2">
              {!topicsOpen && topicChooser(true)}
            </div>
          </aside>

          {/* 篇章：≥1100 常驻；<1100 折叠在题目区上方 */}
          {currentPassage ? (
            <aside className="hidden shrink-0 self-start lg:sticky lg:top-[calc(52px+var(--safe-t))] lg:block lg:w-[42%]">
              <PassagePanel passage={currentPassage} mobileOpen onToggle={() => undefined} />
            </aside>
          ) : null}

          {/* 中：题目 */}
          <div className="min-w-0 flex-1 lg:max-w-[720px]">
            <ProgressHeader
              answered={detail.answeredQuestionIds.length}
              total={total}
              topLabel={topLabel}
              sectionLabel={sectionLabel}
              onOpenSheet={() => setSheetOpen(true)}
              onOpenTopics={() => setTopicsOpen(true)}
            />

            {currentPassage ? (
              <div className="lg:hidden">
                <PassagePanel
                  passage={currentPassage}
                  mobileOpen={passageOpen}
                  onToggle={() => setPassageOpen((value) => !value)}
                />
              </div>
            ) : null}

            <div className="flex min-h-[46dvh] flex-col justify-center pt-4 lg:min-h-0 lg:justify-start">
              <QuestionCard
                question={current}
                selected={currentResult?.userAnswer ?? selected}
                result={currentResult}
                onSelect={onSelect}
              />

              {currentResult ? (
                <>
                  <FeedbackPanel
                    correct={currentResult.correct}
                    rightAnswer={currentResult.answer}
                    userAnswer={currentResult.userAnswer}
                  />
                  <ExplanationPanel
                    questionId={current.id}
                    explanation={currentResult.explanation}
                    aiGenerated={currentResult.aiGenerated}
                  />
                </>
              ) : null}

              {submitError ? (
                <ErrorLine
                  message={submitError}
                  onRetry={needsSubmit ? () => void submit(selected) : undefined}
                />
              ) : null}

              {/* 判分后「可跳过」这条提示语义已失效，隐藏 */}
              {currentResult === null ? (
                <p className="mt-4 text-tiny text-ink-2">
                  {TYPE_META[current.type].label}
                  {currentPassage ? ' · 篇章题' : ''} · 未作答可直接点「下一题」跳过
                </p>
              ) : null}
            </div>
          </div>

          {/* 右：答题卡（仅无篇章时常驻，有篇章走抽屉，避免挤扁题目区） */}
          {!hasPassage ? (
            <aside className="hidden lg:block lg:w-[220px] lg:shrink-0">
              <div className="sticky top-[calc(52px+var(--safe-t))] rounded-card border border-line bg-white p-4">
                <p className="mb-2 text-tiny text-ink-2">
                  答题卡 {detail.answeredQuestionIds.length}/{total}
                </p>
                <div className="max-h-[calc(100dvh-260px)] overflow-y-auto">
                  <AnswerSheet
                    sections={sections}
                    index={index}
                    results={detail.results}
                    questionIds={questionIds}
                    onPick={goTo}
                  />
                </div>
              </div>
            </aside>
          ) : null}
        </div>
      </div>

      <PracticeBar
        containerClassName={CONTAINER}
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
      >
        <AnswerSheet
          sections={sections}
          index={index}
          results={detail.results}
          questionIds={questionIds}
          onPick={(nextIndex) => {
            goTo(nextIndex);
            setSheetOpen(false);
          }}
        />
      </BottomSheet>
      <BottomSheet open={topicsOpen} onClose={closeTopics} title="换专项">
        {topicChooser()}
      </BottomSheet>
    </ExplanationProvider>
  );
}

function PracticeTopics({
  subjects, groups, currentGroup, compact, disabled,
}: {
  subjects: SubjectWithCounts[];
  groups: PracticeGroupDTO[];
  currentGroup: PracticeGroupDTO;
  compact: boolean;
  disabled: boolean;
}): JSX.Element {
  const [subjectId, setSubjectId] = useState<string>(currentGroup.subjectId ?? subjects[0]?.id ?? '');
  const subject = subjects.find((item) => item.id === subjectId);
  return (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1 text-tiny text-ink-2">
        专项科目
        <select
          value={subjectId}
          onChange={(event) => setSubjectId(event.target.value)}
          className="min-h-[44px] rounded-control border border-line bg-white px-2 text-aux text-ink"
        >
          {subjects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      {subject && (
        <TopicSheet
          key={subject.id}
          subject={subject}
          groups={groups}
          compact={compact}
          currentGroup={currentGroup}
          disabled={disabled}
        />
      )}
    </div>
  );
}

export default PracticeApp;
