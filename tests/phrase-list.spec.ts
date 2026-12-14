import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createContentRepository} from '../lib/content/repository';
import {validateContent} from '../lib/content/validate';
import type {LearningContentCatalog} from '../lib/content/types';

const root=process.cwd();
const load=(path:string)=>JSON.parse(readFileSync(join(root,path),'utf8'));
const base='data/learning-content/phrase-list-v1/';
const list=load(base+'phrase-list-v1.json');
const audit=load(base+'candidate-audit.json');
const qa=load(base+'qa-report.json');
const entries=list.entries as Array<{
  order:number;phraseId:string;text:string;normalizedText:string;recommendedCEFR:string;
  type:string;domains:string[];primaryTeachingUseZh:string;selectionReasonZh:string;
  reusesExistingEntry:boolean;sourceEvidence:Array<{source:string;recordId?:string;scope?:string}>;
  reviewStatus:string;orderingBand:number;cefrBasis:string;
}>;

test('A1–A2 Phrase List V1 is reproducible, exactly 250 distinct stable units',()=>{
  const run=spawnSync('python3',['scripts/finalize-phrase-list.py','--check'],{cwd:root,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr||run.stdout);
  assert.equal(list.selectionStatus,'locked-v1');
  assert.equal(entries.length,250);
  assert.deepEqual(entries.map(row=>row.order),Array.from({length:250},(_,i)=>i+1));
  assert.equal(new Set(entries.map(row=>row.phraseId)).size,250);
  assert.equal(new Set(entries.map(row=>row.normalizedText)).size,250);
  assert.ok(entries.every(row=>row.text===row.normalizedText && row.text.includes(' ')));
  assert.ok(entries.every(row=>['A1','A2'].includes(row.recommendedCEFR)));
  assert.ok(entries.every(row=>row.primaryTeachingUseZh && row.selectionReasonZh && row.reviewStatus==='project-editorial-reviewed'));
  assert.ok(entries.every(row=>row.orderingBand>=1 && row.orderingBand<=4));
  assert.ok(entries.slice(0,8).every(row=>row.recommendedCEFR==='A1'));
  assert.ok(entries.slice(8,40).some(row=>row.recommendedCEFR==='A2'));
  assert.deepEqual(qa.cefr,{A1:73,A2:177});
  assert.equal(qa.duplicatePhrase,0);
  assert.equal(qa.duplicateId,0);
  assert.equal(qa.coreWordCollisions,0);
  assert.equal(audit.initialCandidates,296);
  assert.equal(audit.deduplicatedCandidates,293);
  assert.equal(audit.selected,250);
  assert.equal(audit.excluded.length,46);
  for(const variant of ['looks after','looked after','looking after']) assert.ok(!entries.some(row=>row.text===variant));
  assert.equal(entries.find(row=>row.text==='make up')?.phraseId,'ent_make-up-verb-phrase');
});

test('six reviewed Golden phrases and their IDs are reused; core words and Repository remain intact',async()=>{
  const golden=load('data/learning-content/pilot/golden-catalog.json') as LearningContentCatalog;
  const goldenPhrases=golden.entries.filter(row=>row.kind==='phrase');
  assert.equal(validateContent(golden).length,0);
  assert.equal(goldenPhrases.length,6);
  for(const old of goldenPhrases){
    const current=entries.find(row=>row.text===old.normalizedText);
    assert.equal(current?.phraseId,old.id);
    assert.equal(current?.reusesExistingEntry,true);
    assert.equal(current?.cefrBasis,'cefr-j-1.6');
    assert.ok(current?.sourceEvidence.some(evidence=>evidence.source==='golden'));
    assert.ok(current?.sourceEvidence.some(evidence=>evidence.source==='cefr-j'));
  }
  const repo=createContentRepository(golden,{includeReviewed:true});
  assert.equal((await repo.listItems({kind:'phrase'})).length,6);
  const core=load('data/learning-content/core-word-selection-v1/core-word-list-v1.json').entries as Array<{entryId:string;word:string}>;
  const ids=new Set(core.map(row=>row.entryId));
  assert.ok(entries.every(row=>!ids.has(row.phraseId)));
  assert.ok(!entries.some(row=>row.text==='make-up'));
  assert.equal(qa.reusedExistingEntry,6);
  assert.equal(qa.newPhraseEntryIdsReserved,244);
});

test('sources remain scoped: no word frequency is presented as phrase frequency or approved teaching content',()=>{
  assert.equal(qa.explicitCEFRJAndGoldenPhraseEvidence,6);
  assert.equal(qa.projectEditorialLevelJudgments,244);
  assert.equal(qa.tatoebaUnreviewedSurfaceOccurrences,132);
  assert.ok(entries.flatMap(row=>row.sourceEvidence).filter(evidence=>evidence.source==='tatoeba')
    .every(evidence=>evidence.scope==='unreviewed-surface-occurrence-only'));
  const pool=load('data/learning-content/core-word-selection-v1/example-candidate-pool-v1.json').entries as Array<{englishSentenceId:string;english:string}>;
  const sourceSentences=new Map(pool.map(row=>[row.englishSentenceId,row.english]));
  for(const entry of entries){
    for(const evidence of entry.sourceEvidence.filter(item=>item.source==='tatoeba')){
      const sentence=sourceSentences.get(evidence.recordId!);
      assert.ok(sentence,`${entry.text}: missing Tatoeba source ID`);
      const exactForm=new RegExp(`(^|[^A-Za-z])${entry.text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/ /g,'\\s+')}($|[^A-Za-z])`,'i');
      assert.match(sentence!,exactForm,`${entry.text}: source lacks the selected phrase form`);
    }
  }
  assert.ok(!entries.some(row=>Object.hasOwn(row,'meaning')||Object.hasOwn(row,'examples')||Object.hasOwn(row,'ipa')));
  assert.match(qa.sourceLimitation,/NGSL.*word ranks.*never used as phrase frequencies/);
});

test('fixed review covers levels, types, Golden, new units, and each course section',()=>{
  const markdown=readFileSync(join(root,base+'sample-review.md'),'utf8');
  const lines=markdown.split('\n').filter(line=>/^\| \d+ \|/.test(line));
  assert.equal(lines.length,40);
  for(const phrase of ['get up','ice cream','next to','have to','take off','customer service'])
    assert.ok(lines.some(line=>line.includes(`| ${phrase} |`)),phrase);
  const positions=lines.map(line=>Number(line.match(/^\| (\d+) \|/)?.[1]));
  assert.ok(positions.some(position=>position<=25));
  assert.ok(positions.some(position=>position>100 && position<=150));
  assert.ok(positions.some(position=>position>=225));
  assert.ok(lines.some(line=>line.includes('| A1 |')) && lines.some(line=>line.includes('| A2 |')));
  for(const type of ['phrasal-verb','preposition','collocation','compound-noun'])
    assert.ok(lines.some(line=>line.includes(`| ${type} |`)),type);
});
