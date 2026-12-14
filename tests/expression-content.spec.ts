import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {validateContent} from '../lib/content/validate';
import {expressionDraftContentRepository} from '../lib/content/expression-draft';
import {learningContentRepository, reviewedGoldenContentRepository} from '../lib/content/local';
import type {LearningContentCatalog} from '../lib/content/types';

const root=process.cwd();
const load=(path:string)=>JSON.parse(readFileSync(join(root,path),'utf8'));
const base='data/learning-content/expression-content-v1/';
const catalog=load(base+'catalog.json') as LearningContentCatalog;
const list=load('data/learning-content/expression-list-v1/expression-list-v1.json').entries as Array<{
  order:number; expressionId:string; text:string; scene:string; recommendedCEFR:string; reusesExistingEntry:boolean;
}>;
const golden=load('data/learning-content/pilot/golden-catalog.json') as LearningContentCatalog;
const usage=load(base+'usage-notes.json').items as Array<{
  itemId:string; expressionId:string; scene:string; situationZh:string; communicativePurposeZh:string;
  politeness:string; toneNoteZh?:string; commonResponse?:{english:string;chinese:string;source:string};
}>;
const qa=load(base+'qa-report.json');

test('all 150 frozen expressions produce complete, reproducible Content V1 drafts',()=>{
  const run=spawnSync('python3',['scripts/produce-expression-content.py','--check'],{cwd:root,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr||run.stdout);
  assert.deepEqual(validateContent(catalog),[]);
  assert.deepEqual(catalog.entries.map(entry=>entry.id),list.map(entry=>entry.expressionId));
  assert.deepEqual(list.map(entry=>entry.order),Array.from({length:150},(_,i)=>i+1));
  assert.equal(catalog.entries.length,150);
  assert.equal(catalog.items.length,151);
  assert.equal(catalog.examples.length,151);
  assert.equal(qa.contentComplete,150);
  assert.equal(qa.contentCompletePercent,100);
  assert.equal(qa.scenesComplete,150);
  assert.equal(qa.toneMetadataCompleteItems,151);
  assert.equal(qa.humanReviewPendingEntries,149);
  assert.equal(qa.completeLearningItems,151);
  assert.equal(qa.multiSenseExpressions,1);
  assert.equal(qa.confirmedIssuesRepairedThisPass,8);
  assert.deepEqual(qa.unresolvedTeachingIssues,[]);
  assert.deepEqual(qa.status.entries,{reviewed:1,draft:149});
  assert.deepEqual(qa.status.learningItems,{reviewed:1,draft:150});
  assert.deepEqual(qa.status.examples,{reviewed:1,draft:150});
  for(const entry of catalog.entries){
    const items=catalog.items.filter(item=>item.entryId===entry.id);
    assert.equal(items.length,entry.text==='Excuse me.'?2:1,entry.text);
    for(const item of items){
      assert.ok(item.meaning.primaryZh,item.id);
      const examples=catalog.examples.filter(example=>example.learningItemId===item.id);
      assert.equal(examples.length,1,item.id);
      assert.ok(examples[0].english&&examples[0].chinese,item.id);
      assert.ok(usage.some(note=>note.itemId===item.id&&note.scene&&note.situationZh&&note.communicativePurposeZh&&note.politeness),item.id);
    }
  }
});

test('the reviewed Golden expression and all its provenance remain byte-equivalent data',()=>{
  const oldEntries=golden.entries.filter(entry=>entry.kind==='expression');
  const entryIds=new Set(oldEntries.map(entry=>entry.id));
  const oldItems=golden.items.filter(item=>entryIds.has(item.entryId));
  const itemIds=new Set(oldItems.map(item=>item.id));
  const oldExamples=golden.examples.filter(example=>itemIds.has(example.learningItemId));
  const IDs=new Set([...entryIds,...itemIds,...oldExamples.map(example=>example.id)]);
  for(const [previous,current] of [
    [oldEntries,catalog.entries], [oldItems,catalog.items], [oldExamples,catalog.examples],
    [golden.evidence.filter(row=>IDs.has(row.target.id)),catalog.evidence],
  ] as const){
    for(const row of previous) assert.deepEqual(current.find(item=>item.id===row.id),row,row.id);
  }
  assert.equal(oldEntries.length,1);
  assert.equal(catalog.entries.filter(entry=>entry.status==='reviewed').length,1);
  assert.equal(catalog.entries.filter(entry=>entry.status==='draft').length,149);
  assert.equal(catalog.items.filter(item=>item.status==='draft').length,150);
  assert.equal(catalog.examples.filter(example=>example.origin.source==='project').length,150);
  assert.equal(catalog.examples.filter(example=>example.origin.source==='tatoeba').length,1);
  assert.ok(catalog.entries.filter(entry=>entry.status==='draft').every(entry=>entry.pronunciation===undefined));
});

test('the draft repository reads all items without publishing them to learning pages',async()=>{
  const records=await expressionDraftContentRepository.listItems({kind:'expression'});
  assert.equal(records.length,151);
  assert.deepEqual(new Set(records.map(record=>record.entry.id)),new Set(list.map(entry=>entry.expressionId)));
  assert.ok(records.every(record=>record.examples.length===1&&record.examples[0].learningItemId===record.item.id));
  assert.equal((await reviewedGoldenContentRepository.listItems({kind:'expression'})).length,1);
  assert.equal((await learningContentRepository.listItems({kind:'expression'})).length,0);
  assert.equal((await expressionDraftContentRepository.listItems({kind:'expression',cefrLevel:'A1'})).length>0,true);
  assert.equal((await expressionDraftContentRepository.listItems({kind:'expression',cefrLevel:'A2'})).length>0,true);
});

test('the four editorial boundary cases and the distinct Excuse me functions are preserved',()=>{
  const get=(text:string)=>{
    const entry=catalog.entries.find(value=>value.text===text)!;
    const item=catalog.items.find(value=>value.entryId===entry.id)!;
    const example=catalog.examples.find(value=>value.learningItemId===item.id)!;
    const note=usage.find(value=>value.itemId===item.id)!;
    return {entry,item,example,note};
  };
  assert.equal(get('Maybe another time.').item.meaning.primaryZh,'改天吧。');
  assert.match(get('Maybe another time.').note.toneNoteZh!,/不承诺/);
  assert.equal(get('What do you mean?').item.meaning.primaryZh,'你是什么意思？');
  assert.match(get('What do you mean?').note.toneNoteZh!,/质疑/);
  assert.match(get('Does this come with a guarantee?').note.toneNoteZh!,/具体/);
  assert.equal(get('What time shall we meet?').item.cefrLevel,'A1');
  assert.match(get('What time shall we meet?').note.toneNoteZh!,/编辑建议/);
  const excuse=catalog.items.filter(item=>item.entryId===get('Excuse me.').entry.id);
  assert.deepEqual(excuse.map(item=>item.senseKey),['attention','passing']);
  assert.deepEqual(excuse.map(item=>item.meaning.primaryZh),['打扰一下。','借过一下。']);
});

test('I3 corrections keep examples, Chinese and usage intent aligned',()=>{
  const get=(text:string)=>{
    const entry=catalog.entries.find(value=>value.text===text)!;
    const item=catalog.items.find(value=>value.entryId===entry.id)!;
    const example=catalog.examples.find(value=>value.learningItemId===item.id)!;
    const note=usage.find(value=>value.itemId===item.id)!;
    return {entry,item,example,note};
  };
  assert.deepEqual([get('Could you show me?').example.english,get('Could you show me?').example.chinese],[
    "Could you show me? I've never used this machine before.",
    '你能示范给我看看吗？我以前没用过这台机器。',
  ]);
  assert.deepEqual([get('Could I have this to take away?').example.english,get('Could I have this to take away?').example.chinese],[
    "Could I have this to take away? I'm in a hurry.",
    '这个可以打包带走吗？我赶时间。',
  ]);
  assert.match(get('Could I have this to take away?').note.situationZh,/点餐/);
  assert.equal(get('Could I have a receipt, please?').item.meaning.primaryZh,'可以给我一张收据吗？');
  assert.equal(get('Can I have the bill, please?').item.meaning.primaryZh,'可以给我账单吗？');
  assert.equal(get('Can I order now?').note.communicativePurposeZh,'询问现在是否可以点餐');
  assert.deepEqual([get('Does this contain nuts?').example.english,get('Does this contain nuts?').example.chinese],[
    'Does this contain nuts? I have a nut allergy.',
    '这道菜含坚果吗？我对坚果过敏。',
  ]);
  assert.match(get('Does this come with a guarantee?').example.english,/washing machine/);
  assert.match(get('What time shall we meet?').example.english,/finish work at five/);
  assert.equal(get('What time shall we meet?').note.commonResponse?.english,"Let's meet at six.");
});

test('new IDs do not collide with frozen Core/Phrase content, and fixed 50 sample spans the course',()=>{
  const newIds=new Set([
    ...catalog.entries.filter(entry=>entry.status==='draft').map(entry=>entry.id),
    ...catalog.items.filter(item=>item.status==='draft').map(item=>item.id),
    ...catalog.examples.filter(example=>example.status==='draft').map(example=>example.id),
  ]);
  for(const path of ['data/learning-content/phrase-content-v1/catalog.json',
    'data/learning-content/batch-1/catalog.json','data/learning-content/batch-2/catalog.json',
    'data/learning-content/batch-3/catalog.json']){
    const previous=load(path) as LearningContentCatalog;
    for(const record of [...previous.entries,...previous.items,...previous.examples])
      assert.equal(newIds.has(record.id),false,`${path}: ${record.id}`);
  }
  const sample=readFileSync(join(root,base+'sample-review.md'),'utf8');
  const rows=sample.split('\n').filter(row=>/^\| \d+ \|/.test(row));
  assert.equal(rows.length,50);
  const positions=rows.map(row=>Number(row.match(/^\| (\d+) \|/)?.[1]));
  assert.ok(positions.some(value=>value<=20));
  assert.ok(positions.some(value=>value>60&&value<100));
  assert.ok(positions.some(value=>value>=130));
  const selected=list.filter(entry=>rows.some(row=>row.includes(`| ${entry.text} |`)));
  assert.deepEqual(new Set(selected.map(entry=>entry.scene)),new Set(list.map(entry=>entry.scene)));
  assert.deepEqual(new Set(selected.map(entry=>entry.recommendedCEFR)),new Set(['A1','A2']));
  for(const text of ['Good morning.','Excuse me.','Maybe another time.','What do you mean?',
    'Does this come with a guarantee?','What time shall we meet?'])
    assert.ok(rows.some(row=>row.includes(`| ${text} |`)),text);
  assert.ok(rows.some(row=>row.includes('Tatoeba / reviewed Golden')));
  assert.ok(rows.some(row=>row.includes('project / draft')));
});
