import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseCefrJVocabulary, parseFrequencyCsv } from '../lib/content/import/adapters';
import { selectCoreWords, stableWordEntryId } from '../lib/content/selection/core-words';
import type { LearningContentCatalog } from '../lib/content/types';
import { runCoreWordSelection } from '../scripts/select-core-words';

const golden: LearningContentCatalog = {
  schemaVersion: 1, contentVersion: 'test', entries: [{ id: 'ent_work', kind: 'word', text: 'work', normalizedText: 'work', status: 'reviewed' }],
  items: [{ id: 'itm_work-noun', entryId: 'ent_work', senseKey: 'noun', cefrLevel: 'A1', meaning: { primaryZh: '工作' }, priorityScore: 1, status: 'reviewed' }],
  examples: [], evidence: [],
};
const cefr = parseCefrJVocabulary('headword,pos,CEFR,CoreInventory 1,CoreInventory 2,Threshold,sourceRow\nwork,noun,A1,,,,1\nwork,verb,A2,,,,2\ncolor/colour,noun,A2,,,,3\nchat,verb,A2,,,,4\nin front of,preposition,A2,,,,5\nthe,determiner,A1,,,,6\nbecause,conjunction,A2,,,,7\nsadly,adverb,A2,,,,8\n');
const frequency = parseFrequencyCsv('Lemma,Rank,sourceRow\nwork,500,10\nwork,100,11\ncolour,2000,12\n', { word: 'Lemma', rank: 'Rank' });

test('Entry grouping preserves Golden IDs and items, merges variants, excludes phrases', () => {
  const result = selectCoreWords(cefr, frequency, [], golden, { 'color/colour': { canonical: 'colour', aliases: ['color'] } });
  assert.equal(result.report.rawA1A2Records, 8);
  assert.equal(result.report.uniqueWordEntries, 6);
  assert.equal(result.report.excludedMultiwordRecords, 1);
  const work = result.catalog.entries.find(row => row.word === 'work')!;
  assert.equal(work.entryId, 'ent_work');
  assert.deepEqual(work.existingLearningItemIds, ['itm_work-noun']);
  assert.deepEqual(work.partOfSpeech, ['noun', 'verb']);
  assert.deepEqual(work.cefr.levels, ['A1', 'A2']);
  assert.equal(work.ngsl?.rank, 100);
  const colour = result.catalog.entries.find(row => row.word === 'colour')!;
  assert.deepEqual(colour.aliases, ['color']);
  assert.equal(colour.entryId, stableWordEntryId('colour'));
  assert.equal(result.catalog.entries.some(row => row.word === 'color'), false);
  assert.equal(result.catalog.entries.find(row => row.word === 'the')?.selection.tier, 'core');
  assert.equal(result.catalog.entries.find(row => row.word === 'because')?.selection.tier, 'core');
  assert.equal(result.catalog.entries.find(row => row.word === 'sadly')?.selection.tier, 'boundary');
  assert.equal(result.catalog.entries.find(row => row.word === 'chat')?.selection.tier, 'boundary');
  assert.deepEqual(selectCoreWords(cefr, frequency, [], golden, { 'color/colour': { canonical: 'colour', aliases: ['color'] } }), result);
});

test('invalid variant mappings and colliding stable IDs fail closed', () => {
  assert.throws(() => selectCoreWords(cefr, frequency, [], golden, {}), /Missing variant decision/);
  assert.throws(() => selectCoreWords(cefr, frequency, [], golden, { 'color/colour': { canonical: 'colour', aliases: ['colr'] } }), /Invalid variant decision/);
  const collision = parseCefrJVocabulary('headword,pos,CEFR\na.m.,adverb,A1\nam,verb,A1\n');
  assert.throws(() => selectCoreWords(collision, [], [], golden, {}), /Entry ID collision/);
});

test('real selection is deterministic, covers Golden words and matches saved review artifacts', async () => {
  const first = await runCoreWordSelection(false);
  const second = await runCoreWordSelection(false);
  assert.deepEqual(first, second);
  const folder = resolve(process.cwd(), 'data/learning-content/core-word-selection-v1');
  const saved = JSON.parse(await readFile(resolve(folder, 'catalog.json'), 'utf8'));
  assert.deepEqual(first.catalog, saved);
  const report = JSON.parse(await readFile(resolve(folder, 'report.json'), 'utf8'));
  assert.equal(first.report.uniqueWordEntries, report.uniqueWordEntries);
  assert.deepEqual(first.report.tiers, report.tiers);
  assert.equal(first.report.rawA1A2Records, 2577);
  assert.equal(first.report.slashHeadwordGroups, first.report.automaticVariantGroups + first.report.reviewVariantGroups);
  assert.equal(first.report.goldenEntries.retained, 26);
  assert.equal(first.report.exceptions.deferredA1.length, 0);
  assert.equal(first.report.exceptions.deferredFunctionWords.length, 0);
  assert.equal(new Set(first.catalog.entries.map(row => row.normalizedWord)).size, first.catalog.entries.length);
  assert.equal(new Set(first.catalog.entries.map(row => row.entryId)).size, first.catalog.entries.length);
  assert.ok(first.catalog.entries.some(row => row.word === 'good-looking'));
  assert.ok(first.boundary.every((row, index) => index === 0 || first.boundary[index - 1].selection.score >= row.selection.score));
  const tsv = await readFile(resolve(folder, 'boundary-review.tsv'), 'utf8');
  assert.equal(tsv.trim().split('\n').length, first.report.tiers.boundary + 1);
});
