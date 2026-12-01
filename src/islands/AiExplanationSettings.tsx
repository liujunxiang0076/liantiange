import { useEffect, useRef, useState, type FormEvent } from 'react';
import { apiGet, apiPost, errorMessage } from '../lib/api.ts';
import type { AiExplanationStatus } from '../shared/types.ts';

const endpoint = '/api/admin/ai-explanations';
const inputClass = 'mt-1 h-[44px] w-full rounded-control border border-line px-3 text-body text-ink';
const buttonClass = 'min-h-[44px] rounded-control border border-line px-4 text-aux disabled:opacity-50';
const stateLabels = {
  idle: '未启动', running: '进行中', paused: '已暂停', completed: '已完成',
  waiting_retry: '等待失败题重试', daily_limit: '今日调用已达上限',
};
const beijingTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const formatTime = (iso: string) => beijingTime.format(new Date(iso));

export default function AiExplanationSettings({ initial }: { initial: AiExplanationStatus }) {
  const [status, setStatus] = useState(initial);
  const [baseUrl, setBaseUrl] = useState(initial.baseUrl);
  const [model, setModel] = useState(initial.model);
  const [dailyLimit, setDailyLimit] = useState(String(initial.dailyLimit));
  const keyInput = useRef<HTMLInputElement>(null);
  const [clearKey, setClearKey] = useState(false);
  const [busy, setBusy] = useState<'save' | 'test' | 'batch' | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [pollError, setPollError] = useState('');
  const { batch } = status;
  const active = ['running', 'waiting_retry', 'daily_limit'].includes(batch.state);

  useEffect(() => {
    if (busy) return;
    const controller = new AbortController();
    const delay = active ? 3000 : 10000;
    let timer = window.setTimeout(poll, delay);
    async function poll() {
      try {
        const updated = await apiGet<AiExplanationStatus>(endpoint, controller.signal);
        if (!controller.signal.aborted) {
          setStatus(updated);
          setPollError('');
        }
      } catch (caught) {
        if (!controller.signal.aborted) setPollError(errorMessage(caught));
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(poll, delay);
      }
    }
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [busy, active]);

  async function refreshStatus() {
    try {
      setStatus(await apiGet<AiExplanationStatus>(endpoint));
    } catch (caught) {
      setError((previous) => previous || errorMessage(caught));
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const button = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const action = button?.value === 'test' ? 'test' : 'save';
    const apiKey = clearKey ? null : keyInput.current?.value.trim() || undefined;
    setBusy(action);
    setError('');
    setMessage('');
    try {
      const saved = await apiPost<AiExplanationStatus>(action === 'test' ? `${endpoint}/test` : endpoint, {
        baseUrl, model, apiKey, ...(action === 'save' ? { dailyLimit: Number(dailyLimit) } : {}),
      });
      setStatus(saved);
      if (action === 'save') {
        setBaseUrl(saved.baseUrl);
        setModel(saved.model);
        setDailyLimit(String(saved.dailyLimit));
        if (keyInput.current) keyInput.current.value = '';
        setClearKey(false);
      }
      setMessage(action === 'test' ? '连接测试成功' : '配置已保存');
    } catch (caught) {
      setError(errorMessage(caught));
      await refreshStatus();
    } finally {
      setBusy(null);
    }
  }

  async function controlBatch() {
    if (busy) return;
    setBusy('batch');
    setMessage('');
    setError('');
    try {
      setStatus(await apiPost<AiExplanationStatus>(`${endpoint}/batch`, { action: active ? 'pause' : 'resume' }));
    } catch (caught) {
      setError(errorMessage(caught));
      await refreshStatus();
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      <form onSubmit={(event) => void submit(event)} className="rounded-card border border-line bg-white p-4">
        <fieldset disabled={busy !== null} className="space-y-3">
          <legend className="text-body font-medium">模型配置</legend>
          <label className="block text-aux">Base URL
            <input type="url" required value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} className={inputClass} />
          </label>
          <label className="block text-aux">模型名
            <input required value={model} onChange={(e) => setModel(e.target.value)} className={inputClass} />
          </label>
          <label className="block text-aux">每日调用上限（次）
            <input type="number" required min="1" step="1" value={dailyLimit}
              onChange={(e) => setDailyLimit(e.target.value)} className={inputClass} />
          </label>
          <label className="block text-aux">API Key
            <input ref={keyInput} type="password" autoComplete="new-password" disabled={clearKey} className={inputClass}
              placeholder={status.keyConfigured ? '••••••••（已配置，留空保留）' : '尚未配置'} />
          </label>
          {status.keyConfigured && (
            <label className="flex items-center gap-2 text-aux text-ink-2">
              <input type="checkbox" checked={clearKey} onChange={(e) => setClearKey(e.target.checked)} />
              保存时清除 Key
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="submit" value="save" className={`${buttonClass} bg-brand text-white`}>
              {busy === 'save' ? '正在保存…' : '保存'}
            </button>
            <button type="submit" value="test" className={buttonClass}>
              {busy === 'test' ? '正在测试，遇限流会间隔 20 秒复测…' : '测试连接'}
            </button>
          </div>
        </fieldset>
      </form>
      {message && <p role="status" className="text-aux text-correct">{message}</p>}
      {error && <p role="alert" className="text-aux text-wrong">{error}</p>}

      <section className="space-y-3 rounded-card border border-line p-4" aria-label="解析状态">
        <h2 className="text-body font-medium">批量补全解析</h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-aux">
          <dt>已保存模型</dt><dd className="break-all">{status.model}</dd>
          <dt>今日调用</dt><dd>{status.todayCalls} / {status.dailyLimit} 次（北京时间，含按需生成、测试和重试）</dd>
          <dt>任务状态</dt><dd role="status">{stateLabels[batch.state]}</dd>
          <dt>本次进度</dt><dd>已补 {batch.succeeded} 道，剩余 {status.missing} 道，其中失败 {batch.failed} 道</dd>
          {batch.nextRetryAt && <><dt>失败题下次重试</dt><dd>{formatTime(batch.nextRetryAt)} 起（北京时间）</dd></>}
          {batch.state === 'daily_limit' && batch.nextRunAt &&
            <><dt>额度恢复</dt><dd>{formatTime(batch.nextRunAt)}（北京时间）自动续跑</dd></>}
        </dl>
        <button type="button" className={buttonClass} disabled={!!busy || (!active && (!status.keyConfigured || !status.missing))}
          onClick={() => void controlBatch()}>
          {active ? '暂停任务' : batch.state === 'paused' ? '继续任务' : '批量生成缺失解析'}
        </button>
        <p className="text-tiny text-ink-2">先补最近错题，再补收藏。关闭页面后任务会继续。暂停后，正在处理的题会先完成。</p>
        {pollError && <p role="alert" className="text-aux text-wrong">刷新任务状态失败 · {pollError}</p>}
        {batch.results.length > 0 && <details className="text-aux">
          <summary className="cursor-pointer">逐题结果（{batch.results.length}）</summary>
          <ul className="mt-2 space-y-1">
            {batch.results.map((row) => <li key={row.questionId}>
              {row.questionId} · {row.error ? `失败 · ${row.error}` : '成功'}
              {row.retryAt && ` · ${formatTime(row.retryAt)} 起重试`}
            </li>)}
          </ul>
        </details>}
      </section>
    </div>
  );
}
