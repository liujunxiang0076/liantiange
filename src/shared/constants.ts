/**
 * 全站共享常量（ARCHITECTURE 11 / PRD 附录 A）。
 * 只放纯数据，不做 IO。
 */
import type { ErrorCode, ExamSection, PendingBankItem, QuestionType, SubjectId } from './types.ts';

// ---------- 科目 ----------
export const SUBJECT_IDS: readonly SubjectId[] = ['english4', 'autocontrol'];

export const SUBJECT_NAMES: Record<SubjectId, string> = {
  english4: '大学英语（4）',
  autocontrol: '自动控制原理',
};

// ---------- 题型 ----------
export const QUESTION_TYPES: readonly QuestionType[] = [
  'judge',
  'single',
  'multiple',
  'cloze',
  'reading_judge',
  'reading_choice',
  'grammar',
  'translation',
  'category',
];

export interface TypeMeta {
  label: string;
  /** 是否有 A/B/C… 选项（判断题为 false，前端渲染「正确 / 错误」两行） */
  hasOptions: boolean;
  /** 是否挂篇章 */
  isPassage: boolean;
}

export const TYPE_META: Record<QuestionType, TypeMeta> = {
  judge: { label: '判断', hasOptions: false, isPassage: false },
  single: { label: '单选', hasOptions: true, isPassage: false },
  multiple: { label: '多选', hasOptions: true, isPassage: false },
  grammar: { label: '语法', hasOptions: true, isPassage: false },
  translation: { label: '句子翻译', hasOptions: true, isPassage: false },
  category: { label: '找出不同类别的词语', hasOptions: true, isPassage: false },
  cloze: { label: '完型填空', hasOptions: true, isPassage: true },
  reading_judge: { label: '阅读判断', hasOptions: false, isPassage: true },
  reading_choice: { label: '阅读选择', hasOptions: true, isPassage: true },
};

export const PASSAGE_TYPES: readonly QuestionType[] = ['cloze', 'reading_judge', 'reading_choice'];

export function isPassageType(type: QuestionType): boolean {
  return TYPE_META[type].isPassage;
}

/** 'reading' 是 API 聚合别名，展开为两个真实题型 */
export function expandTypeFilter(type: QuestionType | 'reading' | null | undefined): QuestionType[] {
  if (!type) return [];
  if (type === 'reading') return ['reading_judge', 'reading_choice'];
  return [type];
}

// ---------- 错误码 ----------
export const ERROR_STATUS: Record<ErrorCode, number> = {
  UNAUTHORIZED: 401,
  INVALID_INPUT: 400,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  AI_DAILY_LIMIT: 429,
  AI_PROVIDER_ERROR: 502,
  EXAM_EXPIRED: 409,
  INTERNAL: 500,
};

// ---------- 分页 ----------
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

// ---------- 会话 / 密码 ----------
export const SESSION_COOKIE_NAME = 'lt_session';
export const SESSION_TTL_DAYS = 7;
export const SESSION_MAX_AGE_SEC = SESSION_TTL_DAYS * 24 * 60 * 60;
/** 剩余有效期低于该阈值才滑动续期，避免每次 GET 都写库 */
export const SESSION_RENEW_THRESHOLD_SEC = 6 * 24 * 60 * 60;

export const PBKDF2_ITERATIONS = 100_000;
export const PBKDF2_SALT_BYTES = 16;
export const PBKDF2_KEYLEN = 32;

/** 个人自用站：不做密码长度限制，1 位即可（原 10 位已去掉） */
export const PASSWORD_MIN_LENGTH = 1;
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_MINUTES = 15;

// ---------- 时区 ----------
/** 默认 UTC+8（= getTimezoneOffset() 的 -480） */
export const DEFAULT_TZ_OFFSET = -480;
export const STATS_DEFAULT_DAYS = 14;

// ---------- 题库对账基准（PRD 附录 A，硬断言） ----------
export interface BankExpectation {
  subjectId: SubjectId;
  type: QuestionType;
  expected: number;
  /** 篇章题的篇数 */
  passageCount?: number;
  /** 答案分布断言（仅自控有） */
  answerDistribution?: Record<string, number>;
}

export const BANK_EXPECTATION: readonly BankExpectation[] = [
  {
    subjectId: 'autocontrol',
    type: 'judge',
    expected: 139,
    answerDistribution: { T: 64, F: 75 },
  },
  {
    subjectId: 'autocontrol',
    type: 'single',
    expected: 100,
    answerDistribution: { A: 25, B: 25, C: 25, D: 25 },
  },
  { subjectId: 'autocontrol', type: 'multiple', expected: 44 },
  { subjectId: 'english4', type: 'grammar', expected: 75 },
  { subjectId: 'english4', type: 'translation', expected: 60 },
  { subjectId: 'english4', type: 'category', expected: 5 },
  { subjectId: 'english4', type: 'cloze', expected: 70, passageCount: 7 },
  { subjectId: 'english4', type: 'reading_judge', expected: 35, passageCount: 7 },
  { subjectId: 'english4', type: 'reading_choice', expected: 35, passageCount: 7 },
];

export const EXPECTED_TOTAL = BANK_EXPECTATION.reduce((sum, row) => sum + row.expected, 0);

/** 待补充题库（缺答案，V1 不导入） */
export const PENDING_BANK_FILE = '大学英语（4）期末复习指导（-4-.docx）';
export const PENDING_BANK_GROUPS: readonly PendingBankItem[] = [];
export const PENDING_TOTAL = PENDING_BANK_GROUPS.reduce((sum, group) => sum + group.count, 0);

// ---------- 模拟考卷面（PRD 8.1，可一处改全站生效） ----------
export interface ExamPresetSection extends ExamSection {
  /** 英语按篇章整篇抽：抽几篇 */
  passageCount?: number;
}

export interface ExamPreset {
  subjectId: SubjectId;
  totalQuestions: number;
  totalScore: number;
  passLine: number;
  defaultDurationMin: number;
  sections: ExamPresetSection[];
}

export const EXAM_PRESETS: Record<SubjectId, ExamPreset> = {
  english4: {
    subjectId: 'english4',
    totalQuestions: 40,
    totalScore: 100,
    passLine: 60,
    defaultDurationMin: 60,
    sections: [
      {
        type: 'cloze',
        label: '完型填空',
        count: 10,
        points: 2,
        subtotal: 20,
        passageCount: 1,
      },
      {
        type: 'reading_judge',
        label: '阅读判断',
        count: 10,
        points: 2,
        subtotal: 20,
        passageCount: 2,
      },
      {
        type: 'reading_choice',
        label: '阅读选择',
        count: 20,
        points: 3,
        subtotal: 60,
        passageCount: 4,
      },
    ],
  },
  autocontrol: {
    subjectId: 'autocontrol',
    totalQuestions: 50,
    totalScore: 100,
    passLine: 60,
    defaultDurationMin: 90,
    sections: [
      { type: 'judge', label: '判断题', count: 20, points: 1, subtotal: 20 },
      { type: 'single', label: '单选题', count: 20, points: 2, subtotal: 40 },
      { type: 'multiple', label: '多选题', count: 10, points: 4, subtotal: 40 },
    ],
  },
};

/** 允许的考试时长（分钟） */
export const EXAM_DURATION_OPTIONS: readonly number[] = [60, 75, 90, 120];

/** 错题重练单组上限 */
export const MAX_WRONG_RETRY = 20;
/** 随机练习排除最近作答条数 */
export const RANDOM_EXCLUDE_RECENT = 120;
/** 错题销号所需连对次数 */
export const MASTER_CONSECUTIVE_CORRECT = 2;
