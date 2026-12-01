import { useRef, useState, type FormEvent } from 'react';
import { apiGet, apiPost, errorMessage } from '../lib/api.ts';
import type { AiExplanationStatus, ExplanationBatchResult } from '../shared/types.ts';

const endpoint = '/api/admin/ai-explanations';
const inputClass = 'mt-1 h-[44px] w-full rounded-control border border-line px-3 text-body text-ink';
const buttonClass = 'min-h-[44px] rounded-control border border-line px-4 text-aux disabled:opacity-50';

export default function AiExplanationSettings({ initial }: { initial: AiExplanationStatus }) {
  const [status, setStatus] = useState(initial);
  const [baseUrl, setBaseUrl] = useState(initial.baseUrl);
  const [model, setModel] = useState(initial.model);
  const keyInput = useRef<HTMLInputElement>(null);
  const [clearKey, setClearKey] = useState(false);
  const [busy, setBusy] = useState<'save' | 'test' | 'batch' | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [after, setAfter] = useState('');
  const [progress, setProgress] = useState<{ processed: number; succeeded: number; failed: number } | null>(null);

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
        baseUrl, model, apiKey,
      });
      setStatus(saved);
      if (action === 'save') {
        setBaseUrl(saved.baseUrl);
        setModel(saved.model);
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

  async function generateBatch() {
    if (busy) return;
    setBusy('batch');
    setMessage('');
    setError('');
    let cursor = after;
    const totals = { processed: 0, succeeded: 0, failed: 0 };
    setProgress({ ...totals });
    try {
      for (let i = 0; i < 10; i++) {
        const row = await apiPost<ExplanationBatchResult>(`${endpoint}/batch?after=${encodeURIComponent(cursor)}`);
        totals.processed += row.processed;
        totals.succeeded += row.succeeded;
        totals.failed += row.failed;
        setProgress({ ...totals });
        setStatus((previous) => ({ ...previous, missing: row.remaining }));
        cursor = row.questionId ?? '';
        setAfter(cursor);
        if (row.error) setError(`${row.questionId} · ${row.error}`);
        if (row.error || !row.processed || !row.remaining) break;
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      await refreshStatus();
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
              {busy === 'test' ? '正在测试…' : '测试连接'}
            </button>
          </div>
        </fieldset>
      </form>
      {message && <p role="status" className="text-aux text-correct">{message}</p>}
      {error && <p role="alert" className="text-aux text-wrong">{error}</p>}

      <section className="space-y-3 rounded-card border border-line p-4" aria-label="解析状态">
        <h2 className="text-body font-medium">解析状态</h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-aux">
          <dt>已保存模型</dt><dd className="break-all">{status.model}</dd>
          <dt>今日调用</dt><dd>{status.todayCalls} 次（北京时间，含测试和重试）</dd>
          <dt>缺少解析</dt><dd>{status.missing} 道</dd>
        </dl>
        <button type="button" className={buttonClass} disabled={!!busy || !status.keyConfigured || !status.missing}
          onClick={() => void generateBatch()}>
          {busy === 'batch' ? '正在批量生成…' : '批量生成缺失解析'}
        </button>
        <p className="text-tiny text-ink-2">每批最多 10 道，逐题保存。遇到失败会暂停，再次点击可继续。</p>
        {progress && <p role="status" className="text-aux">
          本批已处理 {progress.processed} 道，成功 {progress.succeeded} 道，失败 {progress.failed} 道，剩余 {status.missing} 道。
        </p>}
      </section>
    </div>
  );
}
