import { reviewedGoldenContentRepository } from '../content/local';
import type { ContentRepository, LearningContentRecord } from '../content/repository';
import { VERTICAL_SLICE_ITEM_IDS } from '../content/vertical-slice';
import { createBrowserLearningStateRepository } from '../learning-state/repository';
import type { LearningActivity, LearningStateReadResult, LearningStateRepository } from '../learning-state/types';
import { getSpellingMastery } from './spelling-mastery';

export interface VocabularyModuleActivitySummary {
  activityCount: number;
  answerCount: number;
  correct: number;
  incorrect: number;
  lastActivityAt?: string;
  /** Only spelling has this evidence-based V1 status; other modules remain unassessed. */
  mastery: 'not-assessed' | 'needs-reinforcement' | 'independently-correct' | 'preliminarily-stable';
}

export interface VocabularyLearningStatus {
  entryId: string;
  learningItemId: string;
  hasActivity: boolean;
  activityCount: number;
  lastActivityAt?: string;
  modules: {
    vocabulary: VocabularyModuleActivitySummary;
    spelling: VocabularyModuleActivitySummary;
    pronunciation: VocabularyModuleActivitySummary;
  };
}

function summarizeModule(rows: LearningActivity[], module: 'vocabulary' | 'spelling' | 'pronunciation', mastery?: VocabularyModuleActivitySummary['mastery']): VocabularyModuleActivitySummary {
  const matching = rows.filter(row => row.module === module).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
  const answers = matching.flatMap(row => row.answer ? [row.answer] : []);
  return {
    activityCount: matching.length,
    answerCount: answers.length,
    correct: answers.filter(answer => answer.correct).length,
    incorrect: answers.filter(answer => !answer.correct).length,
    ...(matching[0] ? { lastActivityAt: matching[0].occurredAt } : {}),
    mastery: mastery ?? 'not-assessed',
  };
}

/** Facts only: an activity is not a mastery judgement, and senses stay keyed by LearningItem ID. */
export function summarizeVocabularyLearningStatus(
  activities: LearningActivity[], entryId: string, learningItemId: string,
): VocabularyLearningStatus {
  const rows = activities.filter(row => row.entryId === entryId && row.learningItemId === learningItemId)
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
  return {
    entryId, learningItemId,
    hasActivity: rows.length > 0,
    activityCount: rows.length,
    ...(rows[0] ? { lastActivityAt: rows[0].occurredAt } : {}),
    modules: {
      vocabulary: summarizeModule(rows, 'vocabulary'),
      spelling: summarizeModule(rows, 'spelling', getSpellingMastery(rows, entryId, learningItemId)),
      pronunciation: summarizeModule(rows, 'pronunciation'),
    },
  };
}

export interface VocabularyDataRepository {
  listAvailable(): Promise<LearningContentRecord[]>;
  getAvailable(entryId: string, learningItemId: string): Promise<LearningContentRecord | undefined>;
  loadLearningState(): LearningStateReadResult;
  getEntryLearningStatus(entryId: string): VocabularyStatusReadResult<VocabularyEntryLearningStatus>;
  getLearningStatus(entryId: string, learningItemId: string): VocabularyStatusReadResult<VocabularyLearningStatus>;
}

export type VocabularyStatusReadResult<T> =
  | { status: 'available'; value: T }
  | Exclude<LearningStateReadResult, { status: 'available' }>;

export interface VocabularyEntryLearningStatus {
  entryId: string;
  hasActivity: boolean;
  activityCount: number;
  lastActivityAt?: string;
  modules: VocabularyLearningStatus['modules'];
}

/**
 * Thin Vocabulary adapter over the reviewed Content Repository and the existing
 * Learning State Repository. It deliberately exposes only the current reviewed
 * word slice; draft catalogs remain inaccessible to learning features.
 */
export function createVocabularyDataRepository(
  content: ContentRepository = reviewedGoldenContentRepository,
  learningState: LearningStateRepository = createBrowserLearningStateRepository(),
): VocabularyDataRepository {
  const allowedIds = new Set<string>(VERTICAL_SLICE_ITEM_IDS);
  const listAvailable = async () => {
    const records = await Promise.all(VERTICAL_SLICE_ITEM_IDS.map(id => content.getItem(id)));
    return records.filter((record): record is LearningContentRecord => !!record && record.entry.kind === 'word' &&
      record.entry.status === 'reviewed' && record.item.status === 'reviewed')
      .map(record => ({ ...record, examples: record.examples.filter(example => example.status === 'reviewed') }));
  };

  function loadLearningState() { return learningState.load(); }

  return {
    listAvailable,
    async getAvailable(entryId, learningItemId) {
      if (!allowedIds.has(learningItemId)) return undefined;
      const record = await content.getItem(learningItemId);
      if (!record || record.entry.id !== entryId || record.entry.kind !== 'word' ||
          record.entry.status !== 'reviewed' || record.item.status !== 'reviewed') return undefined;
      return { ...record, examples: record.examples.filter(example => example.status === 'reviewed') };
    },
    loadLearningState,
    getEntryLearningStatus(entryId) {
      const result = learningState.load();
      if (result.status !== 'available') return result;
      const rows = result.document.activities.filter(row => row.entryId === entryId)
        .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
      return { status: 'available', value: {
        entryId, hasActivity: rows.length > 0, activityCount: rows.length,
        ...(rows[0] ? { lastActivityAt: rows[0].occurredAt } : {}),
        modules: {
          vocabulary: summarizeModule(rows, 'vocabulary'),
          spelling: summarizeModule(rows, 'spelling'),
          pronunciation: summarizeModule(rows, 'pronunciation'),
        },
      }};
    },
    getLearningStatus(entryId, learningItemId) {
      const result = learningState.load();
      return result.status === 'available'
        ? { status: 'available', value: summarizeVocabularyLearningStatus(result.document.activities, entryId, learningItemId) }
        : result;
    },
  };
}

export const vocabularyDataRepository = createVocabularyDataRepository();
