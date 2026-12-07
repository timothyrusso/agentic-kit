import { create, type StateCreator, type StoreApi, type UseBoundStore } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { registerForReset } from '@/features/core/state/createStore';

/**
 * The synchronous key-value storage a persisted store writes to. It is a plain object, not a Tag,
 * because `state/` imports no `effect`: the app wraps its storage library in these three functions.
 */
export interface KeyValueStorage {
  readonly getString: (key: string) => string | undefined;
  readonly set: (key: string, value: string) => void;
  readonly delete: (key: string) => void;
}

/** What every persisted store declares. None of the first five is optional. */
export interface PersistedStoreOptions<T, P> {
  /** The storage key. Stable for the life of the app: never put a version in it. */
  readonly name: string;
  /** Bumped on every breaking change to the persisted shape. */
  readonly version: number;
  readonly storage: KeyValueStorage;
  /** The fields that reach the storage. Actions and transient flags stay out. */
  readonly partialize: (state: T) => P;
  /** Turns what an older `version` stored into the current shape. */
  readonly migrate: (persisted: unknown, fromVersion: number) => P;
  /** Drops what went stale while the app was closed (an expired date, say). Pure. */
  readonly sanitize?: (persisted: P) => P;
}

/**
 * A zustand store that survives a relaunch and registers for `resetAllStores`. Unreadable stored
 * data is ignored and the store starts from its initial state.
 */
export function createPersistedStore<T extends object, P extends Partial<T>>(
  initializer: StateCreator<T>,
  options: PersistedStoreOptions<T, P>,
): UseBoundStore<StoreApi<T>> {
  const { storage, sanitize, ...rest } = options;
  const store = create<T>()(
    persist(initializer, {
      ...rest,
      storage: createJSONStorage<P>(() => ({
        getItem: key => storage.getString(key) ?? null,
        setItem: (key, value) => storage.set(key, value),
        removeItem: key => storage.delete(key),
      })),
      merge: (persisted, current) => ({
        ...current,
        ...(sanitize === undefined ? (persisted as P) : sanitize(persisted as P)),
      }),
    }),
  );
  registerForReset(store);
  return store;
}
