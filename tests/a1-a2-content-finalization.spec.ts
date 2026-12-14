import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createContentRepository} from '../lib/content/repository';
import {validateContent} from '../lib/content/validate';
import {learningContentRepository} from '../lib/content/local';
import type {LearningContentCatalog} from '../lib/content/types';

const root=process.cwd();
const json=(path:string)=>JSON.parse(readFileSync(join(root,path),'utf8'));
const batch=(n:number)=>json(`data/learning-content/batch-${n}/catalog.json`) as LearningContentCatalog;
const phrase=json('data/learning-content/phrase-content-v1/catalog.json') as LearningContentCatalog;
const expression=json('data/learning-content/expression-content-v1/catalog.json') as LearningContentCatalog;
const categories={
  coreWords:{...batch(1),entries:[...batch(1).entries,...batch(2).entries,...batch(3).entries],
    items:[...batch(1).items,...batch(2).items,...batch(3).items],
    examples:[...batch(1).examples,...batch(2).examples,...batch(3).examples],
    evidence:[...batch(1).evidence,...batch(2).evidence,...batch(3).evidence]},
  phrases:phrase,expressions:expression,
};
const combined:LearningContentCatalog={
  schemaVersion:1,contentVersion:'a1-a2-formal-content-v1-final',
  entries:Object.values(categories).flatMap(catalog=>catalog.entries),
  items:Object.values(categories).flatMap(catalog=>catalog.items),
  examples:Object.values(categories).flatMap(catalog=>catalog.examples),
  evidence:Object.values(categories).flatMap(catalog=>catalog.evidence),
};

test('unified A1–A2 QA artifacts are reproducible from the frozen catalogs',()=>{
  const run=spawnSync('python3',['scripts/finalize-a1-a2-content.py','--check'],{cwd:root,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr||run.stdout);
  const report=json('data/learning-content/a1-a2-v1-finalization/unified-qa-report.json');
  assert.deepEqual(report.expectedCountsVerified,{coreWords:true,phrases:true,expressions:true,combined:true});
  assert.deepEqual(report.totals,{entries:2481,learningItems:2688,examples:2688,sourceEvidenceRecords:12489});
  assert.equal(report.structuralIntegrity.globalDuplicateIds,0);
  assert.deepEqual(report.structuralIntegrity.withinCatalogDuplicates,[]);
  assert.deepEqual(report.structuralIntegrity.danglingReferences,[]);
  assert.deepEqual(report.structuralIntegrity.sourceConflicts,[]);
  assert.deepEqual(report.structuralIntegrity.unexplainedCrossKindOverlaps,[]);
  assert.equal(report.contentChecks.completeLearningItems,2688);
  assert.equal(report.contentChecks.itemsWithoutExample,0);
});

test('all three frozen catalogs validate and are readable through the existing repository adapter',async()=>{
  assert.deepEqual(validateContent(combined),[]);
  const repository=createContentRepository(combined,{includeUnpublished:true});
  const all=await repository.listItems();
  assert.equal(all.length,2688);
  for(const [kind,count] of [['word',2265],['phrase',272],['expression',151]] as const){
    assert.equal((await repository.listItems({kind})).length,count,kind);
    assert.ok((await repository.listItems({kind,cefrLevel:'A1'})).length>0,`${kind} A1`);
    assert.ok((await repository.listItems({kind,cefrLevel:'A2'})).length>0,`${kind} A2`);
  }
  const expected:[string,string,string][]=[
    ['itm_hello-greeting','hello','She said hello to her neighbour.'],
    ['itm_take-away-food','take away',''],
    ['itm_expr-hello-main','Hello.','Hello. Is this seat free?'],
  ];
  for(const [id,entryText,exampleText] of expected){
    const record=await repository.getItem(id);
    assert.ok(record,id);
    assert.equal(record.entry.text,entryText,id);
    assert.ok(record.item.meaning.primaryZh,id);
    assert.equal(record.examples.length,1,id);
    assert.ok(record.examples[0].english&&record.examples[0].chinese,id);
    if(exampleText) assert.equal(record.examples[0].english,exampleText,id);
  }
  assert.equal((await repository.getItem('itm_core-wake-noun')),undefined);
  assert.equal((await repository.listItems({kind:'word'})).filter(record=>record.entry.id==='ent_wake').length,0);
});

test('audit access does not expand the live published learning repository',async()=>{
  const live=await learningContentRepository.listItems();
  assert.equal(live.length,1);
  assert.ok(live.every(record=>record.entry.status==='published'&&record.item.status==='published'));
  assert.equal((await learningContentRepository.listItems({kind:'phrase'})).length,0);
  assert.equal((await learningContentRepository.listItems({kind:'expression'})).length,0);
});

test('fixed cross-type sample documents intentional overlap and frozen distinctions',()=>{
  const links=json('data/learning-content/a1-a2-v1-finalization/cross-type-link-qa.json');
  const sample=json('data/learning-content/a1-a2-v1-finalization/cross-type-sample.json');
  assert.equal(sample.groups.length,4);
  assert.equal(links.crossTypeSampleGroups,4);
  assert.deepEqual(links.makeUpIds.sort(),['ent_make-up','ent_make-up-verb-phrase']);
  assert.deepEqual(links.intentionalDistinctUnitOverlaps[0].records.map((row:{id:string})=>row.id).sort(),
    ['ent_expr-hello','ent_hello']);
  assert.equal(links.entryWithoutLearningItem.coreWords.length,6);
  assert.ok(sample.groups.every((group:{records:Array<{learningItems:Array<{examples:unknown[]}>}>})=>
    group.records.every(record=>record.learningItems.every(item=>item.examples.length===1))));
});
