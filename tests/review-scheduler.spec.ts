import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { reviewedGoldenContentRepository } from '../lib/content/local';
import { createLearningActivity, createLearningStateRepository } from '../lib/learning-state/repository';
import type { LearningActivity, KeyValueStorage } from '../lib/learning-state/types';
import { createReviewQueue } from '../lib/review/scheduler';
import type { LearningContentRecord } from '../lib/content/repository';

let apple: LearningContentRecord;
before(async () => {
  const loadedApple = await reviewedGoldenContentRepository.getItem('itm_apple-fruit');
  if (!loadedApple) throw new Error('Reviewed Golden apple item is required for Review tests');
  apple = loadedApple;
});
const now = (day: string, timeZone = 'Asia/Shanghai') => new Date(`${day}T04:00:00.000Z`);
function spelling(day: string, correct: boolean, evidence: { hintLevel?: 0 | 1 | 2 | 3; answerViewed?: boolean } | null = { hintLevel: 0 }, id = `${day}-${correct}`): LearningActivity {
  return createLearningActivity({
    module: 'spelling', entryId: apple.entry.id, learningItemId: apple.item.id, answer: { correct },
    ...(evidence ? { spelling: { sessionId: id, hintLevel: evidence.hintLevel ?? 0, answerViewed: evidence.answerViewed ?? false } } : {}),
    occurredAt: `${day}T04:00:00.000Z`, timeZone: 'Asia/Shanghai',
  }, { id });
}
function review(day: string, correct: boolean, hintLevel: 0 | 1 | 2 | 3 = 0, answerViewed = false, id = `review-${day}-${correct}`): LearningActivity {
  return createLearningActivity({
    module: 'review', entryId: apple.entry.id, learningItemId: apple.item.id, answer: { correct },
    review: { practiceType: 'spelling', sessionId: id, hintLevel, answerViewed },
    occurredAt: `${day}T04:00:00.000Z`, timeZone: 'Asia/Shanghai',
  }, { id });
}
const queue = (activities: LearningActivity[], day: string, timeZone = 'Asia/Shanghai') =>
  createReviewQueue([apple], activities, { now: now(day), timeZone });

test('Review queues only reviewed items with real, correctly associated spelling evidence', () => {
  assert.equal(queue([], '2026-10-25').due.length, 0);
  assert.equal(queue([spelling('2026-10-24', false)], '2026-10-25').due[0]?.key, `${apple.item.id}::spelling`);
  assert.equal(createReviewQueue([{ ...apple, entry: { ...apple.entry, status: 'draft' } }], [spelling('2026-10-24', false)], { now: now('2026-10-25'), timeZone: 'Asia/Shanghai' }).due.length, 0);
  const wrongSense = createLearningActivity({ module: 'spelling', entryId: apple.entry.id, learningItemId: 'itm_other-sense', answer: { correct: false }, spelling: { sessionId: 'other', hintLevel: 0, answerViewed: false }, occurredAt: '2026-10-24T04:00:00.000Z', timeZone: 'Asia/Shanghai' }, { id: 'wrong-sense' });
  assert.equal(queue([wrongSense], '2026-10-25').due.length, 0);
});

test('errors and assisted answers need reinforcement; a review attempt is processed once per local day', () => {
  const wrong = queue([spelling('2026-10-24', false)], '2026-10-25');
  assert.equal(wrong.due[0]?.need, 'needs-reinforcement');
  const assisted = queue([spelling('2026-10-24', true, { hintLevel: 1 })], '2026-10-25');
  assert.equal(assisted.due[0]?.need, 'needs-reinforcement');
  const answerViewed = queue([spelling('2026-10-24', true, { hintLevel: 3, answerViewed: true })], '2026-10-25');
  assert.equal(answerViewed.due[0]?.need, 'needs-reinforcement');
  const answeredToday = queue([spelling('2026-10-24', false), review('2026-10-25', false)], '2026-10-25');
  assert.equal(answeredToday.due.length, 0);
  assert.equal(answeredToday.processedToday.length, 1);
  assert.equal(answeredToday.needsReinforcement.length, 1);
});

test('fixed intervals progress from 1 to 3 to 7 local calendar days only on independent review success', () => {
  const seed = spelling('2026-10-20', true);
  assert.equal(queue([seed], '2026-10-21').due[0]?.dueDate, '2026-10-21');
  const firstSuccess = queue([seed, review('2026-10-21', true)], '2026-10-23');
  assert.equal(firstSuccess.notDue[0]?.dueDate, '2026-10-24');
  assert.equal(queue([seed, review('2026-10-21', true)], '2026-10-24').due[0]?.intervalDays, 3);
  const secondSuccess = queue([seed, review('2026-10-21', true), review('2026-10-24', true)], '2026-10-31');
  assert.equal(secondSuccess.due[0]?.intervalDays, 7);
  assert.equal(queue([seed, review('2026-10-21', true), review('2026-10-24', true), review('2026-10-31', false)], '2026-11-01').due[0]?.dueDate, '2026-11-01');
  assert.equal(queue([seed, review('2026-10-21', true), review('2026-10-24', true), review('2026-10-31', true, 1)], '2026-11-01').due[0]?.intervalDays, 1);
});

test('legacy evidence is conservative and future-dated records cannot expand an interval', () => {
  assert.equal(queue([spelling('2026-10-24', true, null, 'legacy')], '2026-10-25').due[0]?.need, 'needs-reinforcement');
  const future = spelling('2026-11-30', true);
  assert.equal(queue([future], '2026-10-25').due.length, 0);
  assert.equal(queue([future], '2026-10-25').notDue.length, 0);
  const laterToday = createLearningActivity({
    module: 'review', entryId: apple.entry.id, learningItemId: apple.item.id, answer: { correct: true },
    review: { practiceType: 'spelling', sessionId: 'clock-ahead', hintLevel: 0, answerViewed: false },
    occurredAt: '2026-10-25T15:00:00.000Z', timeZone: 'Asia/Shanghai',
  }, { id: 'same-day-future' });
  assert.equal(queue([spelling('2026-10-24', false), laterToday], '2026-10-25').due[0]?.need, 'needs-reinforcement');
});

test('due dates use local calendar keys across a daylight-saving transition', () => {
  const beforeMidnight = createLearningActivity({
    module: 'spelling', entryId: apple.entry.id, learningItemId: apple.item.id, answer: { correct: false },
    spelling: { sessionId: 'dst', hintLevel: 0, answerViewed: false },
    occurredAt: '2026-11-01T03:59:00.000Z', timeZone: 'America/New_York',
  }, { id: 'dst-eve' });
  const result = createReviewQueue([apple], [beforeMidnight], { now: new Date('2026-11-01T16:00:00.000Z'), timeZone: 'America/New_York' });
  assert.equal(beforeMidnight.localDate, '2026-10-31');
  assert.equal(result.localDate, '2026-11-01');
  assert.equal(result.due[0]?.dueDate, '2026-11-01');
});

test('same-day repeated queue reads remain deterministic', () => {
  const activities = [spelling('2026-10-24', false), spelling('2026-10-23', false, { hintLevel: 0 }, 'older')];
  assert.deepEqual(queue(activities, '2026-10-25').due.map(row => row.key), queue(activities, '2026-10-25').due.map(row => row.key));
});

test('Review writes use the existing idempotent Learning State Repository and become the next due signal', () => {
  const storage: KeyValueStorage & { value: string | null } = {
    value: null,
    getItem() { return this.value; },
    setItem(_key, value) { this.value = value; },
  };
  const repository = createLearningStateRepository(storage);
  const attempt = review('2026-10-24', false, 0, false, 'stable-review-attempt');
  assert.deepEqual(repository.append(attempt), { status: 'saved', duplicate: false });
  assert.deepEqual(repository.append(attempt), { status: 'saved', duplicate: true });
  const restored = repository.load();
  assert.equal(restored.status, 'available');
  if (restored.status !== 'available') return;
  assert.equal(restored.document.activities.length, 1);
  assert.equal(queue(restored.document.activities, '2026-10-25').due[0]?.need, 'needs-reinforcement');
});
