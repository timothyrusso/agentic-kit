import { create, type StateCreator, type StoreApi, type UseBoundStore } from 'zustand';

const resets = new Set<() => void>();

/**
 * Registers a store for {@link resetAllStores}. The reset target is the state the store's
 * initializer returned, so a persisted store goes back to its defaults, not to what it read from
 * storage. `createStore` and `createPersistedStore` call it; nothing else should.
 */
export function registerForReset<T>(store: StoreApi<T>): void {
  resets.add(() => store.setState(store.getInitialState(), true));
}

/**
 * A zustand store that registers for {@link resetAllStores}. Create each store once, at module
 * level, and expose it with `createSelectors`.
 */
export function createStore<T extends object>(initializer: StateCreator<T>): UseBoundStore<StoreApi<T>> {
  const store = create<T>()(initializer);
  registerForReset(store);
  return store;
}

/**
 * Puts every store back to its initial state, on sign-out and between tests. A persisted store
 * writes that initial state to its storage too.
 */
export function resetAllStores(): void {
  for (const reset of resets) reset();
}
