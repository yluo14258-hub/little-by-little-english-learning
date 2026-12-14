import type { LearningContentRecord } from '../content/repository';
import { localDateKey, shiftDateKey } from '../learning-state/date';
import type { LearningActivity } from '../learning-state/types';

export type ReviewPracticeType = 'spelling';
export type ReviewNeed = 'needs-reinforcement' | 'scheduled';

export interface ReviewTarget {
  key: string;
  practiceType: ReviewPracticeType;
  record: LearningContentRecord;
  dueDate: string;
  need: ReviewNeed;
  intervalDays: 1 | 3 | 7;
  priority: 0 | 1 | 2;
  lastAttemptAt: string;
}

export interface ReviewQueueSnapshot {
  localDate: string;
  due: ReviewTarget[];
  processedToday: ReviewTarget[];
  needsReinforcement: ReviewTarget[];
  notDue: ReviewTarget[];
}

interface AttemptEvidence {
  module: 'spelling' | 'review';
  occurredAt: string;
  localDate: string;
  correct: boolean;
  independent: boolean;
}

export function reviewTargetKey(learningItemId: string, practiceType: ReviewPracticeType = 'spelling'): string {
  return `${learningItemId}::${practiceType}`;
}

function evidenceFor(activity: LearningActivity): AttemptEvidence | undefined {
  if (activity.answer === undefined) return undefined;
  if (activity.module === 'spelling') {
    const spelling = activity.spelling;
    return {
      module: 'spelling', occurredAt: activity.occurredAt, localDate: activity.localDate,
      correct: activity.answer.correct,
      // Older records without explicit hint metadata remain unknown and are handled conservatively.
      independent: !!spelling && spelling.hintLevel === 0 && !spelling.answerViewed,
    };
  }
  if (activity.module === 'review' && activity.review?.practiceType === 'spelling') {
    return {
      module: 'review', occurredAt: activity.occurredAt, localDate: activity.localDate,
      correct: activity.answer.correct,
      independent: activity.review.hintLevel === 0 && !activity.review.answerViewed,
    };
  }
  return undefined;
}

function targetFor(
  record: LearningContentRecord,
  events: AttemptEvidence[],
  today: string,
): ReviewTarget | undefined {
  if (record.entry.kind !== 'word' || record.entry.status !== 'reviewed' || record.item.status !== 'reviewed') return undefined;
  const latest = events.at(-1);
  if (!latest) return undefined;
  const independentSuccess = latest.correct && latest.independent;
  let intervalDays: 1 | 3 | 7 = 1;
  if (independentSuccess && latest.module === 'review') {
    let consecutiveReviewSuccesses = 0;
    for (let index = events.length - 1; index >= 0; index--) {
      const event = events[index];
      if (!event.correct || !event.independent) break;
      if (event.module !== 'review') break;
      consecutiveReviewSuccesses++;
    }
    intervalDays = consecutiveReviewSuccesses >= 2 ? 7 : consecutiveReviewSuccesses === 1 ? 3 : 1;
  }
  const dueDate = shiftDateKey(latest.localDate, intervalDays);
  const lastEventIsFuture = latest.localDate > today;
  const need: ReviewNeed = independentSuccess ? 'scheduled' : 'needs-reinforcement';
  const priority: ReviewTarget['priority'] = !latest.correct ? 0 : !independentSuccess ? 1 : 2;
  return {
    key: reviewTargetKey(record.item.id), practiceType: 'spelling', record,
    dueDate: lastEventIsFuture ? shiftDateKey(today, 7) : dueDate,
    need, intervalDays, priority, lastAttemptAt: latest.occurredAt,
  };
}

/** Derive a small, deterministic queue from reviewed Golden content and real answer history. */
export function createReviewQueue(
  records: LearningContentRecord[],
  activities: LearningActivity[],
  options: { now: Date; timeZone: string },
): ReviewQueueSnapshot {
  const today = localDateKey(options.now, options.timeZone);
  const byItem = new Map<string, LearningActivity[]>();
  const processedTodayIds = new Set<string>();
  const nowMs = options.now.getTime();
  for (const activity of activities) {
    if (!activity.learningItemId || !activity.entryId) continue;
    if (new Date(activity.occurredAt).getTime() > nowMs) continue;
    if (activity.localDate === today && activity.module === 'review' && activity.review?.practiceType === 'spelling') {
      processedTodayIds.add(reviewTargetKey(activity.learningItemId));
    }
    const evidence = evidenceFor(activity);
    if (!evidence) continue;
    const group = byItem.get(activity.learningItemId) ?? [];
    group.push(activity);
    byItem.set(activity.learningItemId, group);
  }

  const targets = records.flatMap(record => {
    const rows = (byItem.get(record.item.id) ?? [])
      .filter(activity => activity.entryId === record.entry.id && activity.localDate <= today)
      .map(evidenceFor)
      .filter((event): event is AttemptEvidence => !!event)
      .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
    const target = targetFor(record, rows, today);
    return target ? [target] : [];
  });
  const processedToday = targets.filter(target => processedTodayIds.has(target.key));
  const due = targets.filter(target => target.dueDate <= today && !processedTodayIds.has(target.key))
    .sort((a, b) => a.priority - b.priority || a.dueDate.localeCompare(b.dueDate) || a.key.localeCompare(b.key));
  const notDue = targets.filter(target => target.dueDate > today && !processedTodayIds.has(target.key))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.key.localeCompare(b.key));
  const needsReinforcement = targets.filter(target => target.need === 'needs-reinforcement')
    .sort((a, b) => a.priority - b.priority || a.dueDate.localeCompare(b.dueDate) || a.key.localeCompare(b.key));
  return { localDate: today, due, processedToday, needsReinforcement, notDue };
}
