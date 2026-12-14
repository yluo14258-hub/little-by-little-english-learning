import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {validateContent} from '../lib/content/validate';
import {createContentRepository} from '../lib/content/repository';
import {phraseDraftContentRepository} from '../lib/content/phrase-draft';
import {learningContentRepository,reviewedGoldenContentRepository} from '../lib/content/local';
import type {LearningContentCatalog} from '../lib/content/types';

const root=process.cwd();
const load=(path:string)=>JSON.parse(readFileSync(join(root,path),'utf8'));
const base='data/learning-content/phrase-content-v1/';
const catalog=load(base+'catalog.json') as LearningContentCatalog;
const qa=load(base+'qa-report.json');
const list=load('data/learning-content/phrase-list-v1/phrase-list-v1.json').entries as Array<{
  order:number;phraseId:string;text:string;type:string;recommendedCEFR:string;reusesExistingEntry:boolean;
}>;
const golden=load('data/learning-content/pilot/golden-catalog.json') as LearningContentCatalog;

test('all 250 frozen phrase IDs produce a valid complete Content V1 draft',()=>{
  const run=spawnSync('python3',['scripts/produce-phrase-content.py','--check'],{cwd:root,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr||run.stdout);
  assert.deepEqual(validateContent(catalog),[]);
  assert.equal(catalog.entries.length,250);
  assert.equal(catalog.items.length,272);
  assert.equal(catalog.examples.length,272);
  assert.equal(qa.chineseMeanings,272);
  assert.equal(qa.componentComplete,250);
  assert.equal(qa.componentCompletePercent,100);
  assert.equal(qa.humanReviewPending,244);
  assert.equal(qa.finalAudit.itemsChecked,272);
  assert.equal(qa.finalAudit.fixedAcceptanceSamplePhrases,50);
  assert.equal(qa.finalAudit.documentedHumanApprovedPhrases,6);
  assert.deepEqual(qa.teachingIssuesPending,[]);
  assert.equal(qa.duplicateEntries,0);
  assert.equal(qa.dataLinkErrors,0);
  assert.equal(qa.senseExampleMismatches,0);
  assert.deepEqual([qa.sensePending,qa.chinesePending,qa.examplePending],[[],[],[]]);
  assert.equal(qa.duplicateIds,0);
  assert.deepEqual(new Set(catalog.entries.map(entry=>entry.id)),new Set(list.map(entry=>entry.phraseId)));
  assert.deepEqual(catalog.entries.filter(entry=>entry.status==='draft').length,244);
  assert.equal(catalog.items.filter(item=>item.status==='draft').length,266);
  assert.ok(catalog.entries.every(entry=>entry.kind==='phrase'));
});

test('Golden content is reused exactly and all new phrase drafts remain separate from learning pages',async()=>{
  const oldEntries=golden.entries.filter(entry=>entry.kind==='phrase');
  const oldIds=new Set(oldEntries.map(entry=>entry.id));
  const oldItems=golden.items.filter(item=>oldIds.has(item.entryId));
  const oldItemIds=new Set(oldItems.map(item=>item.id));
  const oldExamples=golden.examples.filter(example=>oldItemIds.has(example.learningItemId));
  const preserved=(records:Array<{id:string}>,current:Array<{id:string}>)=>{
    for(const row of records) assert.deepEqual(current.find(item=>item.id===row.id),row,row.id);
  };
  preserved(oldEntries,catalog.entries);
  preserved(oldItems,catalog.items);
  preserved(oldExamples,catalog.examples);
  const ids=new Set([...oldIds,...oldItemIds,...oldExamples.map(row=>row.id)]);
  preserved(golden.evidence.filter(row=>ids.has(row.target.id)),catalog.evidence);
  assert.equal(qa.goldenReusedEntries,6);
  assert.equal(qa.tatoebaAdoptedExamples,6);
  assert.equal(qa.projectAuthoredExamples,266);
  assert.equal(Object.values(qa.tatoebaCandidateReview as Record<string,number>).reduce((a,b)=>a+b,0),132);
  assert.equal(qa.tatoebaCandidateReview['sense-mismatch'],18);
  assert.equal((await phraseDraftContentRepository.listItems({kind:'phrase'})).length,272);
  const repositoryItems=await phraseDraftContentRepository.listItems({kind:'phrase'});
  assert.deepEqual(new Set(repositoryItems.map(record=>record.entry.id)),new Set(list.map(entry=>entry.phraseId)));
  assert.ok(repositoryItems.every(record=>record.examples.length===1&&record.examples[0].learningItemId===record.item.id));
  assert.equal((await reviewedGoldenContentRepository.listItems({kind:'phrase'})).length,6);
  assert.equal((await learningContentRepository.listItems({kind:'phrase'})).length,0);
  const newItem=await phraseDraftContentRepository.getItem('itm_look-at-main');
  assert.equal(newItem?.item.meaning.primaryZh,'看；看着（某人或某物）');
  assert.equal(newItem?.examples[0].english,'Please look at the map.');
});

test('final phrase content fixes are precise and do not promote drafts to reviewed',()=>{
  const entryByText=new Map(catalog.entries.map(entry=>[entry.text,entry]));
  const record=(text:string,sense='main')=>{
    const entry=entryByText.get(text)!;
    const item=catalog.items.find(value=>value.entryId===entry.id&&value.senseKey===sense)!;
    const example=catalog.examples.find(value=>value.learningItemId===item.id)!;
    return {entry,item,example};
  };
  assert.equal(record('take a shower').item.meaning.primaryZh,'淋浴；洗澡（淋浴）');
  assert.equal(record('take a shower').example.chinese,'我睡前会冲个澡。');
  assert.equal(record('there is').item.meaning.primaryZh,'有；存在');
  assert.equal(record('first name').example.chinese,'请在这个框里填写你的名。');
  assert.equal(record('in person').example.chinese,'你需要亲自签这张表。');
  assert.equal(record('look forward to').example.english,'I look forward to our meeting.');
  assert.equal(record('for example').example.english,'I eat fruit every day. For example, I often have an apple.');
  assert.equal(record('up to','maximum').example.english,'Tickets can cost up to ten pounds.');
  const usage=new Map((load(base+'item-usage.json').items as Array<{itemId:string;usageNoteZh:string}>).map(row=>[row.itemId,row.usageNoteZh]));
  assert.match(usage.get(record('there is').item.id)!,/不可数名词/);
  assert.match(usage.get(record('look forward to').item.id)!,/动词-ing/);
  for(const text of ['take off','pick up','take back','make up','work out'])
    assert.ok(catalog.items.filter(item=>item.entryId===entryByText.get(text)?.id).every(item=>usage.has(item.id)));
  assert.equal(catalog.entries.filter(entry=>entry.status==='reviewed').length,6);
  assert.equal(catalog.entries.filter(entry=>entry.status==='draft').length,244);
});

test('36 potential multi-sense phrases are adjudicated, with distinct examples for every produced sense',()=>{
  const rows=readFileSync(join(root,base+'sense-adjudications.tsv'),'utf8').trim().split('\n').slice(1);
  assert.equal(rows.length,36);
  assert.equal(qa.potentialMultiSenseReviewed,36);
  assert.equal(qa.splitMultiSensePhrases,22);
  assert.equal(qa.singleBasicSenseAfterReview,14);
  const countByEntry=new Map<string,number>();
  for(const item of catalog.items) countByEntry.set(item.entryId,(countByEntry.get(item.entryId)||0)+1);
  for(const row of rows){
    const [text,decision,count,reason]=row.split('\t');
    const entry=list.find(item=>item.text===text);
    assert.ok(entry && reason,`missing decision for ${text}`);
    assert.equal(countByEntry.get(entry.phraseId),Number(count));
    assert.equal(decision,Number(count)>1?'split-basic-senses':'one-basic-sense');
  }
  const takeOff=catalog.items.filter(item=>item.entryId==='ent_take-off');
  assert.deepEqual(takeOff.map(item=>item.meaning.primaryZh),['脱下（衣物等）','起飞']);
  assert.deepEqual(catalog.items.filter(item=>item.entryId==='ent_make-up-verb-phrase').map(item=>item.senseKey),['invent','reconcile']);
  const usage=load(base+'item-usage.json').items as Array<{itemId:string;usageNoteZh:string}>;
  assert.equal(usage.length,272);
  assert.equal(new Set(usage.map(item=>item.itemId)).size,272);
  assert.ok(usage.every(item=>item.usageNoteZh));
});

test('all 132 earlier Tatoeba pointers have explicit non-adoption decisions',()=>{
  const lines=readFileSync(join(root,base+'tatoeba-candidate-review.tsv'),'utf8').trim().split('\n').slice(1);
  assert.equal(lines.length,132);
  const expected=new Set<string>();
  const source=load('data/learning-content/phrase-list-v1/phrase-list-v1.json').entries as Array<{
    text:string;sourceEvidence:Array<{source:string;recordId?:string}>
  }>;
  for(const phrase of source) for(const evidence of phrase.sourceEvidence)
    if(evidence.source==='tatoeba') expected.add(`${phrase.text}:${evidence.recordId}`);
  assert.equal(expected.size,132);
  for(const line of lines){
    const [phrase,id,version,form,sense,decision,code,reason]=line.split('\t');
    assert.ok(expected.delete(`${phrase}:${id}`));
    assert.equal(version,'2026-09-26');
    assert.equal(form,'yes');
    assert.ok(['yes','no','not-used'].includes(sense));
    assert.equal(decision,'not-adopted');
    assert.ok(code&&reason);
  }
  assert.equal(expected.size,0);
  for(const text of ['on the right','used to','out of','a piece of'])
    assert.ok(lines.some(line=>line.startsWith(`${text}\t`)&&line.includes('\tsense-mismatch\t')),text);
});

test('the four sample corrections and source boundaries are explicit',()=>{
  const phrase=(text:string)=>list.find(item=>item.text===text)!;
  const meaning=(text:string)=>catalog.items.find(item=>item.entryId===phrase(text).phraseId)!.meaning.primaryZh;
  assert.equal(meaning('look at'),'看；看着（某人或某物）');
  assert.equal(meaning('first name'),'名（不包括姓）');
  assert.equal(meaning('be late for'),'……迟到');
  assert.equal(meaning('out of order'),'（设备）坏了；无法使用');
  assert.equal(phrase('out of order').type,'collocation');
  assert.equal(catalog.examples.find(example=>example.learningItemId==='itm_out-of-order-main')?.english,'The lift is out of order.');
  const frozenCore=load('data/learning-content/core-word-selection-v1/core-word-list-v1.json').entries as Array<{entryId:string}>;
  const coreIds=new Set(frozenCore.map(item=>item.entryId));
  assert.ok(catalog.entries.every(entry=>!coreIds.has(entry.id)));
  const newIds=new Set<string>([
    ...catalog.entries.filter(entry=>entry.status==='draft').map(entry=>entry.id),
    ...catalog.items.filter(item=>item.status==='draft').map(item=>item.id),
    ...catalog.examples.filter(example=>example.status==='draft').map(example=>example.id),
  ]);
  for(const batch of ['batch-1','batch-2','batch-3']){
    const previous=load(`data/learning-content/${batch}/catalog.json`) as LearningContentCatalog;
    for(const record of [...previous.entries,...previous.items,...previous.examples])
      assert.equal(newIds.has(record.id),false,`${batch}: ${record.id} collides with phrase draft`);
  }
  assert.ok(catalog.entries.filter(entry=>entry.status==='draft').every(entry=>entry.pronunciation===undefined));
  assert.equal(qa.sourceLimitations.projectEditorialCEFRLevels,244);
  assert.equal(qa.sourceLimitations.newPhrasesWithoutWholePhraseIPA,244);
  assert.ok(catalog.examples.filter(example=>example.status==='draft').every(example=>example.origin.source==='project'));
});

test('fixed 50 phrase review spans the course, types, Golden, draft and multiple senses',()=>{
  const markdown=readFileSync(join(root,base+'sample-review.md'),'utf8');
  const lines=markdown.split('\n').filter(line=>/^\| \d+ \|/.test(line));
  assert.equal(lines.length,50);
  const positions=lines.map(line=>Number(line.match(/^\| (\d+) \|/)?.[1]));
  assert.ok(positions.some(position=>position<=25));
  assert.ok(positions.some(position=>position>100&&position<=150));
  assert.ok(positions.some(position=>position>=225));
  for(const text of ['look at','first name','be late for','out of order','ice cream','bus stop','credit card','next to','have to','post office','take off'])
    assert.ok(lines.some(line=>line.includes(`| ${text} |`)),text);
  const takeOff=lines.find(line=>line.includes('| take off |'))!;
  assert.match(takeOff,/脱下/);
  assert.match(takeOff,/起飞/);
  for(const type of ['phrasal-verb','prepositional-verb','preposition','adverbial','collocation','grammar','conjunction','compound-noun'])
    assert.ok(lines.some(line=>line.includes(` / ${type} |`)),type);
  assert.ok(lines.some(line=>line.includes('tatoeba / reviewed')));
  assert.ok(lines.some(line=>line.includes('project / draft')));
});
