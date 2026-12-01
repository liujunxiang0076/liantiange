/**
 * exams 表访问层（卷面 / 答案草稿 / 交卷结果）。
 */
import { db } from './index.ts';
import type { ExamAnswerChanges, ExamDraft, ExamDTO, ExamPaper, ExamSection, SubjectId } from '../../shared/types.ts';
import { newExamId } from '../lib/id.ts';
import { nowIso } from '../lib/time.ts';
import { AppError } from '../middleware/error.ts';

export interface ExamRow {
  id: string;
  user_id: string;
  subject_id: SubjectId;
  paper: string;
  question_ids: string;
  answers: string;
  answer_versions: string;
  score: number | null;
  total: number;
  passed: number | null;
  pass_line: number;
  duration_sec: number;
  started_at: string;
  first_answered_at: string | null;
  expires_at: string;
  submitted_at: string | null;
  auto_submitted: number;
  created_at: string;
}

const COLUMNS =
  'id, user_id, subject_id, paper, question_ids, answers, answer_versions, score, total, passed, pass_line, duration_sec, started_at, first_answered_at, expires_at, submitted_at, auto_submitted, created_at';

function parseJsonArray(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map((item) => String(item));
    return [];
  } catch {
    return [];
  }
}

export function parseQuestionIds(row: ExamRow): string[] {
  return parseJsonArray(row.question_ids);
}

export function parsePaper(row: ExamRow): ExamPaper {
  try {
    const parsed: unknown = JSON.parse(row.paper);
    if (typeof parsed !== 'object' || parsed === null) {
      return { sections: [], points: {} };
    }
    const record = parsed as { sections?: unknown; points?: unknown };
    const sections = Array.isArray(record.sections) ? (record.sections as ExamSection[]) : [];
    const points =
      typeof record.points === 'object' && record.points !== null
        ? (record.points as Record<string, number>)
        : {};
    return { sections, points };
  } catch {
    return { sections: [], points: {} };
  }
}

export function parseAnswers(row: ExamRow): Record<string, string[]> {
  try {
    const parsed: unknown = JSON.parse(row.answers);
    if (typeof parsed !== 'object' || parsed === null) return {};
    const out: Record<string, string[]> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(value)) out[key] = value.map((item) => String(item));
    }
    return out;
  } catch {
    return {};
  }
}

export function toDTO(row: ExamRow): ExamDTO {
  return {
    id: row.id,
    subjectId: row.subject_id,
    total: row.total,
    passLine: row.pass_line,
    durationSec: row.duration_sec,
    startedAt: row.started_at,
    expiresAt: row.expires_at,
    submittedAt: row.submitted_at,
    autoSubmitted: row.auto_submitted === 1,
    score: row.score,
    passed: row.passed === null ? null : row.passed === 1,
    questionCount: parseQuestionIds(row).length,
  };
}

export interface CreateExamInput {
  userId: string;
  subjectId: SubjectId;
  paper: ExamPaper;
  questionIds: string[];
  total: number;
  passLine: number;
  durationSec: number;
  startedAt: string;
  expiresAt: string;
}

export function create(input: CreateExamInput): ExamRow {
  const row: ExamRow = {
    id: newExamId(),
    user_id: input.userId,
    subject_id: input.subjectId,
    paper: JSON.stringify(input.paper),
    question_ids: JSON.stringify(input.questionIds),
    answers: '{}',
    answer_versions: '{}',
    score: null,
    total: input.total,
    passed: null,
    pass_line: input.passLine,
    duration_sec: input.durationSec,
    started_at: input.startedAt,
    first_answered_at: null,
    expires_at: input.expiresAt,
    submitted_at: null,
    auto_submitted: 0,
    created_at: nowIso(),
  };
  db.prepare(
    `INSERT INTO exams
      (id, user_id, subject_id, paper, question_ids, answers, score, total, passed, pass_line, duration_sec, started_at, expires_at, submitted_at, auto_submitted, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.id,
    row.user_id,
    row.subject_id,
    row.paper,
    row.question_ids,
    row.answers,
    row.score,
    row.total,
    row.passed,
    row.pass_line,
    row.duration_sec,
    row.started_at,
    row.expires_at,
    row.submitted_at,
    row.auto_submitted,
    row.created_at,
  );
  return row;
}

export function get(id: string, userId: string): ExamRow | null {
  const row = db
    .prepare(`SELECT ${COLUMNS} FROM exams WHERE id = ? AND user_id = ?`)
    .get(id, userId) as ExamRow | undefined;
  return row ?? null;
}

/** 进行中（未交卷）考试，取最新一场 */
export function findActive(userId: string): ExamRow | null {
  const row = db
    .prepare(
      `SELECT ${COLUMNS} FROM exams
        WHERE user_id = ? AND submitted_at IS NULL
        ORDER BY created_at DESC LIMIT 1`,
    )
    .get(userId) as ExamRow | undefined;
  return row ?? null;
}

export function readDraft(exam: ExamRow): ExamDraft {
  return { savedAnswers: parseAnswers(exam), answerVersions: JSON.parse(exam.answer_versions) };
}

/** 调用方在写事务内确认归属与截止时间。同一版本重传时，以首次确认的选择为准。 */
export function saveAnswers(exam: ExamRow, changes: ExamAnswerChanges, firstAnsweredAt: string | null): ExamDraft {
  const draft = readDraft(exam);
  const onPaper = new Set(parseQuestionIds(exam));
  let changed = false;
  for (const [id, { version, value }] of Object.entries(changes)) {
    if (!onPaper.has(id)) throw new AppError('INVALID_INPUT', '草稿中含有本场以外的题目');
    if (version <= (draft.answerVersions[id] ?? 0)) continue;
    draft.savedAnswers[id] = value;
    draft.answerVersions[id] = version;
    changed = true;
  }
  if (changed || (firstAnsweredAt && !exam.first_answered_at)) {
    db.prepare(
      `UPDATE exams SET answers = ?, answer_versions = ?, first_answered_at = COALESCE(first_answered_at, ?)
        WHERE id = ?`,
    ).run(JSON.stringify(draft.savedAnswers), JSON.stringify(draft.answerVersions), firstAnsweredAt, exam.id);
  }
  return draft;
}

export function recordFirstAnswer(id: string, userId: string, at: string): void {
  db.prepare(
    `UPDATE exams SET first_answered_at = ?
      WHERE id = ? AND user_id = ? AND first_answered_at IS NULL
        AND submitted_at IS NULL AND expires_at > ?`,
  ).run(at, id, userId, at);
}

export interface SubmitInput {
  id: string;
  score: number;
  passed: boolean;
  submittedAt: string;
  autoSubmitted: boolean;
}

export function markSubmitted(input: SubmitInput): void {
  db.prepare(
    `UPDATE exams
        SET score = ?, passed = ?, submitted_at = ?, auto_submitted = ?
      WHERE id = ?`,
  ).run(
    input.score,
    input.passed ? 1 : 0,
    input.submittedAt,
    input.autoSubmitted ? 1 : 0,
    input.id,
  );
}

export function recentSubmitted(userId: string, limit: number): ExamRow[] {
  return db
    .prepare(
      `SELECT ${COLUMNS} FROM exams
        WHERE user_id = ? AND submitted_at IS NOT NULL
        ORDER BY submitted_at DESC LIMIT ?`,
    )
    .all(userId, limit) as ExamRow[];
}
