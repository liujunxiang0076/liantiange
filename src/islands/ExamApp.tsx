/**
 * 模拟考试状态机宿主（PRD 5.6 / 8 / ARCHITECTURE 5.3）。
 *
 * 红线：
 *  1) 考试中不判分、不下发/不展示答案与解析（复用 QuestionCard 时 result 恒为 null）
 *  2) 每选一题立刻写本地草稿 localStorage['lt:exam:answers:<examId>']，
 *     进入考试时与 savedAnswers 合并（本地优先），超时/断网也能救回
 *  3) 倒计时以服务端 expiresAt 为唯一基准；到点自动交卷；409 EXAM_EXPIRED 时读 details.resultUrl 直接跳
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EXAM_PRESETS } from '../shared/constants.ts';
import type {
  ExamDTO,
  ExamSection,
  ExamSubmitResult,
  PassageDTO,
  QuestionDTO,
  SubjectId,
} from '../shared/types.ts';
import { ApiError, apiGet, apiPost, errorMessage } from '../lib/api.ts';
import { STORAGE_KEYS, readJson, removeKey, writeJson } from '../lib/storage.ts';
import { BottomSheet } from './ui/BottomSheet.tsx';
import { ActionBar, BarButton } from './ui/ActionBar.tsx';
import { ErrorLine } from './ui/ErrorLine.tsx';
import { Skeleton } from './ui/Skeleton.tsx';
import { ExamIntroCard } from './exam/ExamIntroCard.tsx';
import { ExamSheet } from './exam/ExamSheet.tsx';
import { ExamTimer } from './exam/ExamTimer.tsx';
import { SubmitConfirm } from './exam/SubmitConfirm.tsx';
import { PassagePanel } from './practice/PassagePanel.tsx';
import { QuestionCard } from './practice/QuestionCard.tsx';

type Phase = 'loading' | 'intro' | 'taking' | 'error';

interface ExamPayload {
  exam: ExamDTO;
  structure: ExamSection[];
  passages: PassageDTO[];
  questions: QuestionDTO[];
  savedAnswers: Record<string, string[]>;
  remainingSec?: number;
}

interface ActiveResponse {
  exam: ExamDTO | null;
  remainingSec: number;
  autoSubmitted?: boolean;
}

export function ExamApp(): JSX.Element {
  const [phase, setPhase] = useState<Phase>('loading');
  const [subjectId, setSubjectId] = useState<SubjectId>('english4');
  const [durationMin, setDurationMin] = useState<number>(EXAM_PRESETS.english4.defaultDurationMin);
  const [payload, setPayload] = useState<ExamPayload | null>(null);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [marks, setMarks] = useState<Set<string>>(new Set());
  const [sheetOpen, setSheetOpen] = useState(false);
  const [passageOpen, setPassageOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoNotice, setAutoNotice] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const submittedRef = useRef(false);
  const firstAnsweredAt = useRef<string | null>(null);

  const questions = payload?.questions ?? [];
  const total = questions.length;
  const current = questions[index] ?? null;
  const exam = payload?.exam ?? null;

  const hydrate = useCallback((detail: ExamPayload) => {
    setPayload(detail);
    firstAnsweredAt.current = readJson<string | null>(STORAGE_KEYS.examFirstAnswer(detail.exam.id), null);
    const stored = readJson<Record<string, string[]>>(
      STORAGE_KEYS.examAnswers(detail.exam.id),
      {},
    );
    const merged: Record<string, string[]> = { ...detail.savedAnswers };
    for (const [questionId, value] of Object.entries(stored)) {
      if (Array.isArray(value)) merged[questionId] = value;
    }
    setAnswers(merged);
    const storedMarks = readJson<string[]>(STORAGE_KEYS.examMarks(detail.exam.id), []);
    setMarks(new Set(Array.isArray(storedMarks) ? storedMarks : []));
    setIndex(0);
    setPhase('taking');
  }, []);

  // ---------- 启动：有未交卷考试直接续考 ----------
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    (async () => {
      try {
        const currentExam = await apiGet<ActiveResponse>('/api/exams/active', controller.signal);
        if (!active) return;
        if (currentExam.exam) {
          if (currentExam.exam.submittedAt) {
            window.location.assign(`/result?exam=${currentExam.exam.id}`);
            return;
          }
          const detail = await apiGet<ExamPayload>(
            `/api/exams/${currentExam.exam.id}`,
            controller.signal,
          );
          if (!active) return;
          if (detail.exam.submittedAt) {
            window.location.assign(`/result?exam=${detail.exam.id}`);
            return;
          }
          hydrate(detail);
          return;
        }
        setPhase('intro');
      } catch (caught) {
        if (!active) return;
        if (caught instanceof DOMException && caught.name === 'AbortError') return;
        setError(errorMessage(caught));
        setPhase('error');
      }
    })();
    return () => {
      active = false;
      controller.abort();
    };
  }, [hydrate, reloadKey]);

  // ---------- 组卷 ----------
  const start = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const created = await apiPost<ExamPayload>('/api/exams', { subjectId, durationMin });
      hydrate(created);
      setBusy(false);
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }, [subjectId, durationMin, hydrate]);

  // ---------- 作答（考试中不判分） ----------
  const select = useCallback(
    (key: string) => {
      if (!current || !exam) return;
      const previous = answers[current.id] ?? [];
      const next =
        current.type === 'multiple'
          ? previous.includes(key)
            ? previous.filter((item) => item !== key)
            : [...previous, key]
          : [key];
      const merged = { ...answers, [current.id]: next };
      if (!firstAnsweredAt.current && next.length && !Object.values(answers).some((value) => value.length > 0)) {
        firstAnsweredAt.current = new Date().toISOString();
        writeJson(STORAGE_KEYS.examFirstAnswer(exam.id), firstAnsweredAt.current);
        void apiPost(`/api/exams/${exam.id}/first-answer`, {}).catch(() => {
          // 离线时保留首答时间，交卷请求会一并补传。
        });
      }
      setAnswers(merged);
      writeJson(STORAGE_KEYS.examAnswers(exam.id), merged);
    },
    [current, exam, answers],
  );

  const toggleMark = useCallback(() => {
    if (!current || !exam) return;
    setMarks((previous) => {
      const next = new Set(previous);
      if (next.has(current.id)) next.delete(current.id);
      else next.add(current.id);
      writeJson(STORAGE_KEYS.examMarks(exam.id), Array.from(next));
      return next;
    });
  }, [current, exam]);

  const answeredCount = useMemo(
    () => questions.filter((question) => (answers[question.id] ?? []).length > 0).length,
    [questions, answers],
  );

  // ---------- 交卷 ----------
  const submit = useCallback(
    async (auto: boolean) => {
      if (!exam || submittedRef.current) return;
      submittedRef.current = true;
      setSubmitting(true);
      setConfirmOpen(false);
      if (auto) setAutoNotice(true);
      try {
        const result = await apiPost<ExamSubmitResult>(`/api/exams/${exam.id}/submit`, {
          answers,
          clientSubmittedAt: new Date().toISOString(),
          firstAnsweredAt: firstAnsweredAt.current ?? undefined,
        });
        removeKey(STORAGE_KEYS.examAnswers(exam.id));
        removeKey(STORAGE_KEYS.examMarks(exam.id));
        removeKey(STORAGE_KEYS.examFirstAnswer(exam.id));
        window.location.assign(result.resultUrl);
      } catch (caught) {
        if (caught instanceof ApiError && caught.code === 'EXAM_EXPIRED') {
          const details = caught.details as { resultUrl?: string } | null;
          removeKey(STORAGE_KEYS.examAnswers(exam.id));
          removeKey(STORAGE_KEYS.examMarks(exam.id));
          removeKey(STORAGE_KEYS.examFirstAnswer(exam.id));
          window.location.assign(details?.resultUrl ?? `/result?exam=${exam.id}`);
          return;
        }
        submittedRef.current = false;
        setSubmitting(false);
        setError(errorMessage(caught));
      }
    },
    [exam, answers],
  );

  const onExpire = useCallback(() => {
    void submit(true);
  }, [submit]);

  useEffect(() => {
    if (phase !== 'taking') return;
    // 浏览器接管刷新、后退和关闭标签页时的文案，站内链接可给出具体原因。
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (submittedRef.current) return;
      event.preventDefault();
      event.returnValue = '离开后考试仍会继续计时';
    };
    const onLink = (event: MouseEvent) => {
      const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
      if (modified || event.defaultPrevented || event.button !== 0 || submittedRef.current) return;
      const link = event.target instanceof Element
        ? event.target.closest<HTMLAnchorElement>('a[href]:not([download])')
        : null;
      if (!link || (link.target && link.target !== '_self')) return;
      const here = window.location;
      if (link.hash && link.origin === here.origin && link.pathname === here.pathname && link.search === here.search) return;
      if (!window.confirm('离开后考试仍会继续计时。确定离开吗？')) {
        event.preventDefault();
        return;
      }
      window.removeEventListener('beforeunload', beforeUnload);
    };
    const listen = () => window.addEventListener('beforeunload', beforeUnload);
    listen();
    window.addEventListener('pageshow', listen);
    document.addEventListener('click', onLink);
    return () => {
      window.removeEventListener('pageshow', listen);
      window.removeEventListener('beforeunload', beforeUnload);
      document.removeEventListener('click', onLink);
    };
  }, [phase]);

  // ---------- 渲染 ----------
  if (phase === 'loading') {
    return (
      <div className="flex flex-col gap-4 py-4">
        <Skeleton height="20px" width="40%" />
        <Skeleton height="48px" />
        <Skeleton height="120px" />
      </div>
    );
  }

  if (phase === 'error') {
    return (
      <div className="py-10">
        <ErrorLine message={error ?? '加载失败'} onRetry={() => setReloadKey((v) => v + 1)} />
      </div>
    );
  }

  if (phase === 'intro' || !payload || !exam || !current) {
    return (
      <ExamIntroCard
        subjectId={subjectId}
        durationMin={durationMin}
        busy={busy}
        error={error}
        onSubjectChange={(next) => {
          setSubjectId(next);
          setDurationMin(EXAM_PRESETS[next].defaultDurationMin);
        }}
        onDurationChange={setDurationMin}
        onStart={() => void start()}
      />
    );
  }

  const currentPassage = current.passageId
    ? (payload.passages.find((passage) => passage.id === current.passageId) ?? null)
    : null;
  const marked = marks.has(current.id);
  const answered = (answers[current.id] ?? []).length > 0;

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
          <ExamTimer
            expiresAt={exam.expiresAt}
            answered={answeredCount}
            total={total}
            onExpire={onExpire}
          />

          {autoNotice ? (
            <p className="mt-2 rounded-control border border-wrong-line bg-wrong-soft px-4 py-2 text-aux text-wrong">
              时间到，已自动交卷
            </p>
          ) : null}

          <div className="pt-4">
            <QuestionCard question={current} selected={answers[current.id] ?? []} result={null} onSelect={select} />

            <div className="mt-4 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setIndex((value) => Math.max(0, value - 1))}
                disabled={index === 0}
                className="flex min-h-[44px] items-center rounded-control px-2 text-aux text-ink-2 disabled:text-line"
              >
                ← 上一题
              </button>
              <button
                type="button"
                onClick={toggleMark}
                aria-pressed={marked}
                className={`flex min-h-[44px] items-center rounded-control px-2 text-aux ${
                  marked ? 'text-brand' : 'text-ink-2'
                }`}
              >
                {marked ? '★ 已标记' : '☆ 标记'}
              </button>
              <button
                type="button"
                onClick={() => setIndex((value) => Math.min(total - 1, value + 1))}
                disabled={index + 1 >= total}
                className="flex min-h-[44px] items-center rounded-control px-2 text-aux text-brand disabled:text-line"
              >
                下一题 →
              </button>
            </div>

            {answered ? null : <p className="mt-2 text-tiny text-ink-2">本题未作答，可以直接跳过</p>}
            {error ? <ErrorLine message={error} /> : null}
          </div>
        </div>

        <aside className="hidden md:block md:w-[220px] md:shrink-0 md:sticky md:top-[calc(52px+var(--safe-t))]">
          <div className="rounded-card border border-line bg-white p-4">
            <p className="mb-2 text-tiny text-ink-2">
              答题卡 {answeredCount}/{total}
            </p>
            <div className="max-h-[52dvh] overflow-y-auto">
              <ExamSheet
                questions={questions}
                answers={answers}
                marks={marks}
                index={index}
                onPick={setIndex}
              />
            </div>
            <button
              type="button"
              onClick={() => setConfirmOpen(true)}
              className="mt-4 flex h-[44px] w-full items-center justify-center rounded-control bg-brand text-aux font-medium text-white active:bg-brand-press"
            >
              交卷
            </button>
          </div>
        </aside>
      </div>

      <ActionBar
        variant="exam"
        left={<BarButton label={marked ? '★ 标记' : '☆ 标记'} onClick={toggleMark} active={marked} />}
        center={
          <BarButton
            label={`答题卡 ${answeredCount}/${total}`}
            onClick={() => setSheetOpen(true)}
          />
        }
        right={
          <button
            type="button"
            onClick={() => setConfirmOpen(true)}
            className="flex min-h-[44px] items-center justify-center rounded-control bg-brand px-4 text-aux font-medium text-white active:bg-brand-press"
          >
            交卷
          </button>
        }
      />

      <BottomSheet open={sheetOpen} onClose={() => setSheetOpen(false)} title="答题卡">
        <ExamSheet
          questions={questions}
          answers={answers}
          marks={marks}
          index={index}
          onPick={(nextIndex) => {
            setIndex(nextIndex);
            setSheetOpen(false);
          }}
        />
      </BottomSheet>

      <SubmitConfirm
        open={confirmOpen}
        unanswered={total - answeredCount}
        answered={answeredCount}
        total={total}
        busy={submitting}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => void submit(false)}
      />
    </>
  );
}

export default ExamApp;
