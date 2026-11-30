/**
 * matchMedia hook：统一 768 断点与 prefers-reduced-motion 的 JS 侧判断。
 */
import { useEffect, useState } from 'react';

export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const list = window.matchMedia(query);
    setMatches(list.matches);
    const handler = (event: MediaQueryListEvent): void => setMatches(event.matches);
    if (typeof list.addEventListener === 'function') {
      list.addEventListener('change', handler);
      return () => list.removeEventListener('change', handler);
    }
    list.addListener(handler);
    return () => list.removeListener(handler);
  }, [query]);

  return matches;
}

/** >768px 视为桌面布局（与 tailwind screens.md = 769px 对齐） */
export const useIsDesktop = (): boolean => useMedia('(min-width: 769px)');

/** 触屏 / 窄屏：用于篇章折叠与抽屉 */
export const useIsMobile = (): boolean => useMedia('(max-width: 768px)');
