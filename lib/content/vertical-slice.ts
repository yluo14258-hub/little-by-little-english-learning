import { reviewedGoldenContentRepository } from './local';
import type { LearningContentRecord } from './repository';

// Selection only: all teaching text, meanings and examples come from the repository.
export const VERTICAL_SLICE_ITEM_IDS = [
  'itm_apple-fruit',
  'itm_water-liquid',
  'itm_bank-institution',
  'itm_read-text',
  'itm_light-not-heavy',
  'itm_light-illumination',
  'itm_watch-view',
  'itm_watch-timepiece',
  'itm_advice-guidance',
  'itm_decide-choose',
] as const;

export async function getVerticalSliceRecords(): Promise<LearningContentRecord[]> {
  const records = await Promise.all(VERTICAL_SLICE_ITEM_IDS.map(id => reviewedGoldenContentRepository.getItem(id)));
  if (records.some(record => !record)) throw new Error('Reviewed vertical-slice content is incomplete');
  return records as LearningContentRecord[];
}
