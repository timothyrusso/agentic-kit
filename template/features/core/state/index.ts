import type { FeatureTier } from '@timothyrusso/arch-rules';

export const FEATURE_TIER: FeatureTier = 0;

export {
  createPersistedStore,
  type KeyValueStorage,
  type PersistedStoreOptions,
} from '@/features/core/state/createPersistedStore';
export { createSelectors, type WithSelectors } from '@/features/core/state/createSelectors';
export { createStore, resetAllStores } from '@/features/core/state/createStore';
