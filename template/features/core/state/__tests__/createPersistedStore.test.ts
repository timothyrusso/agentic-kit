import { createPersistedStore, type KeyValueStorage, resetAllStores } from '@/features/core/state';

interface DraftState {
  readonly name: string;
  readonly step: number;
  readonly setName: (name: string) => void;
  readonly setStep: (step: number) => void;
}

type PersistedDraft = Pick<DraftState, 'name'>;

const KEY = 'draft';

function makeMemoryStorage(): { readonly storage: KeyValueStorage; readonly entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    entries,
    storage: {
      getString: key => entries.get(key),
      set: (key, value) => {
        entries.set(key, value);
      },
      delete: key => {
        entries.delete(key);
      },
    },
  };
}

function makeDraftStore(storage: KeyValueStorage, version = 1) {
  return createPersistedStore<DraftState, PersistedDraft>(
    set => ({
      name: '',
      step: 0,
      setName: name => set({ name }),
      setStep: step => set({ step }),
    }),
    {
      name: KEY,
      version,
      storage,
      partialize: ({ name }) => ({ name }),
      migrate: () => ({ name: 'migrated' }),
      sanitize: persisted => (persisted.name === 'stale' ? { name: '' } : persisted),
    },
  );
}

function stored(entries: Map<string, string>): unknown {
  return JSON.parse(entries.get(KEY) ?? 'null');
}

describe('createPersistedStore', () => {
  it('writes only the partialized fields, with the version', () => {
    const { storage, entries } = makeMemoryStorage();
    const store = makeDraftStore(storage);
    store.getState().setName('Ada');
    store.getState().setStep(3);
    expect(stored(entries)).toEqual({ state: { name: 'Ada' }, version: 1 });
  });

  it('reads the stored fields back and keeps the actions', () => {
    const { storage } = makeMemoryStorage();
    makeDraftStore(storage).getState().setName('Ada');
    const relaunched = makeDraftStore(storage);
    expect(relaunched.getState().name).toBe('Ada');
    expect(relaunched.getState().step).toBe(0);
    relaunched.getState().setStep(2);
    expect(relaunched.getState().step).toBe(2);
  });

  it('resets to the initial state, not to what it read, and stores that', () => {
    const { storage, entries } = makeMemoryStorage();
    makeDraftStore(storage).getState().setName('Ada');
    const relaunched = makeDraftStore(storage);
    resetAllStores();
    expect(relaunched.getState().name).toBe('');
    expect(stored(entries)).toEqual({ state: { name: '' }, version: 1 });
  });

  it('migrates what an older version stored', () => {
    const { storage, entries } = makeMemoryStorage();
    entries.set(KEY, JSON.stringify({ state: { name: 'old' }, version: 1 }));
    expect(makeDraftStore(storage, 2).getState().name).toBe('migrated');
    expect(stored(entries)).toEqual({ state: { name: 'migrated' }, version: 2 });
  });

  it('sanitizes what it reads', () => {
    const { storage, entries } = makeMemoryStorage();
    entries.set(KEY, JSON.stringify({ state: { name: 'stale' }, version: 1 }));
    expect(makeDraftStore(storage).getState().name).toBe('');
  });

  it('starts from the initial state when the stored data is unreadable', () => {
    const { storage, entries } = makeMemoryStorage();
    entries.set(KEY, '{not json');
    expect(makeDraftStore(storage).getState().name).toBe('');
  });
});
