import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {validateContent} from '../lib/content/validate';
import {createContentRepository} from '../lib/content/repository';
import type {LearningContentCatalog} from '../lib/content/types';

const root = process.cwd();
const file = (path:string) => readFileSync(join(root,path));
const batch = (name:string) => JSON.parse(file(`data/learning-content/batch-2/${name}`).toString());
const catalog = batch('catalog.json') as LearningContentCatalog;
const report = batch('qa-report.json');
const scope = batch('scope.json');
const review = batch('editorial-review.json');
const sample = batch('sample-review.json');
const golden = JSON.parse(file('data/learning-content/pilot/golden-catalog.json').toString());
const first = JSON.parse(file('data/learning-content/batch-1/catalog.json').toString()) as LearningContentCatalog;
const digest = (path:string) => createHash('sha256').update(file(path)).digest('hex');

test('Batch 2 keeps frozen positions 301–800 and both finalized batches reproduce', () => {
  const core = JSON.parse(file('data/learning-content/core-word-selection-v1/core-word-list-v1.json').toString());
  assert.deepEqual(scope.curriculumPositions,[301,800]);
  assert.equal(scope.entries.length,500);
  assert.deepEqual(scope.entries.map((row:{entryId:string})=>row.entryId),
    core.entries.slice(300,800).map((row:{entryId:string})=>row.entryId));
  assert.equal(scope.entries[0].word,'carry');
  assert.equal(scope.entries.at(-1).word,'golf');
  assert.equal(report.skeletons,scope.entries.reduce((n:number,row:{skeletonIds:string[]})=>n+row.skeletonIds.length,0));
  assert.equal(digest('data/learning-content/batch-1/catalog.json'),'33fd54ddda1f194a013c3c7435a57644bdfaedaff6fbd3f5324fd2fc4a2dd413');
  assert.equal(digest('data/learning-content/batch-1/qa-report.json'),'7e5b688517120488982576adaedb71f5761b3e0382b4a25c299b187ea71be22f');
  assert.equal(digest('data/learning-content/batch-1/sample-review.md'),'42f129e60100badb6de18c5334903b10dc46c19cd628eabbc91be8ae32007bad');
  for (const args of [['--check'],['--batch=2','--check']]) {
    const run = spawnSync('python3',['scripts/produce-core-batch-1.py',...args],{cwd:root,encoding:'utf8'});
    assert.equal(run.status,0,run.stderr);
  }
});

test('formal draft validates, keeps stable identities, and does not enter the live repository', async () => {
  assert.deepEqual(validateContent(catalog),[]);
  assert.equal(catalog.items.length,report.formalLearningItems);
  assert.equal(catalog.examples.length,report.formalExamples);
  for (const kind of ['entries','items','examples'] as const) {
    const ids = catalog[kind].map(row=>row.id);
    assert.equal(new Set(ids).size,ids.length);
    const previous = new Set(first[kind].map(row=>row.id));
    assert.ok(ids.every(id=>!previous.has(id)),kind);
  }
  assert.equal(new Set(catalog.items.map(row=>`${row.entryId}:${row.senseKey}`)).size,catalog.items.length);
  assert.equal(report.duplicateEntries,0);
  assert.equal(report.duplicateLearningItems,0);
  assert.equal(report.duplicateExamples,0);
  assert.equal(report.stableIdConflicts,0);
  assert.equal(report.sourceConflicts,0);
  assert.equal(report.goldenRegressions,0);
  assert.equal((await createContentRepository(catalog).listItems()).length,0);
  assert.equal((await createContentRepository(catalog,{includeReviewed:true}).listItems()).length,
    catalog.items.filter(row=>row.status==='reviewed').length);
  const goldenIds = new Set(golden.items.map((row:{id:string})=>row.id));
  assert.ok(catalog.items.filter(row=>!goldenIds.has(row.id)).every(row=>row.status==='draft'));
});

test('Golden rows are reused byte-for-byte in meaning, example and pronunciation', () => {
  for (const kind of ['entries','items','examples'] as const) {
    const originals = new Map((golden[kind] as Array<{id:string}>).map(row=>[row.id,row]));
    for (const row of catalog[kind]) {
      const original = originals.get(row.id);
      if (!original) continue;
      const copy = structuredClone(row) as {pronunciation?:{displayIpa?:string}};
      if (kind==='entries') delete copy.pronunciation?.displayIpa;
      assert.deepEqual(copy,original,row.id);
    }
  }
  assert.deepEqual(report.goldenReused,{entries:5,items:5,examples:3});
});

test('Tatoeba examples retain frozen raw text, IDs and edited translation evidence', () => {
  const poolPath = 'data/learning-content/core-word-selection-v1/example-candidate-pool-v1.json';
  const pool = JSON.parse(file(poolPath).toString());
  assert.equal(digest(poolPath),report.inputSha256.candidatePool);
  assert.equal(report.tatoebaSelectedFromPool,12);
  assert.equal(report.tatoebaAdopted,17);
  const byId = new Map((pool.entries as Array<{id:string}>).map(row=>[row.id,row]));
  const selected = catalog.evidence.filter(row=>row.source==='tatoeba'&&row.id.startsWith('ev_b2-'));
  assert.equal(selected.length,14);
  for (const row of selected) {
    const source = byId.get(row.metadata?.candidateId as string) as
      {english:string;chinese:string;englishSentenceId:string;mandarinTranslationId:string}|undefined;
    assert.ok(source);
    assert.equal(row.recordId,source.englishSentenceId);
    assert.equal(row.metadata?.translationId,source.mandarinTranslationId);
    assert.equal(row.metadata?.rawEnglish,source.english);
    assert.equal(row.metadata?.rawChinese,source.chinese);
  }
  assert.equal(report.projectAuthoredExamples+report.tatoebaAdopted,report.formalExamples);
});

test('display IPA is traceable to Britfone with phonemes and stress intact; missing sources stay blank', () => {
  const audit = report.displayIpaAudit;
  assert.equal(audit.scannedDisplayEntries,report.displayIpaEntries);
  assert.equal(audit.invalidDisplayEntries,0);
  assert.equal(audit.untraceableDisplays,0);
  assert.equal(audit.untraceableNotes,0);
  assert.equal(audit.duplicatePronunciations,0);
  assert.equal(new Set(audit.selectedVariants.map((row:{entryId:string})=>row.entryId)).size,report.displayIpaEntries);
  const source = JSON.parse(file('data/learning-content/core-word-selection-v1/core-source-evidence-v1.json').toString());
  const sourceByEntry = new Map((source.entries as Array<{entryId:string;britfone:Array<{recordId:string;metadata:{rawIpa:string;variant:string}}>}>).map(row=>[row.entryId,row]));
  const entries = new Map(catalog.entries.map(row=>[row.id,row]));
  for (const selected of audit.selectedVariants as Array<{entryId:string;recordId:string;variant:number}>) {
    const entry = entries.get(selected.entryId)!;
    const canonical = sourceByEntry.get(selected.entryId)!.britfone.find(row=>row.recordId===selected.recordId);
    assert.ok(canonical);
    assert.ok(entry.pronunciation?.rawVariants.some(row=>row.variant===selected.variant&&row.ipa===canonical.metadata.rawIpa));
  }
  for (const word of ['CD','centimetre','chilli','classmate','cola','drugstore','DVD','earring','escalator','footballer']) {
    const entry = catalog.entries.find(row=>row.text===word);
    assert.ok(entry,word);
    assert.equal(entry.pronunciation?.displayIpa,undefined,word);
  }
  const rules = String.raw`import importlib.util
spec=importlib.util.spec_from_file_location('batch','scripts/produce-core-batch-1.py')
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
for raw in ['k ə n ˈt æ k t','ˈk ɒ n t ɹ ɑː s t','ˈe v ɹ i d eɪ','d ˈe z ə t','ˈe ˌs eɪ']:
    assert m.display_matches_raw(raw,m.display_from_raw(raw))
for raw,display in [('k ə n ˈt æ k t','/ˈkɒntækt/'),('ˈe ˌs eɪ','/ˈeseɪ/')]:
    assert not m.display_matches_raw(raw,display)
`;
  const run = spawnSync('python3',['-c',rules],{cwd:root,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
});

test('component review and fixed 40-word sample preserve explicit pending cases', () => {
  assert.equal(sample.entries.length,40);
  assert.equal(new Set(sample.entries.map((row:{position:number})=>row.position)).size,40);
  assert.ok(sample.entries.every((row:{position:number})=>row.position>=301&&row.position<=800));
  const sampledItems = sample.entries.flatMap((row:{items:Array<{partOfSpeech:string;cefr:string;exampleSource:string}>})=>row.items);
  assert.ok(['A1','A2'].every(value=>sampledItems.some((row:{cefr:string})=>row.cefr===value)));
  assert.ok(['noun','verb','adjective','adverb'].every(value=>sampledItems.some((row:{partOfSpeech:string})=>row.partOfSpeech===value)));
  assert.ok(['tatoeba','project'].every(value=>sampledItems.some((row:{exampleSource:string})=>row.exampleSource===value)));
  assert.ok(sample.entries.some((row:{reviewFlags:{missingBritfoneRaw:boolean}})=>row.reviewFlags.missingBritfoneRaw));
  assert.ok(sample.entries.some((row:{reviewFlags:{noFormalSense:boolean}})=>row.reviewFlags.noFormalSense));
  assert.ok(review.componentQa.some((row:{reviewFlags?:unknown;flags:{alternateVariantPending:boolean}})=>row.flags.alternateVariantPending));
  assert.equal(sample.automaticCheckPassed,true);
  assert.equal(review.skeletons.length,report.needsEditorialReviewSkeletons);
  assert.equal(review.pronunciation.length,report.pronunciationNeedsReview);
  assert.equal(report.componentCounts.fullyComplete+report.needsReviewCoreWords,500);
  for (const group of Object.values(report.metrics) as Array<Record<string,{count:number;percent:number;denominator:number}>>) {
    for (const metric of Object.values(group)) {
      assert.equal(metric.percent,Math.round(metric.count/metric.denominator*1000)/10);
    }
  }
});
