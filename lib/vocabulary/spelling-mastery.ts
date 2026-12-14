import type { LearningActivity } from '../learning-state/types';

export type SpellingMastery = 'not-assessed' | 'needs-reinforcement' | 'independently-correct' | 'preliminarily-stable';

/** Legacy attempts without explicit hint evidence are never treated as independent success. */
export function getSpellingMastery(activities: LearningActivity[], entryId: string, learningItemId: string): SpellingMastery {
  const attempts = activities.filter(row => row.module === 'spelling' && row.entryId === entryId && row.learningItemId === learningItemId && row.answer)
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.id.localeCompare(b.id));
  if (!attempts.length) return 'not-assessed';
  const independent = attempts.filter(row => row.answer?.correct && row.spelling && row.spelling.hintLevel === 0 && !row.spelling.answerViewed);
  if (!independent.length) return attempts.some(row => row.answer?.correct === false) ? 'needs-reinforcement' : 'not-assessed';
  const dates = new Set(independent.map(row => row.localDate));
  const lastIncorrectIndex = attempts.reduce((last, row, index) => row.answer?.correct === false ? index : last, -1);
  const lastIndependentIndex = attempts.reduce((last, row, index) => row.answer?.correct && row.spelling?.hintLevel === 0 && !row.spelling.answerViewed ? index : last, -1);
  return dates.size >= 2 && lastIndependentIndex > lastIncorrectIndex ? 'preliminarily-stable' : 'independently-correct';
}
