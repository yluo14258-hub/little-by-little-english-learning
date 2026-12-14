import assert from 'node:assert/strict';
import test from 'node:test';
import golden from '../data/learning-content/pilot/golden-catalog.json';
import { createContentRepository } from '../lib/content/repository';
import type { LearningContentCatalog } from '../lib/content/types';
import { createLearningActivity, createLearningStateRepository } from '../lib/learning-state/repository';
import type { KeyValueStorage } from '../lib/learning-state/types';
import { DAILY_STEPS, dailyStepStatus, emptyDailyFlowProgress, readDailyFlowProgress } from '../lib/daily-flow';
import type { DailyFlowProgress } from '../lib/daily-flow';
import { createSpeakingRepository, speakingRepository } from '../lib/speaking/repository';
import { parseSpeakingSessionState, speakingActivityId, speakingSessionKey } from '../lib/speaking/session';

class MemoryStorage implements KeyValueStorage {
  value: string | null = null;
  getItem(_key: string) { return this.value; }
  setItem(_key: string, value: string) { this.value = value; }
}

test('Speaking exposes only reviewed Golden examples with stable content associations', async () => {
  const items = await speakingRepository.listItems();
  assert.equal(items.length, 22);
  assert.equal(new Set(items.map(item => item.id)).size, items.length);
  assert.ok(items.every(item => item.entryId.startsWith('ent_') && item.learningItemId.startsWith('itm_') && item.english && item.chinese));
  const catalog = structuredClone(golden) as LearningContentCatalog;
  const entry = catalog.entries.find(row => row.id === 'ent_apple');
  const item = catalog.items.find(row => row.id === 'itm_apple-fruit');
  const example = catalog.examples.find(row => row.id === 'ex_apple-eat');
  assert.ok(entry && item && example);
  item.status = 'draft';
  const filtered = await createSpeakingRepository(createContentRepository(catalog, { includeReviewed: true })).listItems();
  assert.equal(filtered.some(row => row.id === 'ex_apple-eat'), false);
});

test('Speaking session metadata restores position but never stores a recording payload', () => {
  const sessionId = 'speaking-session-1';
  const storage = new MemoryStorage();
  const state = { sessionId, mode: 'recall', index: 3, referenceViewed: true, recordingReady: true } as const;
  storage.setItem(speakingSessionKey(sessionId), JSON.stringify(state));
  assert.deepEqual(parseSpeakingSessionState(storage.getItem('key'), sessionId, 10), state);
  assert.equal(parseSpeakingSessionState(storage.getItem('key'), 'other-session', 10), undefined);
  assert.equal(parseSpeakingSessionState(JSON.stringify({ ...state, index: 10 }), sessionId, 10), undefined);
  assert.equal(storage.value?.includes('data:'), false);
  assert.equal(storage.value?.includes('blob:'), false);
});

test('Speaking completion activities are deduplicated and remain separate from answer accuracy', () => {
  const item = { id: 'ex_apple-eat' };
  const sessionId = 'speaking-session-1';
  const activity = createLearningActivity({
    module: 'speaking', entryId: 'ent_apple', learningItemId: 'itm_apple-fruit', durationSeconds: 45,
    speaking: { sessionId, exampleId: item.id, mode: 'recall', referenceViewed: true },
  }, { id: speakingActivityId(sessionId, item), now: new Date('2026-10-24T08:00:00Z'), timeZone: 'Asia/Shanghai' });
  const repository = createLearningStateRepository(new MemoryStorage());
  assert.deepEqual(repository.append(activity), { status: 'saved', duplicate: false });
  assert.deepEqual(repository.append(activity), { status: 'saved', duplicate: true });
  const loaded = repository.load();
  assert.equal(loaded.status, 'available');
  if (loaded.status === 'available') assert.equal(loaded.document.activities[0].answer, undefined);
});

test('Speaking is sequentially locked until the previous daily steps are complete; Review stays unavailable', () => {
  const empty = emptyDailyFlowProgress('2026-10-24');
  assert.equal(dailyStepStatus(empty, 'speaking'), 'locked');
  const ready: DailyFlowProgress = { ...empty, completedStepIds: ['pronunciation', 'vocabulary', 'listening'] };
  assert.equal(DAILY_STEPS.find(step => step.id === 'speaking')?.available, true);
  assert.equal(dailyStepStatus(ready, 'speaking'), 'not-started');
  assert.equal(dailyStepStatus({ ...ready, completedStepIds: [...ready.completedStepIds, 'speaking'] }, 'review'), 'not-started');
});

test('daily progress safely reads Speaking session mode and legacy progress still reads', () => {
  const storage = new MemoryStorage();
  storage.setItem('little-by-little.daily-flow.v1', JSON.stringify({
    schemaVersion: 1, localDate: '2026-10-24', activeStepId: 'speaking', completedStepIds: ['pronunciation', 'vocabulary', 'listening'],
    resume: { stepId: 'speaking', mode: 'speaking-recall', index: 4, sessionId: 'session-4' },
  }));
  const restored = readDailyFlowProgress(storage, '2026-10-24');
  assert.equal(restored.status, 'available');
  if (restored.status === 'available') assert.equal(restored.progress.resume?.mode, 'speaking-recall');
  storage.setItem('little-by-little.daily-flow.v1', JSON.stringify({ schemaVersion: 1, localDate: '2026-10-24', completedStepIds: [] }));
  assert.equal(readDailyFlowProgress(storage, '2026-10-24').status, 'available');
});
