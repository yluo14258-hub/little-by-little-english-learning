import catalog from '../../data/learning-content/phrase-content-v1/catalog.json';
import {createContentRepository} from './repository';
import type {LearningContentCatalog} from './types';

/** Editorial access to all 250 phrase drafts; learning pages keep their current repository. */
export const phraseDraftContentRepository = createContentRepository(
  catalog as LearningContentCatalog,
  {includeUnpublished: true},
);
