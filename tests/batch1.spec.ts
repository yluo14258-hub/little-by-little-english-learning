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
const batch = (name:string) => JSON.parse(readFileSync(join(root,'data/learning-content/batch-1',name),'utf8'));
const catalog = batch('catalog.json') as LearningContentCatalog;
const report = batch('qa-report.json');
const scope = batch('scope.json');
const review = batch('editorial-review.json');
const sample = batch('sample-review.json');
const golden = JSON.parse(readFileSync(join(root,'data/learning-content/pilot/golden-catalog.json'),'utf8'));

test('first batch is exactly frozen curriculum positions 1–300 and reproducible', () => {
  const core = JSON.parse(readFileSync(join(root,'data/learning-content/core-word-selection-v1/core-word-list-v1.json'),'utf8'));
  assert.deepEqual(scope.curriculumPositions,[1,300]);
  assert.deepEqual(scope.entries.map((row:{entryId:string})=>row.entryId),core.entries.slice(0,300).map((row:{entryId:string})=>row.entryId));
  assert.equal(scope.entries.length,300);
  assert.equal(report.skeletons,scope.entries.reduce((sum:number,row:{skeletonIds:string[]})=>sum+row.skeletonIds.length,0));
  const run=spawnSync('python3',['scripts/produce-core-batch-1.py','--check'],{cwd:root,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
});

test('draft content validates, has unique IDs and remains out of the published repository', async () => {
  assert.deepEqual(validateContent(catalog),[]);
  assert.equal(catalog.items.length,report.formalLearningItems);
  assert.equal(catalog.examples.length,report.formalExamples);
  assert.equal(new Set(catalog.items.map(row=>`${row.entryId}:${row.senseKey}`)).size,catalog.items.length);
  assert.equal((await createContentRepository(catalog).listItems()).length,0);
  assert.equal((await createContentRepository(catalog,{includeReviewed:true}).listItems()).length,
    catalog.items.filter(row=>row.status==='reviewed').length);
  const goldenItemIds=new Set((golden.items as Array<{id:string}>).map(row=>row.id));
  assert.ok(catalog.items.filter(row=>row.status==='draft'&&!goldenItemIds.has(row.id))
    .every(row=>catalog.examples.some(example=>example.learningItemId===row.id)));
});

test('Golden identities, reviewed meanings, examples and raw pronunciation are reused unchanged', () => {
  for (const kind of ['entries','items','examples'] as const) {
    for (const row of catalog[kind] as Array<{id:string;pronunciation?:{displayIpa?:string}}>) {
      const original=(golden[kind] as Array<{id:string}>).find(candidate=>candidate.id===row.id);
      if (!original) continue;
      const copy=structuredClone(row);
      if (kind==='entries') delete copy.pronunciation?.displayIpa;
      assert.deepEqual(copy,original);
    }
  }
  assert.deepEqual(report.goldenReused,{entries:4,items:6,examples:3});
  assert.equal(report.goldenRegressions,0);
  assert.equal(report.sourceConflicts,0);
  assert.deepEqual(report.sourceConflictDetails,[]);
  const canNoun=catalog.items.find(row=>row.id==='itm_can-container')!;
  const canAux=catalog.items.find(row=>row.id==='itm_can-able')!;
  assert.equal(canNoun.meaning.primaryZh,'罐；罐子');
  assert.equal(canAux.meaning.primaryZh,'能；会');
  assert.equal(canNoun.status,'reviewed');
  assert.equal(canNoun.partOfSpeech,'noun');
  assert.equal(canNoun.cefrLevel,'A2');
  assert.equal(catalog.examples.filter(row=>row.learningItemId===canNoun.id).length,1);
  assert.equal(catalog.examples.filter(row=>row.learningItemId===canAux.id).length,1);
});

test('raw Tatoeba candidates are untouched and sampled states are explicit', () => {
  const candidatePath=join(root,'data/learning-content/core-word-selection-v1/example-candidate-pool-v1.json');
  const candidates=JSON.parse(readFileSync(candidatePath,'utf8'));
  assert.equal(createHash('sha256').update(readFileSync(candidatePath)).digest('hex'),report.inputSha256.candidatePool);
  assert.equal(report.tatoebaSelectedFromPool,25);
  assert.equal(report.tatoebaAdopted,28);
  const byCandidate=new Map((candidates.entries as Array<{id:string}>).map(row=>[row.id,row]));
  for (const evidence of catalog.evidence.filter(row=>row.source==='tatoeba'&&row.id.startsWith('ev_b1-'))) {
    const candidate=byCandidate.get(evidence.metadata?.candidateId as string) as {english:string;chinese:string;englishSentenceId:string;mandarinTranslationId:string}|undefined;
    assert.ok(candidate);
    assert.equal(evidence.metadata?.rawEnglish,candidate.english);
    assert.equal(evidence.metadata?.rawChinese,candidate.chinese);
    assert.equal(evidence.recordId,candidate.englishSentenceId);
    assert.equal(evidence.metadata?.translationId,candidate.mandarinTranslationId);
  }
  assert.equal(sample.entries.length,30);
  assert.deepEqual(sample.entries.map((row:{position:number})=>row.position),[1,3,4,7,9,14,26,32,47,53,65,77,92,96,105,116,128,135,147,165,168,178,199,206,214,231,245,256,290,300]);
  assert.ok(sample.entries.some((row:{status:string})=>row.status==='componentReview'));
  assert.ok(sample.entries.some((row:{items:Array<{exampleSource:string}>})=>row.items.some(item=>item.exampleSource==='tatoeba')));
  assert.ok(sample.entries.some((row:{items:Array<{exampleSource:string}>})=>row.items.some(item=>item.exampleSource==='project')));
  assert.equal(sample.automaticCheckPassed,true);
  assert.equal(review.skeletons.length,report.needsEditorialReviewSkeletons);
  assert.equal(review.pronunciation.length,report.pronunciationNeedsReview);
  assert.equal(report.missingRequiredFields.count,report.missingRequiredFields.details.length);
  assert.ok(report.missingRequiredFields.details.every((row:{field:string})=>row.field==='entryDisplayIpa'));
});

test('British learner IPA is separate from untouched raw variants and uses one Entry display', () => {
  const normalize=(value:string)=>value.replace(/[\/ ˈˌ]/g,'').replaceAll('ɹ','r').replaceAll('ɛ','e').replaceAll('ɐ','ʌ');
  for (const entry of catalog.entries) {
    const pronunciation=entry.pronunciation;
    if (!pronunciation?.displayIpa) continue;
    assert.ok(pronunciation.rawVariants.some(raw=>normalize(raw.ipa)===normalize(pronunciation.displayIpa!)),entry.text);
    assert.equal(/[ɹɛɐ]/.test(pronunciation.displayIpa),false,entry.text);
    assert.equal(pronunciation.displayIpa.startsWith('/')&&pronunciation.displayIpa.endsWith('/'),true,entry.text);
  }
  for (const word of ['ability','adult','average','appropriate','a','an','be','can']) {
    const entry=catalog.entries.find(row=>row.text===word);
    assert.ok(entry?.pronunciation?.displayIpa,word);
  }
  assert.equal(catalog.entries.find(row=>row.text==='a')?.pronunciation?.displayIpa,'/ə/');
  assert.equal(catalog.entries.find(row=>row.text==='an')?.pronunciation?.displayIpa,'/ən/');
  assert.equal(catalog.entries.find(row=>row.text==='be')?.pronunciation?.displayIpa,'/biː/');
  assert.equal(catalog.entries.find(row=>row.text==='can')?.pronunciation?.displayIpa,'/kæn/');
  assert.equal(catalog.entries.find(row=>row.text==='ability')?.pronunciation?.displayIpa,'/əˈbɪlɪti/');
  assert.equal(catalog.entries.find(row=>row.text==='average')?.pronunciation?.displayIpa,'/ˈævrɪdʒ/');
  assert.equal(catalog.entries.find(row=>row.text==='appropriate')?.pronunciation?.displayIpa,'/əˈprəʊprɪət/');
  assert.deepEqual(catalog.entries.find(row=>row.text==='can')?.pronunciation?.rawVariants,
    golden.entries.find((row:{id:string})=>row.id==='ent_can')?.pronunciation?.rawVariants);
});

test('all Batch 1 displays trace to unique Britfone records with unchanged phonemes and stress nuclei', () => {
  const audit=report.displayIpaAudit;
  const entriesWithDisplay=catalog.entries.filter(row=>row.pronunciation?.displayIpa);
  assert.equal(audit.scannedDisplayEntries,entriesWithDisplay.length);
  assert.equal(audit.invalidDisplayEntries,0);
  assert.equal(audit.untraceableDisplays,0);
  assert.equal(audit.untraceableNotes,0);
  assert.equal(audit.duplicatePronunciations,0);
  assert.equal(new Set(audit.selectedVariants.map((row:{entryId:string})=>row.entryId)).size,entriesWithDisplay.length);
  const source=JSON.parse(readFileSync(join(root,'data/learning-content/core-word-selection-v1/core-source-evidence-v1.json'),'utf8'));
  const sourceByEntry=new Map((source.entries as Array<{entryId:string;britfone:Array<{recordId:string;metadata:{rawIpa:string;variant:string}}>}>).map(row=>[row.entryId,row]));
  const entryById=new Map(catalog.entries.map(row=>[row.id,row]));
  for (const selected of audit.selectedVariants as Array<{entryId:string;recordId:string;variant:number}>) {
    const entry=entryById.get(selected.entryId)!;
    const sourceRow=sourceByEntry.get(selected.entryId)!.britfone.find(row=>row.recordId===selected.recordId)!;
    assert.ok(sourceRow,selected.entryId);
    assert.ok(entry.pronunciation!.rawVariants.some(raw=>raw.variant===selected.variant&&raw.ipa===sourceRow.metadata.rawIpa),selected.entryId);
  }
  for (const word of ['advertising','airport','almost','ancestor','anybody','anyone','anything','anyway',
    'anywhere','apologise','architecture','athlete','attitude','barbecue','borrow']) {
    assert.ok(catalog.entries.find(row=>row.text===word)?.pronunciation?.displayIpa?.includes('ˌ'),word);
  }
  const rules=String.raw`import importlib.util
spec=importlib.util.spec_from_file_location('batch1','scripts/produce-core-batch-1.py')
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
assert m.display_matches_raw('ə b ˈɪ l ɪ t i','/əˈbɪlɪti/')
assert m.display_matches_raw('ˈæ d v ə t ˌaɪ z ɪ ŋ','/ˈædvəˌtaɪzɪŋ/')
assert m.display_matches_raw('b ˈæ ŋ k','/bæŋk/')
for raw,display in [('ə b ˈɪ l ɪ t i','/əˈbɪləti/'),('ˈæ d v ə t ˌaɪ z ɪ ŋ','/ˈædvətaɪzɪŋ/'),('ə d ˈɐ l t','/ˈədʌlt/'),('ˈæ v ɹ ɪ dʒ','/ˈævərɪdʒ/')]:
    assert not m.display_matches_raw(raw,display),(raw,display)
`;
  const run=spawnSync('python3',['-c',rules],{cwd:root,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
});

test('component QA keeps usable senses and examples independent of unrelated review flags', () => {
  type ComponentRow={word:string;flags:Record<string,boolean>;items:Array<{itemId:string;coreContentReady:boolean;exampleReady:boolean}>};
  const qa=new Map<string,ComponentRow>(review.componentQa.map((row:ComponentRow)=>[row.word,row]));
  const item=(word:string,id:string)=>qa.get(word)!.items.find((row:{itemId:string})=>row.itemId===id)!;
  for (const word of ['adult','average','appropriate']) {
    assert.equal(qa.get(word)!.flags.alternateVariantPending,false);
    assert.equal(qa.get(word)!.flags.examplePending,false);
    assert.ok(qa.get(word)!.items.every((row:{coreContentReady:boolean})=>row.coreContentReady));
  }
  assert.equal(item('bear','itm_bear-animal').coreContentReady,true);
  assert.equal(qa.get('bear')!.flags.sensePending,false);
  assert.equal(item('bank','itm_bank-institution').coreContentReady,true);
  assert.equal(item('bank','itm_bank-deposit').exampleReady,true);
  assert.equal(qa.get('bank')!.flags.goldenEditorialPending,true);
  for (const word of ['a','an','be']) {
    assert.equal(qa.get(word)!.flags.primaryIpaPending,false);
    assert.equal(qa.get(word)!.flags.alternateVariantPending,false);
  }
  assert.equal(qa.get('can')!.flags.primaryIpaPending,false);
  assert.equal(qa.get('can')!.flags.examplePending,false);
  const entryById=new Map(catalog.entries.map(row=>[row.id,row]));
  assert.equal(report.componentCounts.coreContentReadyItems,catalog.items.filter(row=>
    Boolean(row.meaning.primaryZh && entryById.get(row.entryId)?.pronunciation?.displayIpa &&
      catalog.examples.some(example=>example.learningItemId===row.id))).length);
  assert.equal(report.componentCounts.sourcePending,0);
  assert.equal(report.componentCounts.onlyAlternateVariantPending,0);
});
