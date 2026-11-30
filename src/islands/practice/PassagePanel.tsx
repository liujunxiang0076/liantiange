/**
 * 篇章区（PRD 5.3 篇章题专属 / Q7）：
 *   移动端（≤768）：折叠为「查看原文」按钮，点开为 70dvh 可滚面板，题目区仍可操作
 *   桌面（>768）：左栏常驻、独立滚动、始终可见
 */
import type { PassageDTO } from '../../shared/types.ts';

export interface PassagePanelProps {
  passage: PassageDTO;
  mobileOpen: boolean;
  onToggle: () => void;
}

export function PassagePanel({ passage, mobileOpen, onToggle }: PassagePanelProps): JSX.Element {
  return (
    <>
      {/* 移动端：折叠 + 展开 */}
      <div className="md:hidden">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={mobileOpen}
          className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-control border border-line bg-white px-4 text-aux text-ink-2 active:bg-surface-2"
        >
          <span className="truncate">
            {mobileOpen ? '收起原文' : '查看原文'} · {passage.title}
          </span>
          <span aria-hidden="true">{mobileOpen ? '−' : '+'}</span>
        </button>
        {mobileOpen ? (
          <div className="fade-in mt-2 max-h-[70dvh] overflow-y-auto overscroll-contain rounded-control border border-line bg-white p-4">
            <h2 className="text-aux font-medium text-ink-2">{passage.title}</h2>
            <p className="mt-2 whitespace-pre-wrap break-words text-body leading-[1.8] text-ink">
              {passage.content}
            </p>
          </div>
        ) : null}
      </div>

      {/* 桌面端：常驻左栏 */}
      <div className="hidden md:flex md:max-h-[calc(100dvh-140px)] md:flex-col md:overflow-hidden md:rounded-card md:border md:border-line md:bg-white">
        <h2 className="shrink-0 border-b border-line px-4 py-2 text-aux font-medium text-ink-2">
          {passage.title}
        </h2>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">
          <p className="whitespace-pre-wrap break-words text-body leading-[1.8] text-ink">{passage.content}</p>
        </div>
      </div>
    </>
  );
}
