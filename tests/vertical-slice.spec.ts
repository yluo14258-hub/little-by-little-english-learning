import assert from 'node:assert/strict';
import test from 'node:test';
import golden from '../data/learning-content/pilot/golden-catalog.json';
import displayIpa from '../data/learning-content/pilot/vertical-slice-display-ipa-v1.json';
import { getVerticalSliceRecords, VERTICAL_SLICE_ITEM_IDS } from '../lib/content/vertical-slice';
import { reviewedGoldenContentRepository } from '../lib/content/local';

test('vertical slice reads exactly reviewed Golden IDs through the repository', async () => {
  const records = await getVerticalSliceRecords();
  assert.equal(records.length, 10);
  assert.deepEqual(records.map(row => row.item.id), [...VERTICAL_SLICE_ITEM_IDS]);
  assert.equal(new Set(records.map(row => row.entry.id)).size, 8);
  for (const record of records) {
    const item = golden.items.find(row => row.id === record.item.id)!;
    assert.equal(item.status, 'reviewed');
    assert.deepEqual(record.item, item);
    assert.deepEqual(record.examples, golden.examples.filter(example => example.learningItemId === item.id && example.status === 'reviewed'));
  }
  assert.equal(await reviewedGoldenContentRepository.getItem('itm_bank-deposit'), undefined);
  assert.ok(records.some(row => row.entry.id === 'ent_light' && row.item.partOfSpeech === 'adjective'));
  assert.ok(records.some(row => row.entry.id === 'ent_light' && row.item.partOfSpeech === 'noun'));
});

test('small display IPA supplement keeps every Golden raw pronunciation and usage', async () => {
  const records = await getVerticalSliceRecords();
  assert.equal(new Set(displayIpa.entries.map(row => row.entryId)).size, displayIpa.entries.length);
  for (const row of displayIpa.entries) {
    const record = records.find(record => record.entry.id === row.entryId)!;
    const original = golden.entries.find(entry => entry.id === row.entryId)!;
    assert.ok(record && original && row.displayIpa.startsWith('/') && row.displayIpa.endsWith('/'));
    assert.ok(original.pronunciation?.rawVariants.some(variant => variant.variant === row.sourceVariant));
    assert.equal(record.entry.pronunciation?.displayIpa, row.displayIpa);
    assert.deepEqual(record.entry.pronunciation?.rawVariants, original.pronunciation?.rawVariants);
  }
  const read = records.find(row => row.entry.id === 'ent_read')!.entry;
  assert.deepEqual(read.pronunciation?.rawVariants.map(row => [row.usage, row.context]), [
    ['primary', 'base and present tense'], ['inflected', 'past tense and past participle'],
  ]);
});
