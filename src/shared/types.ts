/**
 * 前后端共用类型定义（ARCHITECTURE 11.1）。
 * 纯类型与常量，无 IO、无 node 依赖，可被 island 直接引用。
 */

// ---------- 枚举 ----------
export type QuestionType =
  | 'single'
  | 'multiple'
  | 'judge'
  | 'cloze'
  | 'reading_judge'
  | 'reading_choice'
  | 'grammar'
  | 'translation'
  | 'category';

/** API 层聚合别名：'reading' 匹配 reading_judge | reading_choice */
export type QuestionTypeFilter = QuestionType | 'reading';

export type PassageType = 'cloze' | 'reading_judge' | 'reading_choice';
export type PracticeMode = 'sequential' | 'random' | 'special' | 'wrong' | 'favorite';
export type AttemptMode = 'practice' | 'wrong' | 'exam';
export type WrongStatus = 'pending' | 'mastered';
export type SubjectId = 'autocontrol' | 'english4';

export type ErrorCode =
  | 'UNAUTHORIZED'
  | 'INVALID_INPUT'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'AI_DAILY_LIMIT'
  | 'AI_PROVIDER_ERROR'
  | 'EXAM_EXPIRED'
  | 'INTERNAL';

// ---------- 基础结构 ----------
export interface Option {
  key: string;
  text: string;
}

export interface UserRecord {
  id: string;
  email: string;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
}

/** 对外暴露的用户信息（不含哈希） */
export interface AuthUser {
  id: string;
  email: string;
  lastLoginAt: string | null;
}

export interface Subject {
  id: SubjectId;
  name: string;
  slug: string;
  sortOrder: number;
}

export interface Passage {
  id: string;
  subjectId: SubjectId;
  type: PassageType;
  title: string;
  content: string;
  sourceNote: string | null;
  source: string | null;
  sortOrder: number;
}

/** 仅服务端内部使用：含 answer / explanation */
export interface Question {
  id: string;
  subjectId: SubjectId;
  passageId: string | null;
  type: QuestionType;
  stem: string;
  options: Option[];
  answer: string[];
  explanation: string | null;
  source: string | null;
  sortOrder: number;
}

// ---------- 传输 DTO（前端永远拿不到 answer / explanation） ----------
export interface QuestionDTO {
  id: string;
  type: QuestionType;
  stem: string;
  options: Option[];
  passageId: string | null;
  sortOrder: number;
  /** 在本组 / 本次响应中的 0 基下标 */
  index: number;
}

export interface PassageDTO {
  id: string;
  type: PassageType;
  title: string;
  content: string;
  sourceNote: string | null;
}

export interface Attempt {
  id: string;
  userId: string;
  questionId: string;
  groupId: string | null;
  examId: string | null;
  userAnswer: string[];
  isCorrect: boolean;
  mode: AttemptMode;
  createdAt: string;
}

export interface WrongBookEntry {
  userId: string;
  questionId: string;
  wrongCount: number;
  consecutiveCorrect: number;
  lastWrongAt: string;
  masteredAt: string | null;
  updatedAt: string;
}

export interface PracticeGroupDTO {
  id: string;
  subjectId: SubjectId | null;
  type: QuestionType | null;
  mode: PracticeMode;
  origin: AttemptMode;
  passageId: string | null;
  total: number;
  cursor: number;
  answered: number;
  correct: number;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PracticePayload {
  group: PracticeGroupDTO;
  passages: PassageDTO[];
  questions: QuestionDTO[];
}

export type SavedPracticeResult = ExplanationData & Pick<AttemptResult, 'correct' | 'answer' | 'source'> & {
  userAnswer: string[];
};

export interface PracticeGroupDetail extends PracticePayload {
  results: Record<string, SavedPracticeResult>;
  answeredQuestionIds: string[];
}

// ---------- 科目 / 取题 ----------
export interface TypeCount {
  type: QuestionType;
  label: string;
  total: number;
  attempted: number;
}

export interface PassageSummary {
  id: string;
  type: PassageType;
  title: string;
  questionCount: number;
}

export interface SubjectWithCounts extends Subject {
  questionCount: number;
  attemptedCount: number;
  attemptTotal: number;
  accuracy: number;
  byType: TypeCount[];
  passages: PassageSummary[];
}

export interface QuestionsData {
  total: number;
  passages: PassageDTO[];
  questions: QuestionDTO[];
}

// ---------- 判分 ----------
export interface WrongBookState {
  inWrongBook: boolean;
  wrongCount: number;
  consecutiveCorrect: number;
  masteredAt: string | null;
  lastWrongAt: string;
}

export interface ExplanationData {
  explanation: string | null;
  aiGenerated: boolean;
  notes?: { manual?: string; review?: string; answerChanged?: boolean };
}

export interface AiExplanationStatus {
  baseUrl: string;
  model: string;
  keyConfigured: boolean;
  todayCalls: number;
  dailyLimit: number;
  missing: number;
  batch: {
    state: 'idle' | 'running' | 'paused' | 'waiting_retry' | 'daily_limit' | 'completed';
    succeeded: number;
    failed: number;
    nextRunAt: string | null;
    nextRetryAt: string | null;
    results: ExplanationBatchResult[];
  };
}

export interface ExplanationBatchResult {
  questionId: string;
  error: string | null;
  retryAt: string | null;
}

export interface AttemptResult extends ExplanationData {
  questionId: string;
  correct: boolean;
  answer: string[];
  source: string | null;
  wrongBook: WrongBookState | null;
  group: { id: string; answered: number; correct: number; cursor: number; total: number } | null;
}

// ---------- 结果页 ----------
export interface ResultByTypeRow {
  type: QuestionType;
  label: string;
  total: number;
  correct: number;
  accuracy: number;
  wrong: number;
  score?: number;
  fullScore?: number;
}

export interface ResultReviewItem extends ExplanationData {
  questionId: string;
  stem: string;
  type: QuestionType;
  userAnswer: string[];
  answer: string[];
}

export interface ResultCorrectItem extends ResultReviewItem {
  options: Option[];
}

export interface GroupResult {
  kind: 'group';
  nextPractice?: { type: QuestionType; mode: 'sequential' | 'special' | 'random'; limit: number };
  id: string;
  total: number;
  answered: number;
  correct: number;
  accuracy: number;
  usedSec: number;
  subjectId: SubjectId | null;
  subjectName: string;
  byType: ResultByTypeRow[];
  wrongItems: ResultReviewItem[];
  correctItems: ResultCorrectItem[];
  skippedCount: number;
  hint: string | null;
}

export interface ExamResult {
  kind: 'exam';
  id: string;
  subjectId: SubjectId;
  subjectName: string;
  score: number;
  total: number;
  passed: boolean;
  passLine: number;
  unanswered: number;
  correct: number;
  wrongCount: number;
  usedSec: number | null;
  autoSubmitted: boolean;
  submittedAt: string | null;
  byType: ResultByTypeRow[];
  wrongItems: ResultReviewItem[];
  correctItems: ResultCorrectItem[];
}

// ---------- 错题本 / 收藏 ----------
export interface WrongItem extends ExplanationData {
  options: Option[];
  userAnswer: string[];
  answer: string[];
  questionId: string;
  type: QuestionType;
  subjectId: SubjectId;
  stem: string;
  passageId: string | null;
  wrongCount: number;
  consecutiveCorrect: number;
  lastWrongAt: string;
  masteredAt: string | null;
}

export interface WrongListData {
  pendingCount: number;
  masteredCount: number;
  items: WrongItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface FavoriteItem {
  questionId: string;
  type: QuestionType;
  subjectId: SubjectId;
  stem: string;
  passageId: string | null;
  createdAt: string;
}

export interface FavoriteListData {
  items: FavoriteItem[];
  total: number;
  limit: number;
  offset: number;
}

// ---------- 模拟考试 ----------
export interface ExamSection {
  type: QuestionType;
  label: string;
  count: number;
  points: number;
  subtotal: number;
}

export interface ExamPaper {
  sections: ExamSection[];
  points: Record<string, number>;
}

export interface ExamDTO {
  id: string;
  subjectId: SubjectId;
  total: number;
  passLine: number;
  durationSec: number;
  startedAt: string;
  expiresAt: string;
  submittedAt: string | null;
  autoSubmitted: boolean;
  score: number | null;
  passed: boolean | null;
  questionCount: number;
}

export type ExamAnswerChanges = Record<string, { version: number; value: string[] }>;

export interface ExamDraft {
  savedAnswers: Record<string, string[]>;
  answerVersions: Record<string, number>;
}

export interface ExamDetail extends ExamDraft {
  exam: ExamDTO;
  structure: ExamSection[];
  passages: PassageDTO[];
  questions: QuestionDTO[];
  remainingSec?: number;
}

export interface ExamSubmitResult {
  examId: string;
  score: number;
  total: number;
  passed: boolean;
  correct: number;
  wrongCount: number;
  unanswered: number;
  usedSec: number | null;
  autoSubmitted: boolean;
  resultUrl: string;
}

// ---------- 统计 ----------
export interface SubjectStats {
  subjectId: SubjectId;
  name: string;
  questionCount: number;
  attempted: number;
  correct: number;
  accuracy: number;
  wrongPending: number;
  wrongMastered: number;
}

export interface StatsBucket {
  attempted: number;
  correct: number;
  accuracy: number;
  wrongPending: number;
}

export interface DailyPoint {
  date: string;
  attempted: number;
  correct: number;
}

export interface Stats {
  totals: StatsBucket;
  today: StatsBucket;
  bySubject: SubjectStats[];
  daily: DailyPoint[];
}

// ---------- 题库对账 ----------
export interface BankAuditRow {
  subjectId: SubjectId;
  subjectName: string;
  type: QuestionType;
  label: string;
  expected: number;
  imported: number;
  ok: boolean;
  answerDistribution?: Record<string, number>;
  passageCount?: number;
}

export interface PendingBankItem {
  group: string;
  count: number;
  reason: string;
}

export interface ImportLogItem {
  id: string;
  file: string;
  subjectId: string | null;
  questionCount: number;
  passageCount: number;
  status: 'ok' | 'failed';
  detail: string | null;
  createdAt: string;
}

export interface BanksData {
  audit: BankAuditRow[];
  summary: { expected: number; imported: number; ok: boolean };
  pending: { file: string; count: number; items: PendingBankItem[] };
  imports: ImportLogItem[];
}

// ---------- 响应用包 ----------
export type ApiResponse<T> =
  | { data: T; error: null }
  | { data: null; error: { code: ErrorCode; message: string; details?: unknown } };
