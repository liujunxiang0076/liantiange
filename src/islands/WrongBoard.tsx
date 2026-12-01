/**
 * 错题本 / 收藏（PRD 5.5，双 tab 不新增路由）。
 * 列表用 island 渲染（架构已确认的偏差）：双 tab + 三组筛选 + 销号规则常驻。
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { MASTER_CONSECUTIVE_CORRECT, QUESTION_TYPES, TYPE_META } from '../shared/constants.ts';
import type { FavoriteItem, SubjectId, WrongListData, WrongItem } from '../shared/types.ts';
import { apiGet, apiPost, errorMessage } from '../lib/api.ts';
import { normalizeQuestionText, relativeTime, summary } from '../lib/format.ts';
import { ActionBar } from './ui/ActionBar.tsx';
import { ChipRow } from './ui/ChipRow.tsx';
import { ErrorLine } from './ui/ErrorLine.tsx';
import { SegmentedTabs } from './ui/SegmentedTabs.tsx';
import { Skeleton } from './ui/Skeleton.tsx';
import { ExplanationPanel, ExplanationProvider } from './practice/ExplanationPanel.tsx';

type Tab = 'wrong' | 'favorite';
type StatusFilter = 'pending' | 'mastered';

export interface WrongBoardProps {
  aiEnabled: boolean;
  initialTab: Tab;
  initialCount: number;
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

function masteryProgress(item: WrongItem): string {
  return `${Math.min(item.consecutiveCorrect, MASTER_CONSECUTIVE_CORRECT)}/${MASTER_CONSECUTIVE_CORRECT}`;
}

function WrongDetails({ item }: { item: WrongItem }): JSX.Element {
  const options = item.type === 'judge' || item.type === 'reading_judge'
    ? [{ key: 'T', text: '正确' }, { key: 'F', text: '错误' }]
    : item.options;
  return (
    <details className="group whitespace-normal break-words">
      <summary className="cursor-pointer list-inside truncate text-ink group-open:whitespace-pre-wrap">
        {normalizeQuestionText(item.stem)}
      </summary>
      <div className="mt-2 space-y-2">
        <ul>{options.map(({ key, text }) => <li key={key}>{key}. {normalizeQuestionText(text)}</li>)}</ul>
        <p>我的答案：{item.userAnswer.join('、') || '暂无记录'}</p>
        <p>正确答案：{item.answer.join('、')}</p>
        <ExplanationPanel questionId={item.questionId} explanation={item.explanation} aiGenerated={item.aiGenerated} />
      </div>
    </details>
  );
}

export function WrongBoard({ initialTab, initialCount, aiEnabled }: WrongBoardProps): JSX.Element {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [status, setStatus] = useState<StatusFilter>('pending');
  const [subject, setSubject] = useState('all');
  const [type, setType] = useState('all');
  const [wrongData, setWrongData] = useState<WrongListData | null>(null);
  const [favoriteData, setFavoriteData] = useState<FavoriteListData | null>(null);
  const [loadedPath, setLoadedPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const params = new URLSearchParams({ limit: '50' });
  if (subject !== 'all') params.set('subjectId', subject);
  if (type !== 'all') params.set('type', type);
  if (tab === 'wrong') params.set('status', status);
  const path = `/api/${tab === 'wrong' ? 'wrong' : 'favorites'}?${params}`;
  const loading = !error && loadedPath !== path;

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setError(null);

    apiGet<WrongListData | FavoriteListData>(path, controller.signal)
      .then((payload) => {
        if (!active) return;
        if (tab === 'wrong') setWrongData(payload as WrongListData);
        else setFavoriteData(payload as FavoriteListData);
        setLoadedPath(path);
      })
      .catch((caught: unknown) => {
        if (!active) return;
        if (caught instanceof DOMException && caught.name === 'AbortError') return;
        setError(errorMessage(caught));
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [path, tab, reloadKey]);

  const items: Array<WrongItem | FavoriteItem> = useMemo(() => {
    if (loadedPath !== path) return [];
    if (tab === 'wrong') return wrongData?.items ?? [];
    return favoriteData?.items ?? [];
  }, [loadedPath, path, tab, wrongData, favoriteData]);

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
      await apiPost('/api/favorites/remove', { questionId });
      setReloadKey((value) => value + 1);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }, []);

  const initialFilter = tab === initialTab && subject === 'all' && type === 'all' && status === 'pending';
  const count = loadedPath === path
    ? (tab === 'wrong' ? wrongData?.total : favoriteData?.total)
    : loadedPath === null && initialFilter ? initialCount : undefined;
  const heading = tab === 'favorite' ? '收藏题目' : status === 'mastered' ? '已掌握错题' : '待复习错题';

  return (
    <ExplanationProvider enabled={aiEnabled}>
      <div className="flex flex-col gap-4 py-4 pb-[calc(var(--bar-h)+var(--safe-b)+24px)]">
        <header className="flex flex-col gap-1">
          <p className="text-numlg font-semibold leading-none tabular-nums text-ink">{count ?? '—'}</p>
          <p className="text-tiny text-ink-2">{heading}</p>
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

        {/* 两行、组间可辨：行1 科目（横滚 + 右端渐变暗示）；行2 题型（横滚）｜竖线｜状态（固定） */}
        <div className="flex flex-col gap-[12px]">
          <div className="relative">
            <ChipRow
              ariaLabel="按科目筛选"
              options={SUBJECT_OPTIONS}
              value={subject}
              onChange={setSubject}
            />
            <div
              className="pointer-events-none absolute inset-y-0 right-0 w-[24px] bg-gradient-to-l from-white to-transparent"
              aria-hidden="true"
            />
          </div>

          <div className="flex items-center gap-2 md:flex-col md:items-start">
            <div className="relative min-w-0 flex-1 md:w-full md:[&>[role=group]]:flex-wrap">
              <ChipRow
                ariaLabel="按题型筛选"
                options={TYPE_OPTIONS}
                value={type}
                onChange={setType}
                bleed={false}
              />
              <div
                className="pointer-events-none absolute inset-y-0 right-0 w-[56px] md:hidden bg-gradient-to-l from-white via-white to-transparent"
                aria-hidden="true"
              />
            </div>

            {tab === 'wrong' ? (
              <>
                <span className="h-[20px] w-px shrink-0 bg-line md:hidden" aria-hidden="true" />
                <div className="flex shrink-0 gap-2 md:w-full md:flex-wrap" role="group" aria-label="按状态筛选">
                  {STATUS_OPTIONS.map((option) => {
                    const selected = status === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={selected}
                        onClick={() =>
                          setStatus(option.value === 'mastered' ? 'mastered' : 'pending')
                        }
                        className={`flex h-[36px] items-center justify-center whitespace-nowrap rounded-full border px-3 md:min-w-max md:shrink-0 md:px-4 text-aux transition-colors duration-tap ${
                          selected
                            ? 'border-brand bg-brand-soft text-brand'
                            : 'border-line bg-white text-ink-2'
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </>
            ) : null}
          </div>
        </div>

        {tab === 'wrong' ? (
          <p className="text-tiny text-ink-2">连续答对 {MASTER_CONSECUTIVE_CORRECT} 次才算掌握</p>
        ) : null}

        {/* 桌面端：主按钮在筛选行右侧（不浮在页面底部） */}
        <div className="hidden items-center justify-end md:flex">
          <button
            type="button"
            onClick={() => void startGroup()}
            disabled={items.length === 0 || busy}
            className="flex h-[44px] items-center rounded-control bg-brand px-6 text-aux font-medium text-white transition-colors duration-press active:bg-brand-press disabled:bg-line disabled:text-ink-2"
          >
            {busy ? '正在组题…' : tab === 'wrong' ? '开始重练（最多 20 题）' : '开始练习'}
          </button>
        </div>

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
          <>
            {/* 移动端：卡片列表 */}
            <ul className="flex flex-col gap-2 md:hidden">
              {items.map((item) => {
                const isWrong = tab === 'wrong';
                const wrongItem = item as WrongItem;
                return (
                  <li
                    key={item.questionId}
                    className="rounded-card border border-line bg-white px-4 py-2"
                  >
                    {isWrong ? <WrongDetails item={wrongItem} /> : (
                      <p className="truncate text-aux text-ink">{summary(item.stem, 52)}</p>
                    )}
                    <div className="mt-1 flex items-center gap-2 text-tiny text-ink-2">
                      <span>{TYPE_META[item.type].label}</span>
                      {isWrong ? (
                        <>
                          <span className="text-wrong">错 {wrongItem.wrongCount} 次</span>
                          <span>{relativeTime(wrongItem.lastWrongAt)}</span>
                          <span className="ml-auto text-right">
                            {wrongItem.masteredAt ? '已掌握' : '待复习'}
                            <span className="block tabular-nums">连续答对 {masteryProgress(wrongItem)}</span>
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

            {/* 桌面端：标准表格（1px 细线、无斑马纹） */}
            <table className="hidden w-full border-collapse text-aux md:table">
              <thead>
                <tr className="border-b border-line text-tiny text-ink-2">
                  <th className="py-2 text-left font-normal">题干</th>
                  <th className="py-2 text-left font-normal">题型</th>
                  {tab === 'wrong' ? (
                    <>
                      <th className="py-2 text-right font-normal">错误次数</th>
                      <th className="py-2 text-right font-normal">最近做错</th>
                      <th className="py-2 text-right font-normal">状态</th>
                      <th className="py-2 text-right font-normal">连续答对</th>
                    </>
                  ) : (
                    <>
                      <th className="py-2 text-right font-normal">收藏时间</th>
                      <th className="py-2 text-right font-normal">操作</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const isWrong = tab === 'wrong';
                  const wrongItem = item as WrongItem;
                  return (
                    <tr key={item.questionId} className="border-b border-line last:border-b-0">
                      <td className="max-w-[420px] truncate py-2 pr-4 text-ink">
                        {isWrong ? <WrongDetails item={wrongItem} /> : summary(item.stem, 60)}
                      </td>
                      <td className="py-2 text-ink-2">{TYPE_META[item.type].label}</td>
                      {isWrong ? (
                        <>
                          <td className="py-2 text-right tabular-nums text-wrong">
                            {wrongItem.wrongCount}
                          </td>
                          <td className="py-2 text-right text-ink-2">
                            {relativeTime(wrongItem.lastWrongAt)}
                          </td>
                          <td className="py-2 text-right text-ink-2">
                            {wrongItem.masteredAt ? '已掌握' : '待复习'}
                          </td>
                          <td className="py-2 text-right tabular-nums text-ink-2">
                            {masteryProgress(wrongItem)}
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="py-2 text-right text-ink-2">
                            {relativeTime((item as FavoriteItem).createdAt)}
                          </td>
                          <td className="py-2 text-right">
                            <button
                              type="button"
                              onClick={() => void unfavorite(item.questionId)}
                              className="text-brand"
                            >
                              取消收藏
                            </button>
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        )}
      </div>

      {/* 移动端：底部固定主按钮（桌面端按钮已在筛选行右侧） */}
      <div className="md:hidden">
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
      </div>
    </ExplanationProvider>
  );
}

export default WrongBoard;
