import type { ExplanationData } from '../../shared/types.ts';
import { todayKey } from '../lib/time.ts';
import { AppError } from '../middleware/error.ts';
import { db } from './index.ts';
import { getRow, toExplanation } from './questions.ts';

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
  dailyLimit?: number;
}

export function getModelConfig(): ModelConfig {
  return db.prepare('SELECT base_url AS baseUrl, model, api_key AS apiKey FROM ai_explanation_config WHERE id = 1')
    .get() as ModelConfig;
}

export function saveConfig(changes: ConfigChanges): void {
  db.prepare(`UPDATE ai_explanation_config SET base_url = @baseUrl, model = @model,
    api_key = COALESCE(@apiKey, api_key), daily_limit = COALESCE(@dailyLimit, daily_limit),
    batch_state = CASE WHEN @apiKey = '' AND batch_state = 'running' THEN 'paused' ELSE batch_state END
    WHERE id = 1`).run({
    baseUrl: changes.baseUrl, model: changes.model,
    apiKey: changes.apiKey === undefined ? null : changes.apiKey ?? '', dailyLimit: changes.dailyLimit ?? null,
  });
}

export function hasExplanationKey(): boolean {
  return !!db.prepare("SELECT 1 FROM ai_explanation_config WHERE id = 1 AND api_key <> ''").get();
}

export const missingExplanation = "NULLIF(TRIM(explanation), '') IS NULL";

/** 每一次实际的上游请求（含探针、重试）先原子领取一次当日额度。 */
export function reserveProviderCall(): void {
  const result = db.prepare(`INSERT INTO ai_explanation_daily_calls (day, calls) VALUES (?, 1)
    ON CONFLICT(day) DO UPDATE SET calls = calls + 1
      WHERE calls < (SELECT daily_limit FROM ai_explanation_config WHERE id = 1)`).run(todayKey());
  if (!result.changes) throw new AppError('AI_DAILY_LIMIT', '今日模型调用已达上限，北京时间次日零点恢复');
}

export function canReviewExplanation(userId: string, id: string): boolean {
  return !!db.prepare(`SELECT 1 FROM attempts WHERE user_id = ? AND question_id = ?
    AND (exam_id IS NULL OR user_answer <> '[]')
    UNION ALL SELECT 1 FROM wrong_book WHERE user_id = ? AND question_id = ? LIMIT 1`).get(userId, id, userId, id);
}

/** 普通生成只填空缺，重新解析允许覆盖，均返回最终落库的版本。 */
export function saveGeneratedExplanation(id: string, text: string, force: boolean, answer: string[]): ExplanationData {
  db.prepare(`UPDATE questions SET manual_note = COALESCE(manual_note,
      CASE WHEN ai_generated = 0 THEN NULLIF(TRIM(explanation), '') END),
    explanation = ?, ai_generated = 1, ai_review_required = 0
    WHERE id = ? AND json(answer) = json(?) AND (? OR ${missingExplanation})`).run(text, id, JSON.stringify(answer), force ? 1 : 0);
  const row = getRow(id);
  if (!row) throw new AppError('NOT_FOUND', '题目不存在');
  if (JSON.stringify(JSON.parse(row.answer)) !== JSON.stringify(answer)) {
    throw new AppError('CONFLICT', '题库答案已更新，请重新生成解析');
  }
  return toExplanation(row);
}
