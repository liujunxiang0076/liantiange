import type { AiExplanationStatus, ExplanationData } from '../../shared/types.ts';
import { todayKey } from '../lib/time.ts';
import { AppError } from '../middleware/error.ts';
import { db } from './index.ts';

export interface ModelConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
}

/** 省略 Key 保留原值，显式传 null 清除。 */
export interface ConfigChanges {
  baseUrl: string;
  model: string;
  apiKey?: string | null;
}

export function getModelConfig(): ModelConfig {
  return db.prepare('SELECT base_url AS baseUrl, model, api_key AS apiKey FROM ai_explanation_config WHERE id = 1')
    .get() as ModelConfig;
}

export function saveConfig(changes: ConfigChanges): void {
  db.prepare(`UPDATE ai_explanation_config SET base_url = ?, model = ?, api_key = COALESCE(?, api_key) WHERE id = 1`)
    .run(changes.baseUrl, changes.model, changes.apiKey === undefined ? null : changes.apiKey ?? '');
}

export function hasExplanationKey(): boolean {
  return !!db.prepare("SELECT 1 FROM ai_explanation_config WHERE id = 1 AND api_key <> ''").get();
}

const missingExplanation = "NULLIF(TRIM(explanation), '') IS NULL";

export function countMissing(): number {
  const row = db.prepare(`SELECT COUNT(*) AS n FROM questions WHERE ${missingExplanation}`).get() as { n: number };
  return row.n;
}

export function nextMissing(after: string): string | null {
  const row = db.prepare(`SELECT id FROM questions WHERE ${missingExplanation} AND id > ? ORDER BY id LIMIT 1`)
    .get(after) as { id: string } | undefined;
  return row?.id ?? null;
}

export function getAiStatus(): AiExplanationStatus {
  const config = db.prepare('SELECT base_url AS baseUrl, model FROM ai_explanation_config WHERE id = 1')
    .get() as Pick<ModelConfig, 'baseUrl' | 'model'>;
  const today = db.prepare('SELECT calls FROM ai_explanation_daily_calls WHERE day = ?')
    .get(todayKey()) as { calls: number } | undefined;
  return { ...config, keyConfigured: hasExplanationKey(), todayCalls: today?.calls ?? 0, missing: countMissing() };
}

export function countProviderCall(): void {
  db.prepare(`INSERT INTO ai_explanation_daily_calls (day, calls) VALUES (?, 1)
    ON CONFLICT(day) DO UPDATE SET calls = calls + 1`).run(todayKey());
}

export function canReviewExplanation(userId: string, id: string): boolean {
  return !!db.prepare(`SELECT 1 FROM attempts WHERE user_id = ? AND question_id = ?
    AND (exam_id IS NULL OR user_answer <> '[]')
    UNION ALL SELECT 1 FROM wrong_book WHERE user_id = ? AND question_id = ? LIMIT 1`).get(userId, id, userId, id);
}

/** 普通生成只填空缺，重新解析允许覆盖，均返回最终落库的版本。 */
export function saveGeneratedExplanation(id: string, text: string, force: boolean): ExplanationData {
  const changed = db.prepare(`UPDATE questions SET explanation = ?, ai_generated = 1
    WHERE id = ? AND (? OR ${missingExplanation})`).run(text, id, force ? 1 : 0).changes;
  if (changed) return { explanation: text, aiGenerated: true };
  const row = db.prepare('SELECT explanation, ai_generated FROM questions WHERE id = ?')
    .get(id) as { explanation: string; ai_generated: number } | undefined;
  if (!row) throw new AppError('NOT_FOUND', '题目不存在');
  return { explanation: row.explanation, aiGenerated: row.ai_generated === 1 };
}
