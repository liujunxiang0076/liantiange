/**
 * 模拟考试路由（ARCHITECTURE 4.3.6 / 5.3 / PRD 8）。
 *
 * 计时唯一基准在服务端：started_at + duration_sec = expires_at。
 * 考试中不判分、不下发答案；交卷统一判分（幂等）。
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { EXAM_PRESETS } from '../../shared/constants.ts';
import type { ExamAnswerChanges, ExamResult, ExamSubmitResult, SubjectId } from '../../shared/types.ts';
import { readJsonBody, requireUserId } from '../context.ts';
import type { AppEnv } from '../context.ts';
import * as attemptsDb from '../db/attempts.ts';
import * as examsDb from '../db/exams.ts';
import type { ExamRow } from '../db/exams.ts';
import { immediateTransaction } from '../db/index.ts';
import * as questionsDb from '../db/questions.ts';
import * as subjectsDb from '../db/subjects.ts';
import * as wrongBookDb from '../db/wrong-book.ts';
import { grade, normalizeAnswer } from '../lib/grading.ts';
import { buildPaper } from '../lib/papers.ts';
import { buildExamResult } from '../lib/result.ts';
import type { PerQuestionOutcome } from '../lib/result.ts';
import { addSeconds, diffSeconds, hasReached, nowIso } from '../lib/time.ts';
import { requireSession } from '../middleware/auth.ts';
import { AppError } from '../middleware/error.ts';
import { fail, ok } from '../respond.ts';
import { buildQuestionsPayload } from './questions.ts';

export const examRoutes = new Hono<AppEnv>();

examRoutes.use('*', requireSession);

const subjectEnum = z.enum(['autocontrol', 'english4']);

const createSchema = z.object({
  subjectId: subjectEnum,
  durationMin: z.number().int().min(10).max(240).optional(),
});

const changesSchema = z.record(z.object({
  version: z.number().int().positive().safe(),
  value: z.array(z.string()),
}));
const firstTimeSchema = z.string().datetime().optional().catch(undefined);
const draftSchema = z.object({ changes: changesSchema, firstAnsweredAt: firstTimeSchema });
const submitSchema = z.object({
  changes: changesSchema.optional(),
  answers: z.record(z.union([z.array(z.string()), z.string()])).optional(),
  firstAnsweredAt: firstTimeSchema,
});

function requireExam(id: string, userId: string): ExamRow {
  const exam = examsDb.get(id, userId);
  if (!exam) throw new AppError('NOT_FOUND', '考试不存在');
  return exam;
}

/** 历史交卷只有统一判分时间，无法据此还原首答时刻。 */
function answeringSeconds(first: string | null, end: string, hasAnswers: boolean): number | null {
  if (first) return diffSeconds(first, end);
  return hasAnswers ? null : 0;
}

function validFirstTime(exam: ExamRow, hint: string | undefined, at: string): string | null {
  if (!hint) return null;
  const time = Date.parse(hint);
  return time >= Date.parse(exam.started_at) && time <= Date.parse(at) ? hint : null;
}

/** 首次和重复交卷都从已入库流水计算计数。 */
function storedResult(exam: ExamRow, userId: string): ExamSubmitResult {
  const rows = attemptsDb.listByExam(exam.id, userId);
  const correct = rows.filter((row) => row.is_correct === 1).length;
  const answered = rows.filter((row) => attemptsDb.answerOf(row).length > 0).length;
  const wrongCount = answered - correct;
  return {
    examId: exam.id,
    score: exam.score ?? 0,
    total: exam.total,
    passed: exam.passed === 1,
    correct,
    wrongCount,
    unanswered: Math.max(0, rows.length - answered),
    usedSec: answeringSeconds(exam.first_answered_at, exam.submitted_at ?? nowIso(), answered > 0),
    autoSubmitted: exam.auto_submitted === 1,
    resultUrl: `/result?exam=${exam.id}`,
  };
}

/** 在同一个写事务里读取已确认的卷面、逐题记账并封卷。 */
function gradeConfirmedExam(exam: ExamRow, auto: boolean, at: string): void {
  const answers = examsDb.parseAnswers(exam);
  const paper = examsDb.parsePaper(exam);
  let score = 0;
  for (const questionId of examsDb.parseQuestionIds(exam)) {
    const question = questionsDb.getWithAnswer(questionId);
    if (!question) continue;
    const userAnswer = normalizeAnswer(answers[questionId], question.type);
    const isCorrect = grade(question, userAnswer);
    attemptsDb.insert({
      userId: exam.user_id, questionId, groupId: null, examId: exam.id,
      userAnswer, isCorrect, mode: 'exam', at,
    });
    if (!isCorrect && userAnswer.length > 0) wrongBookDb.upsertWrong(exam.user_id, questionId, at);
    if (isCorrect) score += paper.points[questionId] ?? 0;
  }
  examsDb.markSubmitted({
    id: exam.id, score, passed: score >= exam.pass_line,
    submittedAt: auto ? exam.expires_at : at, autoSubmitted: auto,
  });
}

const submitExam = immediateTransaction((id: string, userId: string, body?: z.infer<typeof submitSchema>) => {
  let exam = requireExam(id, userId);
  if (exam.submitted_at) return { result: storedResult(exam, userId), expired: false };
  const at = nowIso();
  const expired = hasReached(exam.expires_at, at);
  if (!expired && body) {
    const changes: ExamAnswerChanges = { ...body.changes };
    // 旧页面仍可在截止前交卷。无版本号的快照只能补入服务端从未确认的题。
    const saved = examsDb.parseAnswers(exam);
    for (const [qid, value] of Object.entries(body.answers ?? {})) {
      if (!Object.hasOwn(saved, qid) && !Object.hasOwn(changes, qid)) {
        changes[qid] = { version: 1, value: Array.isArray(value) ? value : [value] };
      }
    }
    const first = validFirstTime(exam, body.firstAnsweredAt, at);
    if (Object.keys(changes).length || first) {
      examsDb.saveAnswers(exam, changes, first);
      exam = requireExam(id, userId);
    }
  }
  gradeConfirmedExam(exam, expired, at);
  return { result: storedResult(requireExam(id, userId), userId), expired };
});

/** 组卷 + 开考 */
examRoutes.post('/', async (c) => {
  const userId = requireUserId(c);
  const body = createSchema.parse(await readJsonBody(c));
  const now = nowIso();

  const active = examsDb.findActive(userId);
  if (active) {
    if (!hasReached(active.expires_at, now)) {
      throw new AppError('CONFLICT', '已有未交卷考试', { examId: active.id });
    }
    // 已超时：先按超时时刻自动交卷，再允许开新卷
    submitExam(active.id, userId);
  }

  const preset = EXAM_PRESETS[body.subjectId];
  const durationMin = body.durationMin ?? preset.defaultDurationMin;
  const built = buildPaper(body.subjectId);

  const row = examsDb.create({
    userId,
    subjectId: body.subjectId as SubjectId,
    paper: built.paper,
    questionIds: built.questionIds,
    total: preset.totalScore,
    passLine: preset.passLine,
    durationSec: durationMin * 60,
    startedAt: now,
    expiresAt: addSeconds(now, durationMin * 60),
  });

  const payload = buildQuestionsPayload(built.questionIds);
  return ok(
    c,
    {
      exam: examsDb.toDTO(row),
      structure: built.sections,
      passages: payload.passages,
      questions: payload.questions,
      ...examsDb.readDraft(row),
    },
    201,
  );
});

/** 进行中考试（续考 / 超时自动交卷） */
examRoutes.get('/active', (c) => {
  const userId = requireUserId(c);
  const active = examsDb.findActive(userId);
  if (!active) return ok(c, { exam: null, remainingSec: 0 });

  const now = nowIso();
  if (hasReached(active.expires_at, now)) {
    submitExam(active.id, userId);
    const refreshed = requireExam(active.id, userId);
    return ok(c, { exam: examsDb.toDTO(refreshed), remainingSec: 0, autoSubmitted: refreshed.auto_submitted === 1 });
  }
  return ok(c, { exam: examsDb.toDTO(active), remainingSec: diffSeconds(now, active.expires_at) });
});

/** 考试详情（续考恢复，不含答案） */
examRoutes.get('/:id', (c) => {
  const userId = requireUserId(c);
  const exam = requireExam(c.req.param('id'), userId);

  const now = nowIso();
  let row = exam;
  let remainingSec = 0;
  let autoSubmitted = false;
  if (!exam.submitted_at) {
    if (hasReached(exam.expires_at, now)) {
      submitExam(exam.id, userId);
      row = requireExam(exam.id, userId);
      autoSubmitted = row.auto_submitted === 1;
    } else {
      remainingSec = diffSeconds(now, exam.expires_at);
    }
  }

  const questionIds = examsDb.parseQuestionIds(row);
  const payload = buildQuestionsPayload(questionIds);
  return ok(c, {
    exam: examsDb.toDTO(row),
    structure: examsDb.parsePaper(row).sections,
    passages: payload.passages,
    questions: payload.questions,
    ...examsDb.readDraft(row),
    remainingSec,
    autoSubmitted,
  });
});

/** 首次选答案即记时，离开页面后由服务端自动交卷也能计算用时。 */
examRoutes.post('/:id/first-answer', (c) => {
  examsDb.recordFirstAnswer(c.req.param('id'), requireUserId(c), nowIso());
  return ok(c, {});
});

const saveDraft = immediateTransaction((id: string, userId: string, body: z.infer<typeof draftSchema>) => {
  const exam = requireExam(id, userId);
  const at = nowIso();
  const details = { resultUrl: `/result?exam=${id}` };
  if (exam.submitted_at) throw new AppError('CONFLICT', '考试已交卷', details);
  if (hasReached(exam.expires_at, at)) {
    throw new AppError('EXAM_EXPIRED', '考试时间已到', details);
  }
  const hasSelection = Object.values(body.changes).some(change => change.value.length > 0);
  const first = validFirstTime(exam, body.firstAnsweredAt, at) ?? (hasSelection ? at : null);
  return examsDb.saveAnswers(exam, body.changes, first);
});

/** 批量确认本次改动的题。回传服务端版本，晚到的请求也能恢复正确选项。 */
examRoutes.post('/:id/answers', async (c) => {
  const body = draftSchema.parse(await readJsonBody(c));
  return ok(c, saveDraft(c.req.param('id'), requireUserId(c), body));
});

/** 交卷（幂等） */
examRoutes.post('/:id/submit', async (c) => {
  const body = submitSchema.parse(await readJsonBody(c));
  const { result, expired } = submitExam(c.req.param('id'), requireUserId(c), body);
  if (expired) {
    return fail(c, 'EXAM_EXPIRED', '已按超时时刻判分', {
      autoSubmitted: true,
      resultUrl: result.resultUrl,
    });
  }
  return ok(c, result);
});

/** 考试结果页数据 */
examRoutes.get('/:id/result', (c) => {
  const userId = requireUserId(c);
  let exam = requireExam(c.req.param('id'), userId);
  if (!exam.submitted_at) {
    if (!hasReached(exam.expires_at, nowIso())) {
      throw new AppError('CONFLICT', '考试尚未交卷', { examId: exam.id });
    }
    submitExam(exam.id, userId);
    exam = requireExam(exam.id, userId);
  }

  const questionIds = examsDb.parseQuestionIds(exam);
  const rows = attemptsDb.listByExam(exam.id, userId);
  const attemptByQuestion = attemptsDb.resultAnswers(rows);

  const outcomes: PerQuestionOutcome[] = [];
  for (const questionId of questionIds) {
    const question = questionsDb.getWithAnswer(questionId);
    if (!question) continue;
    outcomes.push({
      question,
      attempt: attemptByQuestion.get(questionId) ?? null,
    });
  }

  const subject = subjectsDb.getById(exam.subject_id);
  const result: ExamResult = buildExamResult({
    examId: exam.id,
    subjectId: exam.subject_id,
    subjectName: subject?.name ?? exam.subject_id,
    score: exam.score ?? 0,
    total: exam.total,
    passed: exam.passed === 1,
    passLine: exam.pass_line,
    usedSec: answeringSeconds(exam.first_answered_at, exam.submitted_at ?? exam.expires_at, outcomes.some((row) => row.attempt !== null)),
    autoSubmitted: exam.auto_submitted === 1,
    submittedAt: exam.submitted_at,
    paper: examsDb.parsePaper(exam),
    outcomes,
  });
  return ok(c, result);
});
