import catalog from '../../data/learning-content/v1.json';
import goldenCatalog from '../../data/learning-content/pilot/golden-catalog.json';
import displayIpa from '../../data/learning-content/pilot/vertical-slice-display-ipa-v1.json';
import { createContentRepository } from './repository';
import type { LearningContentCatalog } from './types';

/** Learning features should import this entry point, not a source file or JSON path. */
export const learningContentRepository = createContentRepository(catalog as LearningContentCatalog);

// Reviewed pilot content remains unchanged; this small Entry-only supplement records
// learner-facing IPA for the vertical slice without touching Britfone provenance.
const reviewedCatalog = {
  ...goldenCatalog,
  entries: goldenCatalog.entries.map(entry => {
    const approved = displayIpa.entries.find(row => row.entryId === entry.id);
    return approved ? { ...entry, pronunciation: { ...entry.pronunciation, displayIpa: approved.displayIpa, displaySourceVariant: approved.sourceVariant } } : entry;
  }),
} as LearningContentCatalog;
export const reviewedGoldenContentRepository = createContentRepository(reviewedCatalog, { includeReviewed: true });
