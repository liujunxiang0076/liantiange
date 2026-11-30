/**
 * 结果页数据装配（练习组 / 考试共用）。
 * 现算：attempts + questions，不落结果表（ARCHITECTURE 12「明确的取舍」）。
 */
import { TYPE_META } from '../../shared/constants.ts';
import type {
  ExamResult,
  GroupResult,
  QuestionType,
  ResultByTypeRow,
  ResultWrongItem,
  SubjectId,
} from '../../shared/types.ts';

export interface ResultQuestion {
  id: string;
  type: QuestionType;
  stem: string;
  answer: string[];
}

export interface ResultAttempt {
  userAnswer: string[];
  isCorrect: boolean;
}

export interface PerQuestionOutcome {
  question: ResultQuestion;
  attempt: ResultAttempt | null;
}

/** 按题型小结：已按错误数降序（PRD 5.4：错得最多的题型排第一） */
export function aggregateByType(
  outcomes: PerQuestionOutcome[],
  points?: Record<string, number>,
): ResultByTypeRow[] {
  const buckets = new Map<QuestionType, ResultByTypeRow>();
  for (const outcome of outcomes) {
    const type = outcome.question.type;
    const row =
      buckets.get(type) ??
      {
        type,
        label: TYPE_META[type].label,
        total: 0,
        correct: 0,
        accuracy: 0,
        wrong: 0,
        ...(points ? { score: 0, fullScore: 0 } : {}),
      };
    row.total += 1;
    if (points) {
      const value = points[outcome.question.id] ?? 0;
      row.fullScore = (row.fullScore ?? 0) + value;
      if (outcome.attempt?.isCorrect) row.score = (row.score ?? 0) + value;
    }
    if (outcome.attempt?.isCorrect) row.correct += 1;
    buckets.set(type, row);
  }
  const rows = [...buckets.values()].map((row) => ({
    ...row,
    wrong: row.total - row.correct,
    accuracy: row.total > 0 ? row.correct / row.total : 0,
  }));
  rows.sort((a, b) => b.wrong - a.wrong || a.label.localeCompare(b.label));
  return rows;
}

export function collectWrongItems(outcomes: PerQuestionOutcome[]): ResultWrongItem[] {
  return outcomes
    .filter((outcome) => outcome.attempt !== null && !outcome.attempt.isCorrect)
    .map((outcome) => ({
      questionId: outcome.question.id,
      stem: outcome.question.stem,
      type: outcome.question.type,
      userAnswer: outcome.attempt?.userAnswer ?? [],
      answer: outcome.question.answer,
    }));
}

export interface GroupResultInput {
  groupId: string;
  subjectId: SubjectId;
  subjectName: string;
  total: number;
  usedSec: number;
  outcomes: PerQuestionOutcome[];
}

export function buildGroupResult(input: GroupResultInput): GroupResult {
  const answered = input.outcomes.filter((outcome) => outcome.attempt !== null).length;
  const correct = input.outcomes.filter((outcome) => outcome.attempt?.isCorrect).length;
  const byType = aggregateByType(input.outcomes);
  const accuracy = input.total > 0 ? correct / input.total : 0;

  // 「错得最多」只看真正作答错的（跳过题不算错），避免 hint 误导
  const actualWrong = new Map<QuestionType, number>();
  for (const outcome of input.outcomes) {
    if (outcome.attempt && !outcome.attempt.isCorrect) {
      actualWrong.set(outcome.question.type, (actualWrong.get(outcome.question.type) ?? 0) + 1);
    }
  }
  const worst = [...actualWrong.entries()].sort((a, b) => b[1] - a[1])[0];
  const hint =
    accuracy < 0.8 && worst
      ? `这组「${TYPE_META[worst[0]].label}」错得最多（${worst[1]} 题）`
      : answered < input.total
        ? `还有 ${input.total - answered} 题没做，补完再看得分`
        : null;

  return {
    kind: 'group',
    id: input.groupId,
    total: input.total,
    answered,
    correct,
    accuracy,
    usedSec: input.usedSec,
    subjectId: input.subjectId,
    subjectName: input.subjectName,
    byType,
    wrongItems: collectWrongItems(input.outcomes),
    skippedCount: Math.max(0, input.total - answered),
    hint,
  };
}

export interface ExamResultInput {
  examId: string;
  subjectId: SubjectId;
  subjectName: string;
  score: number;
  total: number;
  passed: boolean;
  passLine: number;
  usedSec: number;
  autoSubmitted: boolean;
  submittedAt: string | null;
  paper: { points: Record<string, number> };
  outcomes: PerQuestionOutcome[];
}

export function buildExamResult(input: ExamResultInput): ExamResult {
  const answered = input.outcomes.filter((outcome) => outcome.attempt !== null).length;
  const correct = input.outcomes.filter((outcome) => outcome.attempt?.isCorrect).length;
  // wrongCount 与 wrongItems 同口径：只算「作答了且答错」，未作答单独由 unanswered 表达
  const wrongCount = input.outcomes.filter(
    (outcome) => outcome.attempt !== null && !outcome.attempt.isCorrect,
  ).length;
  const byType = aggregateByType(input.outcomes, input.paper.points);
  return {
    kind: 'exam',
    id: input.examId,
    subjectId: input.subjectId,
    subjectName: input.subjectName,
    score: input.score,
    total: input.total,
    passed: input.passed,
    passLine: input.passLine,
    unanswered: Math.max(0, input.outcomes.length - answered),
    correct,
    wrongCount,
    usedSec: input.usedSec,
    autoSubmitted: input.autoSubmitted,
    submittedAt: input.submittedAt,
    byType,
    wrongItems: collectWrongItems(input.outcomes),
  };
}
