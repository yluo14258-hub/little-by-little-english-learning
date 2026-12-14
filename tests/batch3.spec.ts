import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {validateContent} from '../lib/content/validate';
import {createContentRepository} from '../lib/content/repository';
import type {LearningContentCatalog} from '../lib/content/types';

const root=process.cwd();
const file=(path:string)=>readFileSync(join(root,path));
const json=(path:string)=>JSON.parse(file(path).toString());
const batch=(name:string)=>json(`data/learning-content/batch-3/${name}`);
const digest=(path:string)=>createHash('sha256').update(file(path)).digest('hex');
const catalog=batch('catalog.json') as LearningContentCatalog;
const scope=batch('scope.json');
const report=batch('qa-report.json');
const sample=batch('sample-review.json');
const review=batch('editorial-review.json');
const full=batch('all-core-qa-report.json');
const queue=batch('all-core-review-queue.json');

test('positions 801–2081 are exact, reproducible, and finalized earlier batches have stable hashes',()=>{
  const core=json('data/learning-content/core-word-selection-v1/core-word-list-v1.json');
  assert.deepEqual(scope.curriculumPositions,[801,2081]);
  assert.equal(scope.entries.length,1281);
  assert.deepEqual(scope.entries.map((row:{entryId:string})=>row.entryId),
    core.entries.slice(800).map((row:{entryId:string})=>row.entryId));
  assert.equal(scope.entries[0].word,'good');
  assert.equal(scope.entries.at(-1).word,'zoo');
  const frozen:Record<string,string>={
    'batch-1/catalog.json':'33fd54ddda1f194a013c3c7435a57644bdfaedaff6fbd3f5324fd2fc4a2dd413',
    'batch-1/qa-report.json':'7e5b688517120488982576adaedb71f5761b3e0382b4a25c299b187ea71be22f',
    'batch-1/sample-review.md':'42f129e60100badb6de18c5334903b10dc46c19cd628eabbc91be8ae32007bad',
    'batch-2/catalog.json':'ac8e1fa5dcd74f22e1fa82707f1f129f5df30be2410731da22aacc470dbf47e0',
    'batch-2/qa-report.json':'951a12e7846ffc35d94b8feee21c367b624a3e10e386898a9d51ea8c767aedbc',
    'batch-2/sample-review.md':'32c9fbf69c2dfd923bd96fce314ed0fde5d1da4c6886122c6f0e7c244907e77d',
  };
  for (const [name,hash] of Object.entries(frozen)) {
    assert.equal(digest(`data/learning-content/${name}`),hash,name);
  }
  for (const args of [['--check'],['--batch=2','--check'],['--batch=3','--check']]) {
    const run=spawnSync('python3',['scripts/produce-core-batch-1.py',...args],{cwd:root,encoding:'utf8'});
    assert.equal(run.status,0,run.stderr);
  }
  const run=spawnSync('python3',['scripts/summarize-core-content.py','--check'],{cwd:root,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
});

test('Batch 3 validates, has no duplicate or cross-batch IDs, and remains unpublished',async()=>{
  assert.deepEqual(validateContent(catalog),[]);
  const older=[json('data/learning-content/batch-1/catalog.json'),json('data/learning-content/batch-2/catalog.json')];
  for (const kind of ['entries','items','examples','evidence'] as const) {
    const ids=catalog[kind].map(row=>row.id);
    assert.equal(new Set(ids).size,ids.length,kind);
    const previous=new Set(older.flatMap(batch=>batch[kind].map((row:{id:string})=>row.id)));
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
});

test('Golden identities and reviewed content are retained while absent components are enriched',()=>{
  const golden=json('data/learning-content/pilot/golden-catalog.json');
  for (const kind of ['entries','items','examples'] as const) {
    const original=new Map((golden[kind] as Array<{id:string}>).map(row=>[row.id,row]));
    for (const row of catalog[kind]) {
      if (!original.has(row.id)) continue;
      const copy=structuredClone(row) as {pronunciation?:{displayIpa?:string}};
      if (kind==='entries') delete copy.pronunciation?.displayIpa;
      assert.deepEqual(copy,original.get(row.id),row.id);
    }
  }
  assert.deepEqual(report.goldenReused,{entries:17,items:22,examples:9});
  const goldenIds=new Set(golden.items.map((row:{id:string})=>row.id));
  assert.ok(catalog.items.filter(row=>!goldenIds.has(row.id)).every(row=>row.status==='draft'));
});

test('selected Tatoeba sentences retain source text, translation ID and project edits',()=>{
  const poolPath='data/learning-content/core-word-selection-v1/example-candidate-pool-v1.json';
  const pool=json(poolPath);
  assert.equal(digest(poolPath),report.inputSha256.candidatePool);
  assert.equal(report.tatoebaSelectedFromPool,20);
  assert.equal(report.tatoebaAdopted,34);
  const byId=new Map((pool.entries as Array<{id:string}>).map(row=>[row.id,row]));
  const selected=catalog.evidence.filter(row=>row.source==='tatoeba'&&row.id.startsWith('ev_b3-'));
  assert.equal(selected.length,27);
  for (const row of selected) {
    const source=byId.get(row.metadata?.candidateId as string) as
      {english:string;chinese:string;englishSentenceId:string;mandarinTranslationId:string}|undefined;
    assert.ok(source);
    assert.equal(row.recordId,source.englishSentenceId);
    assert.equal(row.metadata?.translationId,source.mandarinTranslationId);
    assert.equal(row.metadata?.rawEnglish,source.english);
    assert.equal(row.metadata?.rawChinese,source.chinese);
  }
  assert.equal(report.projectAuthoredExamples+report.tatoebaAdopted,report.formalExamples);
});

test('all Batch 3 displays preserve a canonical Britfone phoneme and stress sequence',()=>{
  const audit=report.displayIpaAudit;
  assert.equal(audit.scannedDisplayEntries,report.displayIpaEntries);
  assert.equal(audit.invalidDisplayEntries,0);
  assert.equal(audit.untraceableDisplays,0);
  assert.equal(audit.untraceableNotes,0);
  assert.equal(audit.duplicatePronunciations,0);
  assert.equal(new Set(audit.selectedVariants.map((row:{entryId:string})=>row.entryId)).size,report.displayIpaEntries);
  const source=json('data/learning-content/core-word-selection-v1/core-source-evidence-v1.json');
  const sourceByEntry=new Map((source.entries as Array<{entryId:string;britfone:Array<{recordId:string;metadata:{rawIpa:string}}>}>).map(row=>[row.entryId,row]));
  const entryById=new Map(catalog.entries.map(row=>[row.id,row]));
  for (const row of audit.selectedVariants as Array<{entryId:string;recordId:string;variant:number}>) {
    const sourceRow=sourceByEntry.get(row.entryId)!.britfone.find(candidate=>candidate.recordId===row.recordId);
    assert.ok(sourceRow,row.entryId);
    assert.ok(entryById.get(row.entryId)?.pronunciation?.rawVariants.some(
      raw=>raw.variant===row.variant&&raw.ipa===sourceRow.metadata.rawIpa),row.entryId);
  }
  for (const [word,ipa] of Object.entries({present:'/ˈprezənt/',record:'/rɪˈkɔːd/',
    subject:'/ˈsʌbdʒɪkt/',survey:'/ˈsɜːˌveɪ/',tear:'/tɪə/',use:'/juːs/',wind:'/wɪnd/',
    produce:'/prəˈdjuːs/',that:'/ðæt/',you:'/juː/'})) {
    assert.equal(catalog.entries.find(row=>row.text===word)?.pronunciation?.displayIpa,ipa,word);
  }
  for (const word of ['grandchild','ID','kilogram','Ms.','p.m.','recycle','thunderstorm','TV','yoghurt']) {
    const entry=catalog.entries.find(row=>row.text===word);
    assert.ok(entry,word);
    assert.equal(entry.pronunciation?.displayIpa,undefined,word);
  }
});

test('full-course QA reconciles all 2081 positions and every issue group',()=>{
  assert.equal(full.totals.coreWords,2081);
  assert.equal(full.totals.skeletons,2349);
  assert.equal(full.totals.learningItems,2265);
  assert.equal(full.totals.examples,2265);
  assert.equal(full.totals.fullyCompleteCoreWords+full.totals.needsReviewCoreWords,2081);
  assert.ok(Object.values(full.duplicates as Record<string,number>).every(value=>value===0));
  assert.equal(full.sourceConflicts,0);
  assert.equal(full.stableIdConflicts,0);
  for (const [key,count] of Object.entries(queue.counts) as Array<[string,number]>) {
    assert.equal(queue.issues[key].length,count,key);
    assert.equal(full.totals[key],count,key);
    assert.ok(queue.issues[key].every((row:{position:number})=>row.position>=1&&row.position<=2081));
  }
  assert.ok(queue.issues.primaryIpaPending.some((row:{batch:number})=>row.batch===1));
  assert.ok(queue.issues.primaryIpaPending.some((row:{batch:number})=>row.batch===2));
  assert.ok(queue.issues.primaryIpaPending.some((row:{batch:number})=>row.batch===3));
  for (const group of Object.values(report.metrics) as Array<Record<string,{count:number;percent:number;denominator:number}>>) {
    for (const value of Object.values(group)) {
      assert.equal(value.percent,Math.round(value.count*1000/value.denominator)/10);
    }
  }
});

test('fixed 60-word review covers edges, A1/A2, POS, Tatoeba and unresolved components',()=>{
  assert.equal(sample.entries.length,60);
  assert.equal(new Set(sample.entries.map((row:{position:number})=>row.position)).size,60);
  assert.equal(sample.entries[0].position,801);
  assert.equal(sample.entries.at(-1).position,2081);
  const items=sample.entries.flatMap((row:{items:Array<{cefr:string;partOfSpeech:string;exampleSource:string}>})=>row.items);
  assert.ok(['A1','A2'].every(cefr=>items.some((row:{cefr:string})=>row.cefr===cefr)));
  assert.ok(['noun','verb','adjective','adverb'].every(pos=>items.some((row:{partOfSpeech:string})=>row.partOfSpeech===pos)));
  assert.ok(['project','tatoeba'].every(source=>items.some((row:{exampleSource:string})=>row.exampleSource===source)));
  assert.ok(review.componentQa.some((row:{flags:{sensePending:boolean}})=>row.flags.sensePending));
  assert.ok(sample.entries.some((row:{reviewFlags:{missingBritfoneRaw:boolean}})=>row.reviewFlags.missingBritfoneRaw));
  assert.ok(review.componentQa.some((row:{flags:{alternateVariantPending:boolean}})=>row.flags.alternateVariantPending));
  assert.equal(sample.automaticCheckPassed,true);
  assert.equal(review.skeletons.length,report.needsEditorialReviewSkeletons);
  assert.equal(review.pronunciation.length,report.pronunciationNeedsReview);
});
