import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { integrateCoreContent } from '../lib/content/import/core-integration';
import { loadCoreContentInputs, runCoreContentIntegration } from '../scripts/integrate-core-content';

const folder = resolve(process.cwd(), 'data/learning-content/core-word-selection-v1');
const readJson = async (file: string) => JSON.parse(await readFile(resolve(folder, file), 'utf8'));

test('all frozen slots integrate deterministically without changing course selection', async () => {
  const first = await runCoreContentIntegration(false);
  const second = await runCoreContentIntegration(false);
  assert.deepEqual(first, second);
  assert.deepEqual(first.catalog, await readJson('core-content-catalog-v1.json'));
  assert.deepEqual(first.evidence, await readJson('core-source-evidence-v1.json'));
  assert.deepEqual(first.skeletons, await readJson('learning-item-skeletons-v1.json'));
  assert.deepEqual(first.report, await readJson('integration-report-v1.json'));
  const core = await readJson('core-word-list-v1.json');
  const deferred = await readJson('deferred-list-v1.json');
  assert.equal(first.catalog.slots.length, 2081);
  assert.deepEqual(first.catalog.slots.map((row: { entryId: string }) => row.entryId), core.entries.map((row: { entryId: string }) => row.entryId));
  assert.equal(first.catalog.slots.some((row: { entryId: string }) => deferred.entries.some((entry: { entryId: string }) => entry.entryId === row.entryId)), false);
  assert.equal(first.report.underlyingEntries.count, 2098);
  assert.equal(first.report.validationFailures.count, 0);
});

test('evidence is unique, versioned and complete for each sourced POS', async () => {
  const { catalog, evidence, skeletons, report } = await runCoreContentIntegration(false);
  const ids = evidence.entries.flatMap(row => [...row.cefrJ, ...row.ngsl, ...row.ngslSpoken, ...row.britfone].map(item => item.id));
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(evidence.entries.every(row => [...row.cefrJ, ...row.ngsl, ...row.ngslSpoken, ...row.britfone].every(item => item.entryId === row.entryId && item.recordId && item.sourceVersion)));
  const work = evidence.entries.find(row => row.entryId === 'ent_work')!;
  assert.deepEqual(work.cefrJ.map(row => row.metadata.POS), ['noun', 'verb']);
  assert.equal(work.ngsl.length, 1); // Lemma frequency is not fabricated per POS.
  assert.equal(work.ngsl[0].metadata.Lemma, 'work');
  assert.ok(work.ngsl[0].metadata['Adjusted Frequency per Million (U)']);
  assert.ok(work.ngslSpoken[0].metadata.U);
  assert.deepEqual(skeletons.entries.filter(row => row.entryId === 'ent_work').map(row => row.partOfSpeech), ['noun', 'verb']);
  assert.ok(skeletons.entries.every(row => !('meaning' in row) && !('senseKey' in row)));
  assert.equal(report.cefrJ.matched.count, 2081);
  assert.equal(report.ngslSpoken.matched.count + report.ngslSpoken.unmatched.count, 2081);
  assert.equal(catalog.slots.some(row => 'priorityScore' in row || 'selectionScore' in row), false);
});

test('Golden content and pronunciation context stay intact; Tatoeba remains unreviewed Entry-level data', async () => {
  const inputs = await loadCoreContentInputs();
  const before = structuredClone(inputs.golden);
  const result = integrateCoreContent(inputs.core.entries, inputs.selected.entries, inputs.sources, inputs.pool, inputs.golden);
  assert.deepEqual(inputs.golden, before);
  for (const word of ['read', 'can', 'schedule']) {
    const source = result.evidence.entries.find(row => row.entryId === `ent_${word}`)!;
    assert.ok(source.britfone.some(row => row.metadata.usage && row.metadata.context));
  }
  assert.equal(result.catalog.slots.some(row => 'displayIpa' in row || 'meaning' in row), false);
  const goldenWords = inputs.golden.entries.filter(row => row.kind === 'word');
  for (const word of goldenWords) {
    assert.ok(result.catalog.slots.some(row => row.entryId === word.id));
  }
  assert.equal(inputs.pool.entries.length, 9485);
  assert.equal(new Set(inputs.pool.entries.map(row => row.id)).size, inputs.pool.entries.length);
  assert.ok(inputs.pool.entries.every(row => row.status === 'unreviewed' && row.source === 'tatoeba' && !('learningItemId' in row) && row.englishSentenceId && row.mandarinTranslationId));
  assert.ok(inputs.pool.entries.every(row => row.snapshotDate === '2026-09-26'));
  assert.equal(result.report.tatoeba.withCandidates.count + result.report.tatoeba.withoutCandidates.count, 2081);
});

test('duplicate candidate and duplicate CEFR evidence are rejected', async () => {
  const { core, selected, pool, golden, sources } = await loadCoreContentInputs();
  const duplicatePool = { ...pool, entries: [...pool.entries, pool.entries[0]] };
  assert.throws(() => integrateCoreContent(core.entries, selected.entries, sources, duplicatePool, golden), /Duplicate Tatoeba candidate/);
  const duplicateSelected = structuredClone(selected.entries);
  const work = duplicateSelected.find(row => row.entryId === 'ent_work')!;
  work.cefr.records.push(work.cefr.records[0]);
  assert.throws(() => integrateCoreContent(core.entries, duplicateSelected, sources, pool, golden), /Duplicate CEFR-J row/);
});
