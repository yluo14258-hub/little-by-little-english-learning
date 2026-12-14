import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { finalizeCoreWords, type BoundaryReview, type FinalizationRules } from '../lib/content/selection/finalize-core-words';
import type { CoreWordCandidate } from '../lib/content/selection/core-words';
import type { LearningContentCatalog } from '../lib/content/types';
import { runCoreWordFinalization } from '../scripts/finalize-core-words';

const folder = resolve(process.cwd(), 'data/learning-content/core-word-selection-v1');
const readJson = async <T>(path: string): Promise<T> => JSON.parse(await readFile(path, 'utf8')) as T;

test('all 242 review decisions are applied once; final artifacts are deterministic', async () => {
  const first = await runCoreWordFinalization(false);
  const second = await runCoreWordFinalization(false);
  assert.deepEqual(second, first);
  assert.deepEqual(await readJson(resolve(folder, 'core-word-list-v1.json')), first.coreList);
  assert.deepEqual(await readJson(resolve(folder, 'deferred-list-v1.json')), first.deferredList);
  assert.equal(first.report.boundaryApplied, 242);
  assert.deepEqual(first.report.boundaryDecisions, { include: 108, defer: 118, 'merge-or-special-review': 16 });
  assert.deepEqual(first.report.specialResolutions, { include: 6, defer: 6, merge: 4 });
  assert.equal(first.report.coreSlots, 2081);
  assert.equal(first.report.deferredEntries, 153);
  assert.equal(first.report.curriculumGroups.total, 17);
  assert.equal(first.report.qa.originalCoreFindings, 13);
  assert.equal(first.report.qa.fixed, 13);
  assert.equal(first.report.qa.unresolved, 0);
  const catalog = await readJson<{ entries: CoreWordCandidate[] }>(resolve(folder, 'catalog.json'));
  const allSourceIds = first.coreList.entries.flatMap(slot => slot.sourceEntryIds).concat(first.deferredList.entries.map(row => row.entryId));
  assert.equal(new Set(allSourceIds).size, catalog.entries.length);
  assert.equal(allSourceIds.length, catalog.entries.length);
  assert.equal(new Set(first.coreList.entries.map(slot => slot.entryId)).size, first.coreList.entries.length);
  assert.equal(new Set(first.coreList.entries.map(slot => slot.normalizedWord)).size, first.coreList.entries.length);
  assert.ok(first.coreList.entries.every(slot => !slot.word.includes(' ')));
});

test('special forms retain their meaning, POS and original Entry identities', async () => {
  const { coreList, deferredList } = await runCoreWordFinalization(false);
  const slot = (word: string) => coreList.entries.find(row => row.word === word)!;
  assert.equal(slot('good-looking').entryId, 'ent_good-looking');
  assert.equal(coreList.entries.filter(row => row.word === 'work').length, 1);
  assert.deepEqual(slot('work').existingLearningItemIds, ['itm_work-do-job', 'itm_work-job']);
  assert.deepEqual(slot('mum').sourceEntryIds, ['ent_mom', 'ent_mum']);
  assert.equal(slot('mum').relatedForms[0].locale, 'en-US');
  assert.equal(coreList.entries.some(row => row.word === 'mom'), false);
  assert.deepEqual(slot('practice').formRule?.posForms, { noun: 'practice', verb: 'practise' });
  assert.equal(slot('practice').aliases.includes('practise'), false);
  assert.equal(slot('story').aliases.includes('storey'), false);
  assert.deepEqual(slot('story').formRule?.excludeSourceForms, ['storey']);
  assert.notEqual(slot('short').entryId, slot('shorts').entryId);
  assert.deepEqual(slot('shorts').partOfSpeech, ['noun']);
  assert.equal(slot('doctor').aliases.includes('Dr.'), false);
  assert.equal(slot('programme').aliases.includes('program'), false);
  assert.notEqual(slot('a.m.').entryId, slot('be').entryId);
  for (const [word, target] of [['been', 'be'], ['done', 'do'], ['worst', 'bad'], ['kilo', 'kilogram']] as const) {
    assert.equal(coreList.entries.some(row => row.word === word), false);
    assert.ok(slot(target).relatedForms.some(form => form.form === word));
  }
  for (const word of ['fry', 'lyric', 'pacific', 'weep', 'mommy']) assert.ok(deferredList.entries.some(row => row.word === word));
  const golden = await readJson<LearningContentCatalog>(resolve(process.cwd(), 'data/learning-content/pilot/golden-catalog.json'));
  for (const entry of golden.entries.filter(row => row.kind === 'word')) {
    assert.ok(coreList.entries.some(slot => slot.entryId === entry.id), `Golden ID changed: ${entry.id}`);
  }
});

test('missing, duplicate or mismatched review decisions fail before a list is finalized', async () => {
  const catalog = await readJson<{ version: string; entries: CoreWordCandidate[] }>(resolve(folder, 'catalog.json'));
  const review = await readJson<BoundaryReview>(resolve(folder, 'boundary-decisions.json'));
  const rules = await readJson<FinalizationRules>(resolve(folder, 'finalization-rules.json'));
  assert.throws(() => finalizeCoreWords(catalog, { ...review, decisions: review.decisions.slice(1), source: { ...review.source, reviewedEntries: 241 } }, rules), /missing 1 boundary/i);
  assert.throws(() => finalizeCoreWords(catalog, { ...review, decisions: [...review.decisions, review.decisions[0]], source: { ...review.source, reviewedEntries: 243 } }, rules), /Duplicate review Entry ID/);
  const brokenRules = structuredClone(rules);
  brokenRules.groups.find(row => row.entryId === 'ent_kilo')!.targetEntryId = 'ent_gram';
  assert.throws(() => finalizeCoreWords(catalog, review, brokenRules), /Boundary merge disagrees with review/);
});
