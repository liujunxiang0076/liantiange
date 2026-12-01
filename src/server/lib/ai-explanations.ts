import type { ExplanationData } from '../../shared/types.ts';
import { getModelConfig, reserveProviderCall, saveGeneratedExplanation } from '../db/ai-explanations.ts';
import type { ModelConfig } from '../db/ai-explanations.ts';
import * as passages from '../db/passages.ts';
import { getWithAnswer, type QuestionWithAnswer } from '../db/questions.ts';
import { logEvent } from './observability.ts';
import { AppError } from '../middleware/error.ts';

const MAX_ATTEMPTS = 3;
const RATE_LIMIT_WAIT_MS = 20_000;
const runtime = globalThis as typeof globalThis & { __lt_explanations__?: Map<string, Promise<ExplanationData>> };
const inFlight = runtime.__lt_explanations__ ??= new Map();

interface Message {
  role: 'system' | 'user';
  content: string;
}

interface Completion {
  error?: unknown;
  choices?: { message?: { content?: unknown }; finish_reason?: string }[];
}

function messagesFor(question: QuestionWithAnswer): Message[] {
  const passage = question.passageId ? passages.getRow(question.passageId) : null;
  const isJudge = question.type === 'judge' || question.type === 'reading_judge';
  return [
    {
      role: 'system',
      content: '请用中文写 1–3 句话，只返回解析正文。根据题干和篇章说明标准答案为什么正确、其他选项错在哪里。' +
        '准确引用题库的标准答案，不要给出与它矛盾的结论。如果答案本身可疑或材料不足，请如实写明题库标注、具体疑点和「待复核」，不要硬编理由。',
    },
    {
      role: 'user',
      content: JSON.stringify({
        篇章: passage?.content,
        题干: question.stem,
        选项: isJudge ? [{ key: 'T', text: '正确' }, { key: 'F', text: '错误' }] : question.options,
        标准答案: question.answer,
        人工说明: question.notes?.manual,
        已知复核意见: question.notes?.review,
      }),
    },
  ];
}

function isRateLimit(status: number, text: string): boolean {
  if (/free_campaign_global_limit/i.test(text)) return true;
  if (status !== 429) return false;
  return /rate[\s_-]*limit|too[\s_-]*many[\s_-]*requests|throttl|限流|频率|频繁|限速|请求过多/i.test(text)
    || !/quota|insufficient[\s_-]*balance|余额不足|额度不足|额度耗尽/i.test(text);
}

/** 上游正文可能包含认证信息，只用它辨别原因，错误响应使用本站文案。 */
function providerError(status: number, text: string): AppError {
  let reason = '模型服务返回错误';
  if (status === 401 || /invalid[\s_-]*(?:api[\s_-]*)?key|authentication/i.test(text)) reason = 'API Key 无效或已过期';
  else if (status === 403) reason = 'API Key 没有访问该模型的权限';
  else if (/model[\s_-]*not[\s_-]*found|模型不存在|no such model/i.test(text)) reason = '配置的模型不存在';
  else if (status === 404) reason = '接口地址或模型不存在';
  else if (status === 402 || status === 429 || /quota|insufficient_balance/i.test(text)) reason = '模型服务额度不足或调用受限';
  else if (status >= 300 && status < 400) reason = '模型地址发生重定向，请填写最终 Base URL';
  else if (status === 400 || status === 422) reason = '模型服务不接受当前请求，请检查模型和地址';
  return new AppError('AI_PROVIDER_ERROR', `${reason}（HTTP ${status}）`);
}

async function requestCompletion(config: ModelConfig, messages: Message[], probe = false): Promise<string> {
  if (!config.apiKey) throw new AppError('CONFLICT', '尚未配置 API Key');
  const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const body = JSON.stringify({ model: config.model, messages, ...(probe ? { max_tokens: 8 } : {}) });
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    reserveProviderCall();
    let response: Response;
    let raw: string;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(60_000),
      });
      raw = await response.text();
    } catch (error) {
      const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      throw new AppError('AI_PROVIDER_ERROR', timedOut ? '模型请求超时，请稍后重试' : '无法连接模型服务，请检查 Base URL 和网络');
    }
    let data: Completion | null = null;
    try { data = JSON.parse(raw); } catch { /* 部分网关返回纯文本错误 */ }
    if (!response.ok || data?.error || !data?.choices?.length) {
      if (!isRateLimit(response.status, raw || response.statusText)) {
        if (response.ok && !data?.error) throw new AppError('AI_PROVIDER_ERROR', '模型服务返回了无效的响应，请检查 Base URL');
        throw providerError(response.status, raw);
      }
      logEvent('MODEL_RATE_LIMIT', { count: 1, attempt, waitMs: attempt === MAX_ATTEMPTS ? 0 : RATE_LIMIT_WAIT_MS });
      if (attempt === MAX_ATTEMPTS) {
        throw new AppError('RATE_LIMITED', `模型服务限流，已尝试 ${attempt} 次，请${probe ? '稍后复测' : '稍后重试'}`);
      }
      await new Promise<void>((resolve) => setTimeout(resolve, RATE_LIMIT_WAIT_MS));
      continue;
    }
    const choice = data.choices[0];
    if (probe && choice?.message) return '';
    const content = choice?.message?.content;
    if (typeof content !== 'string' || !content.trim() || choice.finish_reason === 'length') {
      throw new AppError('AI_PROVIDER_ERROR', '模型未返回完整的解析，请重试');
    }
    if (content.includes(config.apiKey)) throw new AppError('AI_PROVIDER_ERROR', '模型返回了无效的解析');
    return content.trim();
  }
  throw new AppError('RATE_LIMITED', '模型服务限流，请稍后重试');
}

export async function testConnection(config: ModelConfig): Promise<void> {
  await requestCompletion(config, [{ role: 'user', content: '只回复「好」。' }], true);
}

async function generate(question: QuestionWithAnswer, force: boolean): Promise<ExplanationData> {
  if (!question.answer.some((key) => key.trim())) throw new AppError('INVALID_INPUT', '缺少标准答案，无法生成解析');
  const text = await requestCompletion(getModelConfig(), messagesFor(question));
  return saveGeneratedExplanation(question.id, text, force, question.answer);
}

/** 同题、同生成模式的并发请求共享一次模型调用。 */
export async function explainQuestion(id: string, force = false): Promise<ExplanationData> {
  const question = getWithAnswer(id);
  if (!question) throw new AppError('NOT_FOUND', '题目不存在');
  if (!force && question.explanation) {
    return { explanation: question.explanation, aiGenerated: question.aiGenerated, notes: question.notes };
  }
  const requestKey = `${id}:${force}`;
  const pending = inFlight.get(requestKey);
  if (pending) return pending;
  const request = generate(question, force);
  inFlight.set(requestKey, request);
  try {
    return await request;
  } finally {
    inFlight.delete(requestKey);
  }
}
