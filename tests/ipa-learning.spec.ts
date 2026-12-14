import assert from 'node:assert/strict';
import test from 'node:test';
import { ipaLearningRepository } from '../lib/pronunciation/ipa-learning-repository';
import { createLearningActivity, createLearningStateRepository } from '../lib/learning-state/repository';
import { summarizeLearningActivities } from '../lib/learning-state/stats';
import type { KeyValueStorage, LearningActivity } from '../lib/learning-state/types';

class MemoryStorage implements KeyValueStorage {
  value: string | null = null;
  getItem() { return this.value; }
  setItem(_key: string, value: string) { this.value = value; }
}

test('IPA preview contains only source-traceable, reviewed Golden word examples', async () => {
  const units = await ipaLearningRepository.listPreviewUnits();
  assert.equal(units.length, 6);
  assert.equal(new Set(units.map(unit => unit.phonemeId)).size, units.length);
  assert.deepEqual(units.map(unit => unit.category), ['monophthong', 'monophthong', 'diphthong', 'consonant', 'consonant', 'consonant']);
  assert.deepEqual(units.map(unit => unit.example.word), ['bank', 'water', 'light', 'bank', 'watch', 'advice']);
  assert.ok(units.every(unit => unit.status === 'draft' && unit.phonemeAudio.status === 'unavailable'));
  assert.ok(units.every(unit => unit.example.displayIpa.includes(unit.symbol.slice(1, -1))));
  assert.ok(units.every(unit => unit.example.britfoneLicense === 'MIT' && unit.example.britfoneUrl.includes('Britfone')));
  assert.ok(units.every(unit => unit.curriculumReference.role === 'classification-reference'));
  assert.ok(!units.some(unit => unit.example.word === 'read'));
});

test('IPA activity IDs are separate from Entry and LearningItem identifiers and preserve legacy activity data', () => {
  const repository = createLearningStateRepository(new MemoryStorage());
  const legacy: LearningActivity = createLearningActivity({
    module: 'vocabulary', entryId: 'ent_apple', learningItemId: 'itm_apple-fruit', durationSeconds: 20,
    occurredAt: '2026-10-24T01:00:00.000Z', timeZone: 'Asia/Shanghai',
  }, { id: 'legacy-vocabulary' });
  const ipa = createLearningActivity({
    module: 'ipa', phonemeId: 'ph-vowel-ash', durationSeconds: 31,
    occurredAt: '2026-10-24T01:02:00.000Z', timeZone: 'Asia/Shanghai',
  }, { id: 'ipa-lesson' });
  const answer = createLearningActivity({
    module: 'ipa', phonemeId: 'ph-vowel-ash', answer: { correct: false },
    occurredAt: '2026-10-24T01:03:00.000Z', timeZone: 'Asia/Shanghai',
  }, { id: 'ipa-answer' });
  assert.equal(repository.append(legacy).status, 'saved');
  assert.equal(repository.append(ipa).status, 'saved');
  assert.equal(repository.append(answer).status, 'saved');
  const read = repository.load();
  assert.equal(read.status, 'available');
  if (read.status !== 'available') return;
  assert.equal(read.document.activities.length, 3);
  assert.equal(read.document.activities[0].entryId, 'ent_apple');
  assert.equal(read.document.activities[1].phonemeId, 'ph-vowel-ash');
  assert.equal(read.document.activities[1].entryId, undefined);
  assert.equal(read.document.activities[1].learningItemId, undefined);
});

test('IPA attempts appear in their own Dashboard module and do not count as vocabulary items', () => {
  const ipa = createLearningActivity({ module: 'ipa', phonemeId: 'ph-consonant-eng', answer: { correct: true } }, { id: 'ipa-quiz' });
  const vocabulary = createLearningActivity({ module: 'vocabulary', entryId: 'ent_bank', learningItemId: 'itm_bank-institution', durationSeconds: 20 }, { id: 'vocab-bank' });
  const summary = summarizeLearningActivities([ipa, vocabulary], { now: new Date(ipa.occurredAt), timeZone: ipa.timeZone });
  assert.equal(summary.today.activityCount, 2);
  assert.equal(summary.today.moduleActivityCounts.ipa, 1);
  assert.equal(summary.today.learningItemCount, 1);
  assert.equal(summary.today.entryCount, 1);
  assert.deepEqual(summary.accuracyByModule.ipa, { status: 'available', correct: 1, incorrect: 0, total: 1, percentage: 100 });
  assert.deepEqual(summary.accuracyByModule.pronunciation, { status: 'no-attempts', correct: 0, incorrect: 0, total: 0, percentage: null });
});

test('IPA module requires a phoneme ID and rejects content-item conflation', () => {
  const now = { occurredAt: '2026-10-24T01:02:00.000Z', timeZone: 'Asia/Shanghai' };
  assert.throws(() => createLearningActivity({ module: 'ipa', durationSeconds: 12, ...now }));
  assert.throws(() => createLearningActivity({ module: 'vocabulary', phonemeId: 'ph-vowel-ash', durationSeconds: 12, ...now }));
  assert.throws(() => createLearningActivity({ module: 'ipa', phonemeId: 'ph-vowel-ash', entryId: 'ent_apple', durationSeconds: 12, ...now }));
});
