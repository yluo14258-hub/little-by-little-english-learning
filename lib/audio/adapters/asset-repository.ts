import type { AudioAssetRepository } from '../types';
/** Phase 1: no real assets, storage, localStorage or network cache. */
export const assetRepository: AudioAssetRepository = { find: () => null };
