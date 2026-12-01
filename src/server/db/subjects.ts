/**
 * subjects 表访问层 + 每科题量/已练/正确率聚合（GET /api/subjects）。
 */
import { db } from './index.ts';
import { QUESTION_TYPES, TYPE_META } from '../../shared/constants.ts';
import type {
  PassageType,
  QuestionType,
  Subject,
  SubjectId,
  SubjectWithCounts,
  TypeCount,
} from '../../shared/types.ts';
import { listWithCounts as listPassagesWithCounts } from './passages.ts';

export interface SubjectRow {
  id: SubjectId;
  name: string;
  slug: string;
  sort_order: number;
}

export function list(): Subject[] {
  const rows = db
    .prepare('SELECT id, name, slug, sort_order FROM subjects ORDER BY sort_order')
    .all() as SubjectRow[];
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    slug: row.slug,
    sortOrder: row.sort_order,
  }));
}

export function getById(id: SubjectId): Subject | null {
  const row = db
    .prepare('SELECT id, name, slug, sort_order FROM subjects WHERE id = ?')
    .get(id) as SubjectRow | undefined;
  if (!row) return null;
  return { id: row.id, name: row.name, slug: row.slug, sortOrder: row.sort_order };
}

interface AggregateRow {
  type: QuestionType;
  total: number;
  attempted: number;
}

interface AccuracyRow {
  total: number;
  correct: number;
}

function typeAggregates(subjectId: SubjectId, userId: string): AggregateRow[] {
  return db
    .prepare(
      `SELECT q.type AS type,
              COUNT(*) AS total,
              SUM(CASE WHEN a.question_id IS NULL THEN 0 ELSE 1 END) AS attempted
         FROM active_questions q
         LEFT JOIN (SELECT DISTINCT question_id FROM attempts
                     WHERE user_id = ? AND json_array_length(user_answer) > 0) a
                ON a.question_id = q.id
        WHERE q.subject_id = ?
        GROUP BY q.type`,
    )
    .all(userId, subjectId) as AggregateRow[];
}

function accuracy(subjectId: SubjectId, userId: string): AccuracyRow {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS total, COALESCE(SUM(a.is_correct), 0) AS correct
         FROM attempts a
         JOIN questions q ON q.id = a.question_id
        WHERE a.user_id = ? AND q.subject_id = ? AND json_array_length(a.user_answer) > 0`,
    )
    .get(userId, subjectId) as AccuracyRow | undefined;
  return { total: row?.total ?? 0, correct: row?.correct ?? 0 };
}

/** 科目 + 题量 + 已练 + 正确率 + 按题型/篇章细分 */
export function listWithCounts(userId: string): SubjectWithCounts[] {
  return list().map((subject) => {
    const aggregates = typeAggregates(subject.id, userId);
    const byTypeMap = new Map(aggregates.map((row) => [row.type, row]));
    const byType: TypeCount[] = QUESTION_TYPES.filter((type) => byTypeMap.has(type)).map((type) => {
      const row = byTypeMap.get(type);
      return {
        type,
        label: TYPE_META[type].label,
        total: row?.total ?? 0,
        attempted: row?.attempted ?? 0,
      };
    });
    const questionCount = byType.reduce((sum, row) => sum + row.total, 0);
    const attemptedCount = byType.reduce((sum, row) => sum + row.attempted, 0);
    const acc = accuracy(subject.id, userId);

    const passageTypes = byType
      .map((row) => row.type)
      .filter((type): type is QuestionType => TYPE_META[type].isPassage);

    const passages =
      passageTypes.length > 0
        ? listPassagesWithCounts(subject.id, passageTypes).map((passage) => ({
            id: passage.id,
            type: passage.type as PassageType,
            title: passage.title,
            questionCount: passage.questionCount,
          }))
        : [];

    return {
      ...subject,
      questionCount,
      attemptedCount,
      attemptTotal: acc.total,
      accuracy: acc.total > 0 ? acc.correct / acc.total : 0,
      byType,
      passages,
    };
  });
}
