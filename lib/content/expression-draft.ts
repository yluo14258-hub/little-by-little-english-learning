import catalog from '../../data/learning-content/expression-content-v1/catalog.json';
import {createContentRepository} from './repository';
import type {LearningContentCatalog} from './types';

/** Editorial access to expression drafts; published learning pages keep their existing scope. */
export const expressionDraftContentRepository = createContentRepository(
  catalog as LearningContentCatalog,
  {includeUnpublished: true},
);
