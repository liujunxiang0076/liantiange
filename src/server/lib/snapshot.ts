import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import type Database from 'better-sqlite3';
import { readBankSummary } from './bank-content.ts';

export async function fileChecksum(file: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** 只读已完成的独立快照，元数据与 HTTP 正文来自同一份提交。 */
export function snapshotFacts(db: Database.Database) {
  const bank = readBankSummary(db);
  const counts = db.prepare(`SELECT
    (SELECT count(*) FROM attempts) AS attempts,
    (SELECT count(*) FROM attempts WHERE json_array_length(user_answer) > 0) AS answeredAttempts,
    (SELECT count(*) FROM wrong_book) AS wrongBook,
    (SELECT count(*) FROM wrong_book WHERE mastered_at IS NULL) AS pendingWrong,
    (SELECT count(*) FROM favorites) AS favorites,
    (SELECT count(*) FROM practice_groups) AS practiceGroups,
    (SELECT count(*) FROM exams) AS exams`).get() as Record<string, number>;
  const latestAttempt = db.prepare(`SELECT id, question_id AS questionId, created_at AS createdAt
    FROM attempts WHERE json_array_length(user_answer) > 0 ORDER BY created_at DESC, rowid DESC LIMIT 1`).get() ?? null;
  return { bankVersion: bank.digest, counts: { questions: bank.total, ...counts }, latestAttempt };
}
