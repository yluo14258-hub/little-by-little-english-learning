import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {validateContent} from '../lib/content/validate';
import {createContentRepository} from '../lib/content/repository';

const root=process.cwd();
const json=(path:string)=>JSON.parse(readFileSync(join(root,path),'utf8'));
const base='data/learning-content/core-word-finalization-v1/';
const qa=json(base+'final-qa.json');
const exceptions=json(base+'final-exceptions.json');
const report=json(base+'final-adjudication-report.json');
const sample=json(base+'fixed-80-review.json');

test('final audit is reproducible and partitions all 2081 frozen words',()=>{
  const run=spawnSync('python3',['scripts/finalize-core-words.py','--check'],{cwd:root,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  assert.equal(qa.coreWords,2081);
  assert.equal(Object.values(qa.finalStatusCounts as Record<string,number>).reduce((a,b)=>a+b,0),2081);
  assert.deepEqual(qa.finalStatusCounts,{
    complete:2009,completeWithSourceLimitation:61,unresolvedEditorial:10,editoriallyExcludedFromV1:1
  });
  assert.equal(qa.content.formalEntries,2081);
  assert.equal(qa.content.displayIpaEntries,2020);
  assert.equal(qa.content.learningItems,2265);
  assert.equal(qa.content.examples,2265);
  assert.equal(qa.focusedExampleScan.scanned,2265);
  for (const key of ['targetFormMisses','traditionalCharacterHits','knownLiteralCalqueHits','emptyTexts']) {
    assert.deepEqual(qa.focusedExampleScan[key],[],key);
  }
  assert.ok(Object.values(qa.integrity.duplicates as Record<string,number>).every(value=>value===0));
  assert.equal(qa.integrity.sourceConflicts,0);
  assert.equal(qa.integrity.stableIdConflicts,0);
});

test('only real source gaps and editorial decisions remain in final exceptions',()=>{
  assert.deepEqual(exceptions.counts,{sourceLimitation:61,editorialUnresolved:10,editoriallyExcludedFromV1:1});
  const source=json('data/learning-content/core-word-selection-v1/core-source-evidence-v1.json');
  const byId=new Map((source.entries as Array<{entryId:string;britfone:Array<{matchedForm:string}>}>).map(row=>[row.entryId,row]));
  for (const row of exceptions.sourceLimitation as Array<{entryId:string;word:string}>) {
    assert.equal(byId.get(row.entryId)!.britfone.some(record=>record.matchedForm.toLowerCase()===row.word.toLowerCase()),false,row.word);
  }
  assert.deepEqual((exceptions.editorialUnresolved as Array<{word:string}>).map(row=>row.word),
    ['bank','close','contact','dig','float','pardon','right','spread','underline','use']);
  assert.equal(exceptions.editoriallyExcludedFromV1[0].word,'wake');
  assert.equal(report.changeCounts.displayIpaFilled,34);
  assert.equal(report.changeCounts.englishExampleCorrected,2);
  assert.equal(report.changeCounts.chineseExampleCorrected,3);
  for (const kind of ['entries','items','examples']) assert.deepEqual(report.changes[kind].removedIds,[]);
});

test('fixed 80-word acceptance sample spans sources, grammar and every unresolved word',()=>{
  const rows=sample.entries as Array<{position:number;english:string;contentStatus:string;items:Array<{partOfSpeech:string;cefr:string;source:string}>}>;
  assert.equal(rows.length,80);
  assert.equal(new Set(rows.map(row=>row.position)).size,80);
  assert.equal(rows[0].position,1);
  assert.equal(rows.at(-1)?.position,2081);
  const items=rows.flatMap(row=>row.items);
  assert.ok(['A1','A2'].every(value=>items.some(item=>item.cefr===value)));
  assert.ok(['noun','verb','adjective','adverb','determiner','auxiliary'].every(value=>items.some(item=>item.partOfSpeech===value)));
  assert.ok(['project','tatoeba'].every(value=>items.some(item=>item.source===value)));
  assert.ok((exceptions.editorialUnresolved as Array<{word:string}>).every(issue=>rows.some(row=>row.english===issue.word)));
  assert.ok(['good','mark','test','read','can','schedule'].every(word=>rows.some(row=>row.english===word)));
});

test('right adverb, being noun and to pronunciation keep their source-backed teaching scope',()=>{
  const b1=json('data/learning-content/batch-1/catalog.json');
  const b3=json('data/learning-content/batch-3/catalog.json');
  const right=b3.examples.find((row:{id:string})=>row.id==='ex_right-direction-final');
  assert.equal(right.learningItemId,'itm_right-direction');
  assert.equal(right.english,'Turn right at the corner.');
  assert.equal(right.chinese,'在拐角处向右转。');
  assert.equal(right.origin.source,'project');
  assert.equal(b1.items.find((row:{id:string})=>row.id==='itm_being-person').meaning.primaryZh,'人');
  assert.equal(b1.examples.find((row:{learningItemId:string})=>row.learningItemId==='itm_being-person').english,
    'Every human being needs water.');
  const to=b3.entries.find((row:{id:string})=>row.id==='ent_to');
  assert.equal(to.pronunciation.displayIpa,'/tə/');
  assert.deepEqual(to.pronunciation.rawVariants.map((row:{ipa:string})=>row.ipa),['t ə','t ʊ','t ˈuː']);
  const review=json('data/learning-content/batch-3/editorial-review.json');
  const note=review.componentQa.find((row:{word:string})=>row.word==='to').pronunciationNote as string;
  assert.ok(['/tə/','/tʊ/','/tuː/'].every(ipa=>note.includes(ipa)));
  assert.equal(sample.entries.find((row:{english:string})=>row.english==='to').pronunciationNote,note);
});

test('final notes are deduplicated by exact text while distinct sense targets remain',()=>{
  const much=sample.entries.find((row:{english:string})=>row.english==='much');
  assert.equal(much.finalIssueOrLimitation.length,1);
  const decision=report.excludedSenseDecisions.find((row:{word:string})=>row.word==='much');
  assert.equal(decision.targets.length,2);
  assert.equal(decision.notes.length,1);
  for (const row of report.excludedSenseDecisions as Array<{notes:string[]}>) {
    assert.equal(new Set(row.notes).size,row.notes.length);
  }
  for (const row of sample.entries as Array<{finalIssueOrLimitation:unknown}>) {
    if (Array.isArray(row.finalIssueOrLimitation)) {
      assert.equal(new Set(row.finalIssueOrLimitation).size,row.finalIssueOrLimitation.length);
    }
  }
});

test('wake remains a frozen Core Slot with no V1 item and does not corrupt repository access',async()=>{
  const core=json('data/learning-content/core-word-selection-v1/core-word-list-v1.json');
  const b3=json('data/learning-content/batch-3/catalog.json');
  assert.ok(core.entries.some((row:{entryId:string})=>row.entryId==='ent_wake'));
  assert.ok(b3.entries.some((row:{id:string})=>row.id==='ent_wake'));
  assert.equal(b3.items.some((row:{entryId:string})=>row.entryId==='ent_wake'),false);
  assert.deepEqual(validateContent(b3),[]);
  const items=await createContentRepository(b3,{includeUnpublished:true}).listItems();
  assert.equal(items.some(row=>row.entry.id==='ent_wake'),false);
  assert.equal(exceptions.editoriallyExcludedFromV1[0].word,'wake');
});
