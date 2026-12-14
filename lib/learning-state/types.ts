export const LEARNING_STATE_SCHEMA_VERSION = 1 as const;
export const LEARNING_STATE_STORAGE_KEY = 'little-by-little.learning-state.v1';

export type LearningModule =
  | 'learn'
  | 'vocabulary'
  | 'spelling'
  | 'pronunciation'
  | 'ipa'
  | 'listening'
  | 'speaking'
  | 'review'
  | 'exam';

/** A completed, timed learning activity or a single answer attempt. Page views are not activities. */
export interface LearningActivity {
  id: string;
  occurredAt: string;
  /** Calendar date in timeZone at the time of the activity, retained across midnight and travel. */
  localDate: string;
  timeZone: string;
  module: LearningModule;
  entryId?: string;
  learningItemId?: string;
  /** Stable ID for an IPA phoneme lesson; never aliases an Entry or LearningItem. */
  phonemeId?: string;
  /** Stable reviewed example answered in Listening; response points to the selected example meaning. */
  exampleId?: string;
  responseExampleId?: string;
  /** Practice round identity for idempotent Listening recovery. */
  sessionId?: string;
  durationSeconds?: number;
  answer?: { correct: boolean };
  /** Optional evidence for spelling attempts; absent on legacy records means unknown, not independent. */
  spelling?: { sessionId: string; hintLevel: 0 | 1 | 2 | 3; answerViewed: boolean };
  /** Objective spelling answer recorded during Review; absent from existing records. */
  review?: { practiceType: 'spelling'; sessionId: string; hintLevel: 0 | 1 | 2 | 3; answerViewed: boolean };
  /** A completed speaking exercise; audio stays in browser memory and is never part of this record. */
  speaking?: { sessionId: string; exampleId: string; mode: 'shadowing' | 'recall'; referenceViewed: boolean };
}

export type NewLearningActivity = Omit<LearningActivity, 'id' | 'occurredAt' | 'localDate' | 'timeZone'> & {
  occurredAt?: string;
  timeZone?: string;
};

export interface LearningStateDocument {
  schemaVersion: typeof LEARNING_STATE_SCHEMA_VERSION;
  activities: LearningActivity[];
}

export type LearningStateReadResult =
  | { status: 'available'; document: LearningStateDocument; hasStoredData: boolean }
  | { status: 'unavailable'; reason: 'storage-unavailable' | 'read-failed' }
  | { status: 'invalid-data' }
  | { status: 'unsupported-version'; version: number };

export type LearningStateWriteResult =
  | { status: 'saved'; duplicate: boolean }
  | { status: 'unavailable'; reason: 'storage-unavailable' | 'read-failed' | 'write-failed' }
  | { status: 'invalid-data' }
  | { status: 'unsupported-version'; version: number };

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface LearningStateRepository {
  load(): LearningStateReadResult;
  append(activity: LearningActivity): LearningStateWriteResult;
}

export interface AccuracySummary {
  status: 'available' | 'no-attempts';
  correct: number;
  incorrect: number;
  total: number;
  percentage: number | null;
}

export interface DashboardLearningSummary {
  today: {
    activityCount: number;
    durationSeconds: number;
    learningItemCount: number;
    entryCount: number;
    moduleActivityCounts: Partial<Record<LearningModule, number>>;
  };
  streakDays: number;
  activeDaysThisWeek: string[];
  durationByDayThisWeek: Array<{ date: string; durationSeconds: number }>;
  learningItemsTouched: number;
  entriesTouched: number;
  /** Kept separate because correct-answer rates from different modules are not necessarily comparable. */
  accuracyByModule: Partial<Record<LearningModule,AccuracySummary>>;
  review: AccuracySummary;
  mastery: { status: 'not-connected' };
}
