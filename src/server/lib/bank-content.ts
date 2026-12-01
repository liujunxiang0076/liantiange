import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { Option } from '../../shared/types.ts';

interface QuestionContent {
  id: string; subjectId: string; type: string; passageId?: string | null; sortOrder: number;
  stem: string; options: Option[]; answer: string[];
}
interface PassageContent {
  id: string; subjectId: string; type: string; sortOrder: number;
  title: string; content: string; sourceNote?: string | null;
}

function byId(a: { id: string }, b: { id: string }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** JSON 与实库走同一字段投影。题序、选项顺序和篇章归属均影响实际刷题内容。 */
export function summarizeBank(questions: QuestionContent[], passages: PassageContent[]) {
  const byType: Record<string, number> = {};
  const questionRows = [...questions].sort(byId).map(q => {
    const key = `${q.subjectId}/${q.type}`;
    byType[key] = (byType[key] ?? 0) + 1;
    return [q.id, q.subjectId, q.type, q.passageId ?? null, q.sortOrder, q.stem,
      q.options.map(option => [option.key, option.text]), q.answer];
  });
  const passageRows = [...passages].sort(byId).map(p =>
    [p.id, p.subjectId, p.type, p.sortOrder, p.title, p.content, p.sourceNote ?? null]);
  return {
    digest: createHash('sha256').update(JSON.stringify([questionRows, passageRows])).digest('hex'),
    total: questions.length, byType, englishPassages: passages.filter(p => p.subjectId === 'english4').length,
  };
}

export function readBankSummary(db: Database.Database) {
  return db.transaction(() => {
    const rows = db.prepare(`SELECT id, subject_id AS subjectId, type, passage_id AS passageId,
      sort_order AS sortOrder, stem, options, answer FROM active_questions`).all() as
      Array<Omit<QuestionContent, 'answer' | 'options'> & { answer: string; options: string }>;
    const passages = db.prepare(`SELECT id, subject_id AS subjectId, type, sort_order AS sortOrder,
      title, content, source_note AS sourceNote FROM active_passages`).all() as PassageContent[];
    return summarizeBank(rows.map(row => ({ ...row, options: JSON.parse(row.options), answer: JSON.parse(row.answer) })), passages);
  })();
}
