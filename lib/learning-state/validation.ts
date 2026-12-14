import {localDateKey} from './date';
import {LEARNING_STATE_SCHEMA_VERSION} from './types';
import type {LearningActivity, LearningStateDocument, LearningModule} from './types';

const MODULES = new Set<LearningModule>([
  'learn','vocabulary','spelling','pronunciation','ipa','listening','speaking','review','exam',
]);

export function isLearningActivity(value: unknown): value is LearningActivity {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== 'string' || !row.id.trim() || typeof row.occurredAt !== 'string' ||
      typeof row.localDate !== 'string' || typeof row.timeZone !== 'string' ||
      !MODULES.has(row.module as LearningModule)) return false;
  const timestamp = new Date(row.occurredAt);
  if (!Number.isFinite(timestamp.getTime())) return false;
  try {
    if (localDateKey(timestamp, row.timeZone) !== row.localDate) return false;
  } catch { return false; }
  if (row.entryId !== undefined && (typeof row.entryId !== 'string' || !row.entryId.trim())) return false;
  if (row.learningItemId !== undefined && (typeof row.learningItemId !== 'string' || !row.learningItemId.trim())) return false;
  if (row.learningItemId !== undefined && row.entryId === undefined) return false;
  if (row.exampleId !== undefined && (typeof row.exampleId !== 'string' || !row.exampleId.trim() || row.module !== 'listening' || row.learningItemId === undefined)) return false;
  if (row.responseExampleId !== undefined && (typeof row.responseExampleId !== 'string' || !row.responseExampleId.trim() || row.module !== 'listening' || row.exampleId === undefined)) return false;
  if (row.sessionId !== undefined && (typeof row.sessionId !== 'string' || !row.sessionId.trim() || row.module !== 'listening')) return false;
  if (row.phonemeId !== undefined && (typeof row.phonemeId !== 'string' || !/^ph-[a-z0-9-]+$/.test(row.phonemeId) || row.module !== 'ipa' || row.entryId !== undefined || row.learningItemId !== undefined)) return false;
  if (row.module === 'ipa' && row.phonemeId === undefined) return false;
  if (row.durationSeconds !== undefined &&
      (typeof row.durationSeconds !== 'number' || !Number.isFinite(row.durationSeconds) || row.durationSeconds < 0 || row.durationSeconds > 86_400)) return false;
  if (row.answer !== undefined && (!row.answer || typeof row.answer !== 'object' ||
      typeof (row.answer as Record<string, unknown>).correct !== 'boolean')) return false;
  if (row.spelling !== undefined) {
    const spelling = row.spelling as Record<string, unknown> | null;
    if (!spelling || typeof spelling !== 'object' || typeof spelling.sessionId !== 'string' || !spelling.sessionId.trim() ||
        ![0, 1, 2, 3].includes(spelling.hintLevel as number) || typeof spelling.answerViewed !== 'boolean' || row.module !== 'spelling' || row.answer === undefined) return false;
  }
  if (row.review !== undefined) {
    const review = row.review as Record<string, unknown> | null;
    if (!review || typeof review !== 'object' || review.practiceType !== 'spelling' ||
        typeof review.sessionId !== 'string' || !review.sessionId.trim() ||
        ![0, 1, 2, 3].includes(review.hintLevel as number) || typeof review.answerViewed !== 'boolean' ||
        row.module !== 'review' || row.answer === undefined || row.entryId === undefined || row.learningItemId === undefined) return false;
  }
  if (row.speaking !== undefined) {
    const speaking = row.speaking as Record<string, unknown> | null;
    if (!speaking || typeof speaking !== 'object' || typeof speaking.sessionId !== 'string' || !speaking.sessionId.trim() ||
        typeof speaking.exampleId !== 'string' || !speaking.exampleId.trim() ||
        !['shadowing', 'recall'].includes(speaking.mode as string) || typeof speaking.referenceViewed !== 'boolean' ||
        row.module !== 'speaking' || row.entryId === undefined || row.learningItemId === undefined || row.answer !== undefined) return false;
  }
  // A navigation or page-open event alone is not a learning record.
  if (!(typeof row.durationSeconds === 'number' && row.durationSeconds > 0) && row.answer === undefined) return false;
  return true;
}

export function isLearningStateDocument(value: unknown): value is LearningStateDocument {
  if (!value || typeof value !== 'object') return false;
  const document = value as Record<string, unknown>;
  if (document.schemaVersion !== LEARNING_STATE_SCHEMA_VERSION || !Array.isArray(document.activities)) return false;
  const seen = new Set<string>();
  for (const activity of document.activities) {
    if (!isLearningActivity(activity) || seen.has(activity.id)) return false;
    seen.add(activity.id);
  }
  return true;
}
