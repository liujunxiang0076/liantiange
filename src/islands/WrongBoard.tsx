/**
 * 错题本 / 收藏（PRD 5.5，双 tab 不新增路由）。
 * 列表用 island 渲染（架构已确认的偏差）：双 tab + 三组筛选 + 销号规则常驻。
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { QUESTION_TYPES, TYPE_META } from '../shared/constants.ts';
import type { FavoriteItem, SubjectId, WrongListData, WrongItem } from '../shared/types.ts';
import { apiDelete, apiGet, apiPost, errorMessage } from '../lib/api.ts';
import { relativeTime, summary } from '../lib/format.ts';
import { ActionBar } from './ui/ActionBar.tsx';
import { ChipRow } from './ui/ChipRow.tsx';
import { ErrorLine } from './ui/ErrorLine.tsx';
import { SegmentedTabs } from './ui/SegmentedTabs.tsx';
import { Skeleton } from './ui/Skeleton.tsx';

type Tab = 'wrong' | 'favorite';
type StatusFilter = 'pending' | 'mastered';

export interface WrongBoardProps {
  initialTab: Tab;
  pendingCount: number;
}

interface FavoriteListData {
  items: FavoriteItem[];
  total: number;
}

const SUBJECT_OPTIONS = [
  { value: 'all', label: '全部科目' },
  { value: 'english4', label: '大学英语（4）' },
  { value: 'autocontrol', label: '自动控制原理' },
];

const TYPE_OPTIONS = [
  { value: 'all', label: '全部题型' },
  ...QUESTION_TYPES.map((type) => ({ value: type as string, label: TYPE_META[type].label })),
];

const STATUS_OPTIONS = [
  { value: 'pending', label: '待复习' },
  { value: 'mastered', label: '已掌握' },
];

export function WrongBoard({ initialTab, pendingCount }: WrongBoardProps): JSX.Element {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [status, setStatus] = useState<StatusFilter>('pending');
  const [subject, setSubject] = useState('all');
  const [type, setType] = useState('all');
  const [wrongData, setWrongData] = useState<WrongListData | null>(null);
  const [favoriteData, setFavoriteData] = useState<FavoriteListData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError(null);

    const params = new URLSearchParams({ limit: '50' });
    if (subject !== 'all') params.set('subjectId', subject);
    const path =
      tab === 'wrong'
        ? `/api/wrong?${new URLSearchParams({
            ...Object.fromEntries(params),
            status,
            ...(type !== 'all' ? { type } : {}),
          }).toString()}`
        : `/api/favorites?${params.toString()}`;

    apiGet<WrongListData | FavoriteListData>(path, controller.signal)
      .then((payload) => {
        if (!active) return;
        if (tab === 'wrong') setWrongData(payload as WrongListData);
        else setFavoriteData(payload as FavoriteListData);
        setLoading(false);
      })
      .catch((caught: unknown) => {
        if (!active) return;
        if (caught instanceof DOMException && caught.name === 'AbortError') return;
        setError(errorMessage(caught));
        setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [tab, status, subject, type, reloadKey]);

  const items: Array<WrongItem | FavoriteItem> = useMemo(() => {
    if (tab === 'wrong') return wrongData?.items ?? [];
    return favoriteData?.items ?? [];
  }, [tab, wrongData, favoriteData]);

  const startGroup = useCallback(async () => {
    if (items.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    const first = items[0];
    const subjectForGroup: SubjectId =
      subject !== 'all' ? (subject as SubjectId) : ((first?.subjectId as SubjectId) ?? 'autocontrol');
    try {
      const payload = await apiPost<{ group: { id: string } }>('/api/practice/groups', {
        subjectId: subjectForGroup,
        mode: tab === 'wrong' ? 'wrong' : 'favorite',
        limit: 20,
      });
      window.location.assign(`/practice?group=${payload.group.id}`);
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }, [items, busy, subject, tab]);

  const unfavorite = useCallback(async (questionId: string) => {
    try {
      await apiDelete(`/api/favorites/${questionId}`);
      setFavoriteData((previous) =>
        previous
          ? { items: previous.items.filter((item) => item.questionId !== questionId), total: previous.total - 1 }
          : previous,
      );
    } catch {
      // 取消失败时保持列表不变
    }
  }, []);

  const pending = wrongData?.pendingCount ?? pendingCount;

  return (
    <>
      <div className="flex flex-col gap-4 py-4 pb-[calc(var(--bar-h)+var(--safe-b)+24px)]">
        <header className="flex flex-col gap-1">
          <p className="text-numlg font-semibold leading-none tabular-nums text-ink">{pending}</p>
          <p className="text-tiny text-ink-2">待复习错题</p>
        </header>

        <SegmentedTabs
          ariaLabel="错题本与收藏"
          value={tab}
          onChange={(value) => setTab(value)}
          options={[
            { value: 'wrong', label: '错题', badge: wrongData?.pendingCount },
            { value: 'favorite', label: '收藏', badge: favoriteData?.total },
          ]}
        />

        <div className="flex flex-col gap-2">
          <ChipRow
            ariaLabel="按科目筛选"
            options={SUBJECT_OPTIONS}
            value={subject}
            onChange={setSubject}
          />
          <ChipRow ariaLabel="按题型筛选" options={TYPE_OPTIONS} value={type} onChange={setType} />
          {tab === 'wrong' ? (
            <ChipRow
              ariaLabel="按状态筛选"
              options={STATUS_OPTIONS}
              value={status}
              onChange={(value) => setStatus(value === 'mastered' ? 'mastered' : 'pending')}
            />
          ) : null}
        </div>

        {tab === 'wrong' ? (
          <p className="text-tiny text-ink-2">错题重练连续答对 2 次自动移入已掌握</p>
        ) : null}

        {loading ? (
          <div className="flex flex-col gap-2">
            <Skeleton height="64px" />
            <Skeleton height="64px" />
            <Skeleton height="64px" />
            <Skeleton height="64px" />
            <Skeleton height="64px" />
          </div>
        ) : error ? (
          <ErrorLine message={error} onRetry={() => setReloadKey((value) => value + 1)} />
        ) : items.length === 0 ? (
          <p className="py-10 text-center text-aux text-ink-2">
            {tab === 'wrong' ? '暂无错题，继续保持' : '还没有收藏的题目'}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {items.map((item) => {
              const isWrong = tab === 'wrong';
              const wrongItem = item as WrongItem;
              return (
                <li
                  key={item.questionId}
                  className="rounded-card border border-line bg-white px-4 py-2"
                >
                  <p className="truncate text-aux text-ink">{summary(item.stem, 52)}</p>
                  <div className="mt-1 flex items-center gap-2 text-tiny text-ink-2">
                    <span>{TYPE_META[item.type].label}</span>
                    {isWrong ? (
                      <>
                        <span className="text-wrong">错 {wrongItem.wrongCount} 次</span>
                        <span>{relativeTime(wrongItem.lastWrongAt)}</span>
                        <span className="ml-auto">
                          {wrongItem.masteredAt
                            ? '已掌握'
                            : wrongItem.consecutiveCorrect > 0
                              ? `连对 ${wrongItem.consecutiveCorrect}/2`
                              : '待复习'}
                        </span>
                      </>
                    ) : (
                      <>
                        <span>{relativeTime((item as FavoriteItem).createdAt)}</span>
                        <button
                          type="button"
                          onClick={() => void unfavorite(item.questionId)}
                          className="ml-auto flex min-h-[44px] items-center px-2 text-brand"
                        >
                          取消收藏
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <ActionBar
        variant="single"
        primary={{
          label: busy
            ? '正在组题…'
            : tab === 'wrong'
              ? '开始重练（最多 20 题）'
              : '开始练习',
          onClick: () => void startGroup(),
          disabled: items.length === 0,
          loading: busy,
        }}
      />
    </>
  );
}

export default WrongBoard;
