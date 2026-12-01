import type { AiExplanationStatus, ExplanationBatchResult } from '../../shared/types.ts';
import { dayKey, nextDayStartUtcIso, nowIso } from '../lib/time.ts';
import { AppError } from '../middleware/error.ts';
import { missingExplanation } from './ai-explanations.ts';
import { db, tx } from './index.ts';

type StoredState = 'idle' | 'running' | 'paused' | 'completed';
type Settings = Omit<AiExplanationStatus, 'batch' | 'keyConfigured'> & {
  keyConfigured: number;
  batchState: StoredState;
};

function readSettings(day: string): Settings {
  return db.prepare(`SELECT base_url AS baseUrl, model, api_key <> '' AS keyConfigured,
      daily_limit AS dailyLimit, batch_state AS batchState,
      COALESCE((SELECT calls FROM ai_explanation_daily_calls WHERE day = ?), 0) AS todayCalls,
      (SELECT COUNT(*) FROM active_questions WHERE ${missingExplanation}) AS missing
    FROM ai_explanation_config WHERE id = 1`).get(day) as Settings;
}

interface BatchPlan {
  state: AiExplanationStatus['batch']['state'];
  questionId?: string;
  nextRunAt?: string;
}

function plan(settings: Settings, now: string): BatchPlan {
  if (!settings.missing && settings.batchState !== 'idle') return { state: 'completed' };
  if (settings.batchState !== 'running') return { state: settings.batchState };
  if (settings.todayCalls >= settings.dailyLimit) {
    return { state: 'daily_limit', nextRunAt: nextDayStartUtcIso(dayKey(now)) };
  }

  // 可立即处理的题排在冷却中的题之前。每次重新选题，运行中新增的错题和收藏也能优先。
  const next = db.prepare(`SELECT q.id, b.retry_at AS retryAt FROM active_questions q
    JOIN subjects s ON s.id = q.subject_id
    LEFT JOIN ai_explanation_batch_items b ON b.question_id = q.id
    LEFT JOIN (SELECT question_id, MAX(last_wrong_at) AS last_wrong FROM wrong_book GROUP BY question_id) w
      ON w.question_id = q.id
    LEFT JOIN (SELECT question_id, MAX(created_at) AS last_favorite FROM favorites GROUP BY question_id) f
      ON f.question_id = q.id
    WHERE ${missingExplanation}
    ORDER BY CASE WHEN b.retry_at > ? THEN b.retry_at END, w.last_wrong DESC,
      f.last_favorite DESC, s.sort_order, q.sort_order, q.id LIMIT 1`).get(now) as { id: string; retryAt: string | null } | undefined;
  if (!next) return { state: 'completed' };
  if (next.retryAt && next.retryAt > now) return { state: 'waiting_retry', nextRunAt: next.retryAt };
  return { state: 'running', questionId: next.id };
}

export function nextBatchStep(): BatchPlan {
  const now = nowIso();
  return plan(readSettings(dayKey(now)), now);
}

export function getAiStatus(): AiExplanationStatus {
  const now = nowIso();
  const settings = readSettings(dayKey(now));
  const { state, nextRunAt } = plan(settings, now);
  // 题目也可能由按需生成、人工编辑或导入补齐。直接读最终解析，避免中断或竞争导致漏计。
  const results = db.prepare(`SELECT b.question_id AS questionId,
      CASE WHEN ${missingExplanation} THEN b.error END AS error,
      CASE WHEN ${missingExplanation} THEN b.retry_at END AS retryAt
    FROM ai_explanation_batch_items b JOIN questions q ON b.question_id = q.id
    WHERE NOT (${missingExplanation}) OR b.error IS NOT NULL ORDER BY b.rowid`).all() as ExplanationBatchResult[];
  const retries = results.flatMap((row) => row.retryAt ? [row.retryAt] : []);
  const nextRetryAt = retries.length ? retries.reduce((first, at) => at < first ? at : first) : null;
  return {
    baseUrl: settings.baseUrl, model: settings.model, keyConfigured: !!settings.keyConfigured,
    todayCalls: settings.todayCalls, dailyLimit: settings.dailyLimit, missing: settings.missing,
    batch: { state, nextRunAt: nextRunAt ?? null, nextRetryAt, succeeded: results.length - retries.length,
      failed: retries.length, results },
  };
}

export function setBatchAction(action: 'resume' | 'pause'): void {
  if (action === 'pause') {
    db.prepare("UPDATE ai_explanation_config SET batch_state = 'paused' WHERE id = 1 AND batch_state = 'running'").run();
    return;
  }
  tx(() => {
    const settings = readSettings(dayKey(nowIso()));
    if (!settings.keyConfigured) throw new AppError('CONFLICT', '尚未配置 API Key');
    if (settings.batchState === 'running' || !settings.missing) return;
    if (settings.batchState === 'completed') db.prepare('DELETE FROM ai_explanation_batch_items').run();
    db.prepare("UPDATE ai_explanation_config SET batch_state = 'running' WHERE id = 1").run();
  });
}

export function finishBatch(): void {
  db.prepare("UPDATE ai_explanation_config SET batch_state = 'completed' WHERE id = 1 AND batch_state IN ('running', 'paused')").run();
}

export function claimBatchQuestion(questionId: string): void {
  db.prepare('INSERT INTO ai_explanation_batch_items (question_id) VALUES (?) ON CONFLICT DO NOTHING').run(questionId);
}

export function recordBatchFailure(questionId: string, error: string, retryAt: string): void {
  db.prepare('UPDATE ai_explanation_batch_items SET error = ?, retry_at = ? WHERE question_id = ?').run(error, retryAt, questionId);
}
