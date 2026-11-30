/**
 * 极轻 store（<40 行语义），只在单个 island 内部使用，替代 redux/zustand。
 * 子组件订阅同一份答题状态时用它，不跨 island。
 */
import { useSyncExternalStore } from 'react';

export interface Store<S> {
  get: () => S;
  set: (patch: Partial<S> | ((state: S) => Partial<S>)) => void;
  subscribe: (listener: (state: S) => void) => () => void;
}

export function createStore<S extends object>(initial: S): Store<S> {
  let state = initial;
  const listeners = new Set<(state: S) => void>();

  return {
    get: () => state,
    set: (patch) => {
      const next = typeof patch === 'function' ? patch(state) : patch;
      state = { ...state, ...next };
      for (const listener of listeners) listener(state);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function useStore<S extends object>(store: Store<S>): S {
  return useSyncExternalStore(
    (listener) => store.subscribe(() => listener()),
    () => store.get(),
    () => store.get(),
  );
}
