import type { StoreApi, UseBoundStore } from 'zustand';

/** One `use<Key>()` hook per key of the state, each subscribing to that key alone. */
export type Selectors<T> = { readonly [K in keyof T & string as `use${Capitalize<K>}`]: () => T[K] };

/**
 * The selector hooks of a store, on an object of their own: `itemDraftSelectors.useName()`. The
 * React Compiler knows a hook only by its `use` name, so a selector named otherwise may be skipped.
 * Call it once, at module level, where the store is created.
 */
export function createSelectors<T extends object>(store: UseBoundStore<StoreApi<T>>): Selectors<T> {
  const selectors: Record<string, () => unknown> = {};
  for (const key of Object.keys(store.getState()) as (keyof T & string)[]) {
    selectors[`use${key.charAt(0).toUpperCase()}${key.slice(1)}`] = () => store(state => state[key]);
  }
  return selectors as Selectors<T>;
}
