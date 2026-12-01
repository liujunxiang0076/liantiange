import { claimBatchQuestion, finishBatch, nextBatchStep, recordBatchFailure } from '../db/explanation-batch.ts';
import { AppError } from '../middleware/error.ts';
import { explainQuestion } from './ai-explanations.ts';
import { addSeconds, nowIso } from './time.ts';

const FAILURE_RETRY_SECONDS = 15 * 60;
interface Worker {
  active: boolean;
  timer?: NodeJS.Timeout;
}

// HMR 和多个管理员请求共用同一循环。任务意图、已领取题和失败退避均以数据库为准。
const runtime = globalThis as typeof globalThis & { __lt_explanation_worker__?: Worker };
const worker: Worker = runtime.__lt_explanation_worker__ ??= { active: false };

function wakeAfter(ms: number) {
  worker.timer = setTimeout(wakeExplanationBatch, Math.max(1, ms));
  worker.timer.unref();
}

async function runBatch() {
  worker.active = true;
  try {
    for (;;) {
      const step = nextBatchStep();
      if (!step.questionId) {
        if (step.nextRunAt) wakeAfter(Date.parse(step.nextRunAt) - Date.now());
        if (step.state === 'completed') finishBatch();
        return;
      }
      claimBatchQuestion(step.questionId);
      try {
        await explainQuestion(step.questionId);
      } catch (error) {
        // 调用之间也可能用尽额度。这道题留到次日，和上游/题目失败分开计算。
        if (error instanceof AppError && error.code === 'AI_DAILY_LIMIT') continue;
        const reason = error instanceof AppError ? error.message : '生成解析时发生服务错误';
        recordBatchFailure(step.questionId, reason, addSeconds(nowIso(), FAILURE_RETRY_SECONDS));
      }
    }
  } catch (error) {
    console.error('[ai-batch] 读取或记录任务进度失败', error);
    wakeAfter(60_000);
  } finally {
    worker.active = false;
  }
}

/** 服务启动、管理员操作或等待到期时唤醒。暂停允许已发出的这道题写回。 */
export function wakeExplanationBatch(): void {
  clearTimeout(worker.timer);
  worker.timer = undefined;
  if (!worker.active) void runBatch();
}
