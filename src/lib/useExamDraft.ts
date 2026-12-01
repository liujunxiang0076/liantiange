import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ExamAnswerChanges, ExamDetail, ExamDraft } from '../shared/types.ts';
import { api, ApiError } from './api.ts';
import { readJson, STORAGE_KEYS, writeJson } from './storage.ts';

interface WorkingDraft {
  id: string;
  confirmed: ExamDraft;
  pending: ExamAnswerChanges;
  firstAnsweredAt?: string;
  locallyStored: boolean;
}

function localEntries(id: string): Record<string, unknown> {
  const raw = readJson<Record<string, unknown> | null>(STORAGE_KEYS.examAnswers(id), null);
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}

function localChange(raw: unknown): ExamAnswerChanges[string] | undefined {
  // 旧版仅存选项。用最低版本补传，保留其他设备已经确认的选择。
  if (Array.isArray(raw)) return raw.every(key => typeof key === 'string') ? { version: 1, value: raw } : undefined;
  if (!raw || typeof raw !== 'object' || !('version' in raw) || !('value' in raw)) return;
  const { version, value } = raw;
  if (typeof version === 'number' && Number.isSafeInteger(version) && version > 0 &&
      Array.isArray(value) && value.every(key => typeof key === 'string')) return { version, value };
}

/** 回执可以晚于下一次选择。只移除服务端版本已追上的改动。 */
export function unconfirmed(changes: ExamAnswerChanges, confirmed: ExamDraft): ExamAnswerChanges {
  return Object.fromEntries(Object.entries(changes).filter(([id, change]) =>
    change.version > (confirmed.answerVersions[id] ?? 0)));
}

export function restorePending(detail: ExamDetail, stored: Record<string, unknown>): ExamAnswerChanges {
  const changes: ExamAnswerChanges = {};
  for (const { id } of detail.questions) {
    const raw = stored[id];
    if (Array.isArray(raw) && Object.hasOwn(detail.savedAnswers, id)) continue;
    const change = localChange(raw);
    if (change) changes[id] = change;
  }
  return unconfirmed(changes, detail);
}

/** 合并连续点击，联网或离开页面时提前发送。清理后忽略已在途的回执。 */
export function scheduleDraftSave(
  { id, pending, firstAnsweredAt }: Pick<WorkingDraft, 'id' | 'pending' | 'firstAnsweredAt'>,
  onSaved: (confirmed: ExamDraft) => void,
  onClosed: (id: string, url: string) => void,
) {
  let active = true;
  let sending = false;
  let timer = window.setTimeout(flush, 350);
  async function flush() {
    if (!active || sending) return;
    window.clearTimeout(timer);
    sending = true;
    try {
      const confirmed = await api<ExamDraft>(`/api/exams/${id}/answers`, {
        method: 'POST', json: { changes: pending, firstAnsweredAt }, keepalive: true,
      });
      if (active) onSaved(confirmed);
    } catch (error) {
      if (!active) return;
      if (error instanceof ApiError && (error.code === 'EXAM_EXPIRED' || error.code === 'CONFLICT')) {
        onClosed(id, `/result?exam=${id}`);
        return;
      }
      timer = window.setTimeout(flush, 3000);
    } finally {
      sending = false;
    }
  }
  window.addEventListener('online', flush);
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', flush);
  return () => {
    active = false;
    window.clearTimeout(timer);
    window.removeEventListener('online', flush);
    window.removeEventListener('pagehide', flush);
    document.removeEventListener('visibilitychange', flush);
  };
}

export function useExamDraft(submitting: boolean, onClosed: (id: string, url: string) => void) {
  const [draft, setDraft] = useState<WorkingDraft | null>(null);
  const restore = useCallback((detail: ExamDetail) => {
    const id = detail.exam.id;
    setDraft({
      id,
      confirmed: { savedAnswers: detail.savedAnswers, answerVersions: detail.answerVersions },
      pending: restorePending(detail, localEntries(id)),
      locallyStored: true,
      firstAnsweredAt: readJson<string | undefined>(STORAGE_KEYS.examFirstAnswer(id), undefined),
    });
  }, []);

  const answers = useMemo(() => {
    const result = { ...draft?.confirmed.savedAnswers };
    for (const [id, change] of Object.entries(draft?.pending ?? {})) result[id] = change.value;
    return result;
  }, [draft]);

  const choose = (questionId: string, value: string[]) => {
    if (!draft || submitting) return;
    const stored = localEntries(draft.id);
    const version = 1 + Math.max(
      draft.confirmed.answerVersions[questionId] ?? 0,
      draft.pending[questionId]?.version ?? 0,
      localChange(stored[questionId])?.version ?? 0,
    );
    const pending = { ...draft.pending, [questionId]: { version, value } };
    for (const [id, change] of Object.entries(pending)) {
      if (change.version >= (localChange(stored[id])?.version ?? 0)) stored[id] = change;
    }
    const locallyStored = writeJson(STORAGE_KEYS.examAnswers(draft.id), stored);
    let firstAnsweredAt = draft.firstAnsweredAt;
    if (!firstAnsweredAt && value.length && !Object.values(answers).some(answer => answer.length)) {
      firstAnsweredAt = new Date().toISOString();
      writeJson(STORAGE_KEYS.examFirstAnswer(draft.id), firstAnsweredAt);
    }
    setDraft({ ...draft, firstAnsweredAt, locallyStored, pending });
  };

  useEffect(() => {
    if (!draft || submitting || !Object.keys(draft.pending).length) return;
    return scheduleDraftSave(draft, confirmed => {
      setDraft(current => current && current.id === draft.id ? {
        ...current, confirmed, pending: unconfirmed(current.pending, confirmed),
      } : current);
    }, onClosed);
  }, [draft, submitting, onClosed]);

  const hasPending = draft && Object.keys(draft.pending).length > 0;
  const status = hasPending ? (draft.locallyStored ? '仅存本机' : '尚未保存') :
    Object.keys(answers).length > 0 ? '已保存' : null;
  return { restore, choose, answers, status, pending: draft?.pending, firstAnsweredAt: draft?.firstAnsweredAt };
}
