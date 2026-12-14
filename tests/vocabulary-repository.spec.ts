import assert from 'node:assert/strict';
import test from 'node:test';
import { createLearningActivity, createLearningStateRepository } from '../lib/learning-state/repository';
import type { KeyValueStorage } from '../lib/learning-state/types';
import { createVocabularyDataRepository } from '../lib/vocabulary/repository';
import { VERTICAL_SLICE_ITEM_IDS } from '../lib/content/vertical-slice';

class MemoryStorage implements KeyValueStorage {
  value: string | null = null;
  getItem() { return this.value; }
  setItem(_key: string, value: string) { this.value = value; }
}

const storage = () => new MemoryStorage();
const activity = (id: string, module: 'vocabulary' | 'spelling' | 'pronunciation', extra: {
  entryId?: string; learningItemId?: string; answer?: { correct: boolean }; durationSeconds?: number;
} = {}) => createLearningActivity({
  module, entryId: extra.entryId ?? 'ent_light', learningItemId: extra.learningItemId ?? 'itm_light-not-heavy',
  ...(extra.answer ? { answer: extra.answer } : {}),
  ...(extra.durationSeconds ? { durationSeconds: extra.durationSeconds } : {}),
  occurredAt: `2026-10-22T0${id === 'one' ? '1' : id === 'two' ? '2' : '3'}:00:00Z`,
  timeZone: 'Asia/Shanghai',
}, { id });

test('Vocabulary reads only reviewed word records and preserves sense-specific examples', async () => {
  const repository = createVocabularyDataRepository(undefined, createLearningStateRepository(storage()));
  const records = await repository.listAvailable();
  assert.equal(records.length, 10);
  assert.deepEqual(records.map(record => record.item.id), [...VERTICAL_SLICE_ITEM_IDS]);
  assert.ok(records.every(record => record.entry.kind === 'word' && record.entry.status === 'reviewed' && record.item.status === 'reviewed'));
  assert.ok(records.every(record => record.examples.every(example => example.status === 'reviewed')));
  const light = records.filter(record => record.entry.id === 'ent_light');
  assert.deepEqual(light.map(record => record.item.id).sort(), ['itm_light-illumination', 'itm_light-not-heavy']);
  assert.notDeepEqual(light[0].examples, light[1].examples);
  assert.equal(await repository.getAvailable('ent_bank', 'itm_bank-deposit'), undefined);
  assert.equal(await repository.getAvailable('ent_light', 'itm_light-illumination')?.then(row => row?.item.id), 'itm_light-illumination');
});

test('no learning data is an explicit empty fact state and repeated reads do not append', () => {
  const state = createLearningStateRepository(storage());
  const repository = createVocabularyDataRepository(undefined, state);
  const empty = repository.getLearningStatus('ent_light', 'itm_light-not-heavy');
  assert.equal(empty.status, 'available');
  if (empty.status !== 'available') return;
  assert.equal(empty.value.hasActivity, false);
  assert.equal(empty.value.activityCount, 0);
  assert.equal(empty.value.modules.spelling.answerCount, 0);
  assert.equal(empty.value.modules.spelling.mastery, 'not-assessed');
  repository.getLearningStatus('ent_light', 'itm_light-not-heavy');
  const loaded = state.load();
  assert.equal(loaded.status === 'available' && loaded.document.activities.length, 0);
});

test('real activities are keyed by Entry and LearningItem; spelling answers remain factual', () => {
  const state = createLearningStateRepository(storage());
  const repository = createVocabularyDataRepository(undefined, state);
  for (const row of [
    activity('one', 'vocabulary', { durationSeconds: 45 }),
    activity('two', 'spelling', { answer: { correct: true } }),
    activity('three', 'spelling', { answer: { correct: false } }),
    activity('other-sense', 'spelling', { learningItemId: 'itm_light-illumination', answer: { correct: true } }),
    activity('pronunciation', 'pronunciation', { durationSeconds: 30 }),
  ]) assert.equal(state.append(row).status, 'saved');

  const sense = repository.getLearningStatus('ent_light', 'itm_light-not-heavy');
  assert.equal(sense.status, 'available');
  if (sense.status !== 'available') return;
  assert.equal(sense.value.activityCount, 4);
  assert.equal(sense.value.modules.vocabulary.activityCount, 1);
  assert.equal(sense.value.modules.spelling.answerCount, 2);
  assert.equal(sense.value.modules.spelling.correct, 1);
  assert.equal(sense.value.modules.spelling.incorrect, 1);
  assert.equal(sense.value.modules.pronunciation.activityCount, 1);
  assert.equal(sense.value.modules.pronunciation.mastery, 'not-assessed');

  const entry = repository.getEntryLearningStatus('ent_light');
  assert.equal(entry.status, 'available');
  if (entry.status === 'available') assert.equal(entry.value.activityCount, 5);

  const otherSense = repository.getLearningStatus('ent_light', 'itm_light-illumination');
  assert.equal(otherSense.status, 'available');
  if (otherSense.status === 'available') assert.equal(otherSense.value.activityCount, 1);
});

test('unavailable or invalid state is not presented as an empty learning history', () => {
  const repository = createVocabularyDataRepository(undefined, createLearningStateRepository(undefined));
  assert.deepEqual(repository.getLearningStatus('ent_light', 'itm_light-not-heavy'), { status: 'unavailable', reason: 'storage-unavailable' });
});
