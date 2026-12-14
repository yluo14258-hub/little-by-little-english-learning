import assert from 'node:assert/strict';
import test from 'node:test';
import golden from '../data/learning-content/pilot/golden-catalog.json';
import { createListeningRepository, listeningRepository } from '../lib/listening/repository';
import { reviewedGoldenContentRepository } from '../lib/content/local';
import { createContentRepository } from '../lib/content/repository';
import type { LearningContentCatalog } from '../lib/content/types';
import { createLearningActivity, createLearningStateRepository } from '../lib/learning-state/repository';
import { summarizeLearningActivities } from '../lib/learning-state/stats';
import type { KeyValueStorage } from '../lib/learning-state/types';
import { DAILY_STEPS, dailyStepStatus, emptyDailyFlowProgress } from '../lib/daily-flow';
import type { DailyFlowProgress } from '../lib/daily-flow';
import { canRevealChallengeOptions, DEFAULT_LISTENING_SPEED, isListeningSpeed, listeningSessionSettingsKey, parseListeningSessionSettings, shouldShowListeningOptions } from '../lib/listening/session-settings';
import { DEFAULT_AUDIO_PREFERENCE, applyAudioPreference } from '../lib/audio/preference';

class MemoryStorage implements KeyValueStorage {
  value: string | null = null;
  getItem() { return this.value; }
  setItem(_key: string, value: string) { this.value = value; }
}

test('Listening questions resolve reviewed stable examples and preserve one unambiguous Chinese answer', async () => {
  const questions = await listeningRepository.listQuestions();
  assert.equal(questions.length, 10);
  const records = await reviewedGoldenContentRepository.listItems();
  const examples = new Map(records.flatMap(record => record.examples.map(example => [example.id, { record, example }] as const)));
  for (const question of questions) {
    const target = examples.get(question.exampleId);
    assert.ok(target);
    assert.equal(target.record.entry.status, 'reviewed');
    assert.equal(target.record.item.status, 'reviewed');
    assert.equal(target.example.status, 'reviewed');
    assert.equal(question.entryId, target.record.entry.id);
    assert.equal(question.learningItemId, target.record.item.id);
    assert.equal(question.english, target.example.english);
    assert.equal(question.chinese, target.example.chinese);
    assert.equal(question.choices.length, 3);
    assert.equal(new Set(question.choices.map(choice => choice.text)).size, 3);
    assert.equal(question.choices.filter(choice => choice.exampleId === question.correctChoiceId).length, 1);
    for (const choice of question.choices) assert.equal(choice.text, examples.get(choice.exampleId)?.example.chinese);
  }
});

test('Listening question configuration only selects Repository Example IDs and is stable across reads', async () => {
  const first = await listeningRepository.listQuestions();
  const second = await listeningRepository.listQuestions();
  assert.deepEqual(first, second);
  assert.ok(first.every(question => question.id === question.exampleId));
});

test('a draft target or distractor is excluded instead of being promoted into Listening', async () => {
  const catalog = structuredClone(golden) as LearningContentCatalog;
  const bank = catalog.items.find(item => item.id === 'itm_bank-institution');
  assert.ok(bank);
  bank.status = 'draft';
  const questions = await createListeningRepository(createContentRepository(catalog, { includeReviewed: true })).listQuestions();
  assert.equal(questions.some(question => question.exampleId === 'ex_bank-work'), false);
  assert.equal(questions.some(question => question.choices.some(choice => choice.exampleId === 'ex_bank-work')), false);
});

test('only a submitted Listening answer creates a module-separated, deduplicated activity', () => {
  const storage = new MemoryStorage();
  const repo = createLearningStateRepository(storage);
  const activity = createLearningActivity({
    module: 'listening', entryId: 'ent_bank', learningItemId: 'itm_bank-institution',
    exampleId: 'ex_bank-work', responseExampleId: 'ex_advice-need', sessionId: 'round-1',
    answer: { correct: false }, durationSeconds: 42,
  }, { id: 'listening:round-1:ex_bank-work', now: new Date('2026-10-24T08:00:00Z'), timeZone: 'Asia/Shanghai' });
  assert.deepEqual(repo.append(activity), { status: 'saved', duplicate: false });
  assert.deepEqual(repo.append(activity), { status: 'saved', duplicate: true });
  const summary = summarizeLearningActivities([activity], { now: new Date('2026-10-24T09:00:00Z'), timeZone: 'Asia/Shanghai' });
  assert.equal(summary.accuracyByModule.listening?.incorrect, 1);
  assert.equal(summary.accuracyByModule.listening?.correct, 0);
  assert.equal(summary.accuracyByModule.vocabulary?.total, 0);
  assert.equal(summary.accuracyByModule.spelling?.total, 0);
  assert.equal(summary.today.durationSeconds, 42);
});

test('Learning State accepts old Listening rows and rejects malformed new example associations', () => {
  const good = createLearningActivity({
    module: 'listening', entryId: 'ent_bank', learningItemId: 'itm_bank-institution',
    exampleId: 'ex_bank-work', responseExampleId: 'ex_bank-work', sessionId: 'round-1', answer: { correct: true },
  }, { id: 'new', now: new Date('2026-10-24T08:00:00Z'), timeZone: 'Asia/Shanghai' });
  assert.equal(createLearningStateRepository(new MemoryStorage()).append(good).status, 'saved');
  const old = createLearningActivity({
    module: 'listening', entryId: 'ent_bank', learningItemId: 'itm_bank-institution', answer: { correct: true },
  }, { id: 'legacy', now: new Date('2026-10-24T08:00:00Z'), timeZone: 'Asia/Shanghai' });
  assert.equal(createLearningStateRepository(new MemoryStorage()).append(old).status, 'saved');
  const malformed = { ...good, id: 'bad', responseExampleId: undefined, module: 'vocabulary' as const };
  assert.equal(createLearningStateRepository(new MemoryStorage()).append(malformed).status, 'invalid-data');
});

test('Daily Flow unlocks Listening then Speaking, then opens Review in order', () => {
  assert.equal(DAILY_STEPS.find(step => step.id === 'listening')?.available, true);
  const empty = emptyDailyFlowProgress('2026-10-24');
  assert.equal(dailyStepStatus(empty, 'listening'), 'locked');
  const ready: DailyFlowProgress = { ...empty, completedStepIds: ['pronunciation', 'vocabulary'] };
  assert.equal(dailyStepStatus(ready, 'listening'), 'not-started');
  const listeningComplete: DailyFlowProgress = { ...ready, completedStepIds: [...ready.completedStepIds, 'listening'] };
  assert.equal(dailyStepStatus(listeningComplete, 'speaking'), 'not-started');
  assert.equal(dailyStepStatus({ ...listeningComplete, completedStepIds: [...listeningComplete.completedStepIds, 'speaking'] }, 'review'), 'not-started');
});

test('Listening difficulty defaults are practice conditions, with independent speed choices', () => {
  assert.deepEqual(DEFAULT_LISTENING_SPEED, { basic: 0.85, standard: 1, challenge: 1.15 });
  assert.equal(isListeningSpeed(0.85), true);
  assert.equal(isListeningSpeed(1), true);
  assert.equal(isListeningSpeed(1.15), true);
  assert.equal(isListeningSpeed(1.1), false);
  assert.deepEqual(applyAudioPreference({ text: 'I work in a bank.', type: 'sentence', speed: 0.85 }, DEFAULT_AUDIO_PREFERENCE), {
    text: 'I work in a bank.', type: 'sentence', speed: 0.85, voiceId: DEFAULT_AUDIO_PREFERENCE.voiceId,
  });
});

test('Challenge keeps choices hidden until successful playback and an explicit reveal action', () => {
  assert.equal(shouldShowListeningOptions('basic', false, false), true);
  assert.equal(shouldShowListeningOptions('standard', false, false), true);
  assert.equal(shouldShowListeningOptions('challenge', false, false), false);
  assert.equal(canRevealChallengeOptions('challenge', false), false);
  assert.equal(canRevealChallengeOptions('challenge', true), true);
  assert.equal(shouldShowListeningOptions('challenge', true, false), true);
  assert.equal(shouldShowListeningOptions('challenge', false, true), true);
  assert.equal(canRevealChallengeOptions('standard', true), false);
});

test('Listening mode, speed and challenge reveal restore only from valid session settings', () => {
  const key = listeningSessionSettingsKey('daily-session-7');
  assert.equal(key, 'little-by-little:listening-session:v1:daily-session-7');
  assert.deepEqual(parseListeningSessionSettings(JSON.stringify({
    mode: 'challenge', speed: 1, playedExampleIds: ['ex_bank-work', 'ex_bank-work'], revealedExampleIds: ['ex_bank-work'],
  })), {
    mode: 'challenge', speed: 1, playedExampleIds: ['ex_bank-work'], revealedExampleIds: ['ex_bank-work'],
  });
  assert.equal(parseListeningSessionSettings(JSON.stringify({ mode: 'challenge', speed: 9, playedExampleIds: [], revealedExampleIds: [] })), undefined);
  assert.equal(parseListeningSessionSettings('{broken'), undefined);
});
