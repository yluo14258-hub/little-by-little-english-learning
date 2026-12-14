import assert from 'node:assert/strict';
import test from 'node:test';
import golden from '../data/learning-content/pilot/golden-catalog.json';
import { createContentRepository } from '../lib/content/repository';
import { reviewedGoldenContentRepository } from '../lib/content/local';
import { createLearningActivity, createLearningStateRepository } from '../lib/learning-state/repository';
import type { LearningContentCatalog } from '../lib/content/types';
import type { KeyValueStorage, LearningActivity } from '../lib/learning-state/types';
import { createVocabularyDataRepository } from '../lib/vocabulary/repository';
import { createPronunciationDataRepository } from '../lib/pronunciation/repository';

class MemoryStorage implements KeyValueStorage {
  value: string | null = null;
  getItem() { return this.value; }
  setItem(_key: string, value: string) { this.value = value; }
}

test('Pronunciation repository exposes only the reviewed vocabulary slice and groups senses by Entry', async () => {
  const repository = createPronunciationDataRepository();
  const entries = await repository.listAvailable();
  assert.equal(entries.length, 8);
  assert.equal(entries.reduce((count, entry) => count + entry.learningItems.length, 0), 10);
  assert.ok(entries.every(row => row.entry.kind === 'word' && row.entry.status === 'reviewed' && row.ipa.locale === 'en-GB'));
  assert.ok(entries.every(row => row.learningItems.every(item => item.item.status === 'reviewed')));
  assert.equal(await repository.getEntry('ent_ability'), undefined);
  assert.equal(await repository.getLearningItem('itm_unavailable-sense'), undefined);

  const light = await repository.getEntry('ent_light');
  assert.deepEqual(light?.learningItems.map(row => row.item.id).sort(), ['itm_light-illumination', 'itm_light-not-heavy']);
  assert.ok(light?.learningItems.every(row => row.variantAssociation === 'entry-shared'));
  assert.equal(light?.ipa.displayIpa, '/laɪt/');
  assert.ok(light?.learningItems.every(row => row.cefrEvidence.status === 'source-backed'));
});

test('Britfone source record and selected raw variant trace the reviewed display IPA', async () => {
  const repository = createPronunciationDataRepository();
  const read = await repository.getEntry('ent_read');
  assert.equal(read?.ipa.status, 'confirmed');
  assert.equal(read?.ipa.displayIpa, '/riːd/');
  assert.equal(read?.ipa.displaySourceVariant, 1);
  assert.ok(read?.learningItems.every(row => row.cefrEvidence.status === 'source-backed'));
  assert.deepEqual(read?.ipa.sources.map(row => [row.version, row.recordId, row.rawIpa]), [
    ['3.0.1', '11690', 'ɹ ˈiː d'],
    ['3.0.1', '11691', 'ɹ ˈɛ d'],
  ]);
  assert.deepEqual(read?.ipa.rawVariants.map(row => [row.variant, row.usage, row.context]), [
    [1, 'primary', 'base and present tense'],
    [2, 'inflected', 'past tense and past participle'],
  ]);
  assert.ok(read?.learningItems.every(row => row.variantAssociation === 'unresolved'));
});

test('raw candidates and absent IPA stay explicit without synthesis', async () => {
  const catalog = structuredClone(golden) as LearningContentCatalog;
  const apple = catalog.entries.find(row => row.id === 'ent_apple')!;
  delete apple.pronunciation?.displayIpa;
  const content = createContentRepository(catalog, { includeReviewed: true });
  const learningState = createLearningStateRepository(new MemoryStorage());
  const vocabulary = createVocabularyDataRepository(content, learningState);
  const repository = createPronunciationDataRepository(content, vocabulary);
  const candidate = await repository.getEntry('ent_apple');
  assert.equal(candidate?.ipa.status, 'candidate');
  assert.equal(candidate?.ipa.displayIpa, undefined);
  assert.equal(candidate?.ipa.rawVariants.length, 1);
  assert.match(candidate?.ipa.limitation ?? '', /没有已确认/);

  delete apple.pronunciation;
  const noIpaContent = createContentRepository(catalog, { includeReviewed: true });
  const noIpaRepo = createPronunciationDataRepository(noIpaContent, createVocabularyDataRepository(noIpaContent, learningState));
  const missing = await noIpaRepo.getEntry('ent_apple');
  assert.equal(missing?.ipa.status, 'unavailable');
  assert.equal(missing?.ipa.displayIpa, undefined);
  assert.deepEqual(missing?.ipa.rawVariants, []);
  assert.match(missing?.ipa.limitation ?? '', /Audio Service/);
});

test('provenance lookups do not expose reviewed or draft records outside repository visibility', async () => {
  const catalog = structuredClone(golden) as LearningContentCatalog;
  const publishedOnly = createContentRepository(catalog);
  assert.deepEqual(await publishedOnly.getPronunciationEvidence('ent_apple'), []);
  assert.deepEqual(await publishedOnly.getCefrEvidence('itm_apple-fruit'), []);

  const reviewed = createContentRepository(catalog, { includeReviewed: true });
  assert.ok((await reviewed.getPronunciationEvidence('ent_apple')).some(row => row.sourceVersion === '3.0.1'));
  assert.ok((await reviewed.getCefrEvidence('itm_apple-fruit')).some(row => row.sourceVersion === '1.6'));
  assert.deepEqual(await reviewed.getCefrEvidence('itm_not-in-catalog'), []);
});

test('missing Britfone provenance is marked source-limited rather than trusted', async () => {
  const catalog = structuredClone(golden) as LearningContentCatalog;
  catalog.evidence = catalog.evidence.filter(row => !(row.target.kind === 'entry' && row.target.id === 'ent_apple' && row.source === 'britfone'));
  const content = createContentRepository(catalog, { includeReviewed: true });
  const learningState = createLearningStateRepository(new MemoryStorage());
  const vocabulary = createVocabularyDataRepository(content, learningState);
  const repository = createPronunciationDataRepository(content, vocabulary);
  const apple = await repository.getEntry('ent_apple');
  assert.equal(apple?.ipa.status, 'source-limited');
  assert.equal(apple?.ipa.displayIpa, undefined);
  assert.match(apple?.ipa.limitation ?? '', /没有可追溯的 Britfone/);
  assert.deepEqual(await content.getPronunciationEvidence('ent_apple'), []);
});

test('pronunciation status reads real activities and leaves assessment ungraded', async () => {
  const storage = new MemoryStorage();
  const learningState = createLearningStateRepository(storage);
  const vocabulary = createVocabularyDataRepository(reviewedGoldenContentRepository, learningState);
  const repository = createPronunciationDataRepository(reviewedGoldenContentRepository, vocabulary);
  const activity: LearningActivity = createLearningActivity({
    module: 'pronunciation', entryId: 'ent_light', learningItemId: 'itm_light-not-heavy', durationSeconds: 41,
    occurredAt: '2026-10-22T01:00:00.000Z', timeZone: 'Asia/Shanghai',
  }, { id: 'pronunciation-light-test' });
  assert.deepEqual(learningState.append(activity), { status: 'saved', duplicate: false });
  const item = await repository.getLearningItem('itm_light-not-heavy');
  assert.equal(item?.entry.id, 'ent_light');
  assert.equal(item?.cefrEvidence.status, 'source-backed');
  assert.equal(item?.learningStatus.status, 'available');
  if (item?.learningStatus.status !== 'available') return;
  assert.equal(item.learningStatus.value.activityCount, 1);
  assert.equal(item.learningStatus.value.modules.pronunciation.activityCount, 1);
  assert.equal(item.learningStatus.value.modules.pronunciation.answerCount, 0);
  assert.equal(item.learningStatus.value.modules.pronunciation.mastery, 'not-assessed');

  const readState = repository.loadLearningState();
  assert.equal(readState.status, 'available');
  if (readState.status === 'available') {
    const saved = readState.document.activities[0];
    assert.equal(saved.entryId, 'ent_light');
    assert.equal(saved.learningItemId, 'itm_light-not-heavy');
    assert.equal(saved.answer, undefined);
  }
});
