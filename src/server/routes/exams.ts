/**
 * 模拟考试路由（ARCHITECTURE 4.3.6 / 5.3 / PRD 8）。
 *
 * 计时唯一基准在服务端：started_at + duration_sec = expires_at。
 * 考试中不判分、不下发答案；交卷统一判分（幂等）。
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { EXAM_PRESETS } from '../../shared/constants.ts';
import type { ExamResult, ExamSubmitResult, SubjectId } from '../../shared/types.ts';
import { readJsonBody, requireUserId } from '../context.ts';
import type { AppEnv } from '../context.ts';
import * as attemptsDb from '../db/attempts.ts';
import * as examsDb from '../db/exams.ts';
import type { ExamRow } from '../db/exams.ts';
import { tx } from '../db/index.ts';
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

const submitSchema = z.object({
  answers: z.record(z.union([z.array(z.string()), z.string()])).optional(),
  clientSubmittedAt: z.string().optional(),
  firstAnsweredAt: z.string().datetime().optional().catch(undefined),
});

function toAnswerMap(raw: Record<string, string[] | string> | undefined): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!raw) return out;
  for (const [key, value] of Object.entries(raw)) {
    out[key] = Array.isArray(value) ? value.map((item) => String(item)) : [String(value)];
  }
  return out;
}

/** 历史交卷只有统一判分时间，无法据此还原首答时刻。 */
function answeringSeconds(first: string | null, end: string, hasAnswers: boolean): number | null {
  if (first) return diffSeconds(first, end);
  return hasAnswers ? null : 0;
}

/** 已交卷：直接从 attempts 复算计数，保证幂等返回 */
function storedResult(exam: ExamRow, userId: string): ExamSubmitResult {
  const rows = attemptsDb.listByExam(exam.id, userId);
  const correct = rows.filter((row) => row.is_correct === 1).length;
  const answered = rows.filter((row) => attemptsDb.answerOf(row).length > 0).length;
  // 与首次交卷同口径：wrongCount 只算「作答了且答错」
  const wrongCount = rows.filter(
    (row) => row.is_correct === 0 && attemptsDb.answerOf(row).length > 0,
  ).length;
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

interface SubmitOptions {
  exam: ExamRow;
  userId: string;
  answers: Record<string, string[]>;
  auto: boolean;
  firstAnsweredAt?: string;
}

/** 统一判分（幂等）：交卷 / 超时自动交卷共用 */
function submitExam(options: SubmitOptions): ExamSubmitResult {
  const { exam, userId, answers, auto } = options;
  if (exam.submitted_at) return storedResult(exam, userId);

  const questionIds = examsDb.parseQuestionIds(exam);
  const paper = examsDb.parsePaper(exam);
  const at = nowIso();
  const submittedAt = auto ? exam.expires_at : at;
  const localFirst = options.firstAnsweredAt;
  const localTime = Date.parse(localFirst ?? '');
  const withinExam = localTime >= Date.parse(exam.started_at) && localTime <= Date.parse(submittedAt);
  const firstAnsweredAt = exam.first_answered_at ?? (withinExam && localFirst ? localFirst : null);

  const graded = tx(() => {
    let score = 0;
    let correctCount = 0;
    let answered = 0;
    let wrongAnswered = 0;
    for (const questionId of questionIds) {
      const question = questionsDb.getWithAnswer(questionId);
      if (!question) continue;
      const userAnswer = normalizeAnswer(answers[questionId], question.type);
      const isCorrect = grade(question, userAnswer);
      attemptsDb.insert({
        userId,
        questionId,
        groupId: null,
        examId: exam.id,
        userAnswer,
        isCorrect,
        mode: 'exam',
        at,
      });
      // 只有「真的作答了并且答错」才进错题本；未作答仍记 is_correct=0（算错分），但不污染错题本
      if (!isCorrect && userAnswer.length > 0) {
        wrongBookDb.upsertWrong(userId, questionId, at);
        wrongAnswered += 1;
      }
      if (userAnswer.length > 0) answered += 1;
      if (isCorrect) {
        correctCount += 1;
        score += paper.points[questionId] ?? 0;
      }
    }
    const passed = score >= exam.pass_line;
    examsDb.markSubmitted({
      id: exam.id,
      score,
      passed,
      submittedAt,
      firstAnsweredAt,
      autoSubmitted: auto,
      answers,
    });
    return { score, passed, correctCount, answered, wrongAnswered };
  });

  return {
    examId: exam.id,
    score: graded.score,
    total: exam.total,
    passed: graded.passed,
    correct: graded.correctCount,
    // 口径与结果页 wrongItems 一致：只算「作答了且答错」的，未作答单列在 unanswered
    wrongCount: graded.wrongAnswered,
    unanswered: Math.max(0, questionIds.length - graded.answered),
    usedSec: answeringSeconds(firstAnsweredAt, submittedAt, graded.answered > 0),
    autoSubmitted: auto,
    resultUrl: `/result?exam=${exam.id}`,
  };
}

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
    submitExam({ exam: active, userId, answers: examsDb.parseAnswers(active), auto: true });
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
      savedAnswers: {},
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
    submitExam({ exam: active, userId, answers: examsDb.parseAnswers(active), auto: true });
    const refreshed = examsDb.get(active.id, userId) ?? active;
    return ok(c, { exam: examsDb.toDTO(refreshed), remainingSec: 0, autoSubmitted: true });
  }
  return ok(c, { exam: examsDb.toDTO(active), remainingSec: diffSeconds(now, active.expires_at) });
});

/** 考试详情（续考恢复，不含答案） */
examRoutes.get('/:id', (c) => {
  const userId = requireUserId(c);
  const exam = examsDb.get(c.req.param('id'), userId);
  if (!exam) throw new AppError('NOT_FOUND', '考试不存在');

  const now = nowIso();
  let row = exam;
  let remainingSec = 0;
  let autoSubmitted = false;
  if (!exam.submitted_at) {
    if (hasReached(exam.expires_at, now)) {
      submitExam({ exam, userId, answers: examsDb.parseAnswers(exam), auto: true });
      row = examsDb.get(exam.id, userId) ?? exam;
      autoSubmitted = true;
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
    savedAnswers: examsDb.parseAnswers(row),
    remainingSec,
    autoSubmitted,
  });
});

/** 首次选答案即记时，离开页面后由服务端自动交卷也能计算用时。 */
examRoutes.post('/:id/first-answer', (c) => {
  examsDb.recordFirstAnswer(c.req.param('id'), requireUserId(c), nowIso());
  return ok(c, {});
});

/** 交卷（幂等） */
examRoutes.post('/:id/submit', async (c) => {
  const userId = requireUserId(c);
  const body = submitSchema.parse(await readJsonBody(c));
  const exam = examsDb.get(c.req.param('id'), userId);
  if (!exam) throw new AppError('NOT_FOUND', '考试不存在');

  const answers = toAnswerMap(body.answers);
  const now = nowIso();
  const expired = !exam.submitted_at && hasReached(exam.expires_at, now);

  const result = submitExam({ exam, userId, answers, auto: expired, firstAnsweredAt: body.firstAnsweredAt });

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
  const exam = examsDb.get(c.req.param('id'), userId);
  if (!exam) throw new AppError('NOT_FOUND', '未找到该次考试记录');
  if (!exam.submitted_at) {
    throw new AppError('CONFLICT', '考试尚未交卷', { examId: exam.id });
  }

  const questionIds = examsDb.parseQuestionIds(exam);
  const rows = attemptsDb.listByExam(exam.id, userId);
  const attemptByQuestion = new Map(
    rows.map((row) => [
      row.question_id,
      { userAnswer: attemptsDb.answerOf(row), isCorrect: row.is_correct === 1 },
    ]),
  );

  const outcomes: PerQuestionOutcome[] = [];
  for (const questionId of questionIds) {
    const question = questionsDb.getWithAnswer(questionId);
    if (!question) continue;
    const attempt = attemptByQuestion.get(questionId);
    outcomes.push({
      question,
      attempt: attempt && attempt.userAnswer.length > 0 ? attempt : null,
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
    usedSec: answeringSeconds(exam.first_answered_at, exam.submitted_at, outcomes.some((row) => row.attempt !== null)),
    autoSubmitted: exam.auto_submitted === 1,
    submittedAt: exam.submitted_at,
    paper: examsDb.parsePaper(exam),
    outcomes,
  });
  return ok(c, result);
});
