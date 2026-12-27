import { act, renderHook } from '@testing-library/react-native';
import { createSelectors, createStore, resetAllStores } from '@/features/core/state';

const useCounterStore = createStore<{ readonly count: number; readonly increment: () => void }>(set => ({
  count: 0,
  increment: () => set(state => ({ count: state.count + 1 })),
}));
const counterSelectors = createSelectors(useCounterStore);

afterEach(resetAllStores);

describe('createSelectors', () => {
  it('names each hook `use` plus its key, which is how the React Compiler knows a hook', () => {
    expect(Object.keys(counterSelectors)).toEqual(['useCount', 'useIncrement']);
  });

  it('exposes one hook per key, which re-renders when that key changes', async () => {
    const { result } = await renderHook(() => counterSelectors.useCount());
    expect(result.current).toBe(0);
    await act(() => useCounterStore.getState().increment());
    expect(result.current).toBe(1);
  });

  it('resetAllStores puts the store back to its initial state', () => {
    useCounterStore.getState().increment();
    resetAllStores();
    expect(useCounterStore.getState().count).toBe(0);
  });
});
