import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createContentRepository} from '../lib/content/repository';
import {learningContentRepository} from '../lib/content/local';
import type {LearningContentCatalog} from '../lib/content/types';

const root=process.cwd();
const load=(path:string)=>JSON.parse(readFileSync(join(root,path),'utf8'));
const base='data/learning-content/expression-list-v1/';
const list=load(base+'expression-list-v1.json');
const qa=load(base+'qa-report.json');
const audit=load(base+'candidate-audit.json');
const entries=list.entries as Array<{
  order:number;expressionId:string;text:string;standardSpelling:string;normalizedText:string;
  recommendedCEFR:string;cefrBasis:string;scene:string;primaryCommunicativePurposeZh:string;
  usageSummaryZh:string;politeness:string;variants:string[];sourceEvidence:Array<{
    source:string;recordId?:string;scope?:string
  }>;
  reusesExistingEntry:boolean;existingEntryId:string|null;reviewStatus:string;
}>;

test('150 everyday-expression selections are reproducible, ordered and distinct',()=>{
  const run=spawnSync('python3',['scripts/finalize-expression-list.py','--check'],{cwd:root,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr||run.stdout);
  assert.equal(list.selectionStatus,'locked-v1');
  assert.equal(list.contentKind,'expression');
  assert.equal(entries.length,150);
  assert.deepEqual(entries.map(row=>row.order),Array.from({length:150},(_,i)=>i+1));
  assert.equal(new Set(entries.map(row=>row.expressionId)).size,150);
  assert.equal(new Set(entries.map(row=>row.normalizedText)).size,150);
  assert.ok(entries.every(row=>['A1','A2'].includes(row.recommendedCEFR)));
  assert.ok(entries.every(row=>row.standardSpelling===row.text && row.primaryCommunicativePurposeZh && row.usageSummaryZh));
  assert.ok(entries.every(row=>row.reviewStatus.includes('human-list-acceptance-pending')));
  assert.deepEqual(qa.cefr,{A1:70,A2:80});
  assert.equal(Object.values(qa.scenes as Record<string,number>).reduce((sum,count)=>sum+count,0),150);
  assert.equal(Object.keys(qa.scenes).length,10);
  assert.equal(qa.humanListAcceptancePending,150);
  assert.equal(qa.duplicateExpression,0);
  assert.equal(qa.duplicateId,0);
  assert.ok(entries.slice(0,20).some(row=>row.text==='I don\'t understand.'));
  assert.ok(entries.slice(0,20).some(row=>row.text==='Could you speak more slowly?'));
});

test('candidate decisions merge form variants but retain a real politeness contrast',()=>{
  const rows=readFileSync(join(root,base+'candidate-review.tsv'),'utf8').trim().split('\n');
  assert.equal(rows.length-1,180);
  assert.equal(audit.initialCandidates,180);
  assert.equal(audit.mergedEquivalentVariants,5);
  assert.equal(audit.deduplicatedCandidates,175);
  assert.equal(audit.selected,150);
  assert.equal(audit.excludedAfterDeduplication,25);
  assert.equal(audit.allRejectedOrMerged.length,30);
  assert.equal(audit.retainedPragmaticContrast.length,1);
  const direct=entries.find(row=>row.text==='Can you help me?');
  const polite=entries.find(row=>row.text==='Could you help me, please?');
  assert.ok(direct && polite && direct.politeness!==polite.politeness);
  assert.ok(entries.find(row=>row.text==="I'm sorry.")?.variants.includes('I am sorry.'));
  assert.ok(entries.find(row=>row.text==='Where is the nearest station?')?.variants.includes("Where's the nearest station?"));
  assert.ok(!entries.some(row=>row.text==='I have a red apple.'));
  assert.ok(!entries.some(row=>row.text==='Keep in touch.'));
  assert.ok(entries.find(row=>row.text==='How do I get there?')?.normalizedText.endsWith('?'));
});

test('Golden expression is reused and new IDs do not collide with words, phrases or Repository',async()=>{
  const golden=load('data/learning-content/pilot/golden-catalog.json') as LearningContentCatalog;
  const old=golden.entries.find(row=>row.kind==='expression')!;
  const current=entries.find(row=>row.text==='Good morning.')!;
  assert.equal(current.expressionId,old.id);
  assert.equal(current.normalizedText,old.normalizedText);
  assert.equal(current.cefrBasis,'cefr-j-1.6');
  assert.ok(current.sourceEvidence.some(row=>row.source==='golden'));
  assert.ok(current.sourceEvidence.some(row=>row.source==='cefr-j' && row.recordId==='2961'));
  assert.equal(qa.goldenReused,1);
  assert.equal(qa.newEntryIdsReserved,149);
  assert.equal(qa.projectEditorialLevelJudgements,149);
  const goldenRepo=createContentRepository(golden,{includeReviewed:true});
  assert.equal((await goldenRepo.listItems({kind:'expression'})).length,1);
  assert.equal((await learningContentRepository.listItems({kind:'expression'})).length,0);
  const core=load('data/learning-content/core-word-selection-v1/core-word-list-v1.json').entries as Array<{entryId:string}>;
  const phrases=load('data/learning-content/phrase-list-v1/phrase-list-v1.json').entries as Array<{phraseId:string;text:string}>;
  const occupied=new Set([...core.map(row=>row.entryId),...phrases.map(row=>row.phraseId)]);
  const phraseTexts=new Set(phrases.map(row=>row.text));
  assert.ok(entries.every(row=>!occupied.has(row.expressionId)));
  assert.ok(entries.every(row=>!phraseTexts.has(row.normalizedText.replace(/[.!?]$/,''))));
  assert.ok(entries.filter(row=>!row.reusesExistingEntry).every(row=>row.expressionId.startsWith('ent_expr-')));
  assert.equal(qa.phraseOverlapOrConflict,0);
  assert.equal(qa.coreWordIdConflicts,0);
});

test('Tatoeba pointers attest exact utterance only, never level or frequency',()=>{
  const pool=load('data/learning-content/core-word-selection-v1/example-candidate-pool-v1.json').entries as Array<{
    englishSentenceId:string;english:string
  }>;
  const source=new Map(pool.map(row=>[row.englishSentenceId,row.english]));
  const key=(text:string)=>text.trim().toLowerCase().replace(/[.!?]+$/,'');
  const pointers=entries.flatMap(row=>row.sourceEvidence.filter(ev=>ev.source==='tatoeba').map(ev=>({entry:row,evidence:ev})));
  assert.equal(pointers.length,7);
  assert.equal(qa.tatoebaExactUtterancePointers,7);
  assert.equal(qa.cefrJExpressionEvidence,1);
  assert.equal(qa.explicitExistingSourceEvidence,8);
  for(const {entry,evidence} of pointers){
    assert.equal(evidence.scope,'unreviewed-exact-utterance-occurrence-only');
    assert.equal(key(source.get(evidence.recordId!)!),key(entry.text));
  }
  assert.match(qa.sourceLimitation,/No independent expression frequency rank/);
  assert.ok(entries.every(row=>!Object.hasOwn(row,'meaning')&&!Object.hasOwn(row,'examples')&&!Object.hasOwn(row,'ipa')));
});

test('fixed 40-expression acceptance sample spans course and every scene',()=>{
  const markdown=readFileSync(join(root,base+'sample-review.md'),'utf8');
  const lines=markdown.split('\n').filter(line=>/^\| \d+ \|/.test(line));
  assert.equal(lines.length,40);
  const positions=lines.map(line=>Number(line.match(/^\| (\d+) \|/)?.[1]));
  assert.ok(positions.some(position=>position<=20));
  assert.ok(positions.some(position=>position>65&&position<90));
  assert.ok(positions.some(position=>position>=135));
  const scenes=new Set(positions.map(position=>entries[position-1].scene));
  assert.equal(scenes.size,10);
  for(const text of ['Good morning.','Could you help me, please?','How much is this?','Can I have the bill, please?','Where is the nearest station?'])
    assert.ok(lines.some(line=>line.includes(`| ${text} |`)),text);
  assert.ok(lines.every(line=>line.includes('待确认')));
});
