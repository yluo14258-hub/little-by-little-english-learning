import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {localDateKey} from '../lib/learning-state/date';
import {createLearningActivity,createLearningStateRepository} from '../lib/learning-state/repository';
import {summarizeLearningActivities} from '../lib/learning-state/stats';
import {learningContentRepository} from '../lib/content/local';
import type {KeyValueStorage,LearningActivity} from '../lib/learning-state/types';
import {DAILY_FLOW_STORAGE_KEY,dailyStepStatus,emptyDailyFlowProgress,readDailyFlowProgress,saveDailyFlowProgress} from '../lib/daily-flow';
import type {DailyFlowProgress} from '../lib/daily-flow';

class MemoryStorage implements KeyValueStorage {
  value:string|null=null;
  failRead=false;
  failWrite=false;
  getItem(){if(this.failRead)throw new Error('read failed');return this.value}
  setItem(_key:string,value:string){if(this.failWrite)throw new Error('write failed');this.value=value}
}
class MultiMemoryStorage implements KeyValueStorage {
  values=new Map<string,string>();
  getItem(key:string){return this.values.get(key)??null}
  setItem(key:string,value:string){this.values.set(key,value)}
}
const tz='Asia/Shanghai';
const at=(id:string,occurredAt:string,extra:Partial<Pick<LearningActivity,'module'|'entryId'|'learningItemId'|'durationSeconds'|'answer'>>={}):LearningActivity=>createLearningActivity({
  module:'vocabulary',entryId:'ent_word',learningItemId:'itm_word-sense',durationSeconds:30,...extra,
  occurredAt,timeZone:tz,
},{id});

test('a new learner has an explicit empty state and does not invent metrics',()=>{
  const repository=createLearningStateRepository(new MemoryStorage());
  const result=repository.load();
  assert.equal(result.status,'available');
  if(result.status!=='available')return;
  assert.equal(result.hasStoredData,false);
  const summary=summarizeLearningActivities(result.document.activities,{now:new Date('2026-10-22T04:00:00Z'),timeZone:tz});
  assert.equal(summary.today.activityCount,0);
  assert.equal(summary.today.durationSeconds,0);
  assert.equal(summary.today.learningItemCount,0);
  assert.equal(summary.streakDays,0);
  assert.equal(summary.learningItemsTouched,0);
  assert.equal(summary.accuracyByModule.vocabulary?.status,'no-attempts');
  assert.equal(summary.accuracyByModule.vocabulary?.total,0);
  assert.equal(summary.accuracyByModule.vocabulary?.percentage,null);
  assert.deepEqual(summary.review,{status:'no-attempts',correct:0,incorrect:0,total:0,percentage:null});
  assert.equal(summary.mastery.status,'not-connected');
});

test('multiple activities on one day add actual duration and count unique LearningItems',()=>{
  const first=at('a','2026-10-22T01:00:00Z',{durationSeconds:70});
  const second=at('b','2026-10-22T02:00:00Z',{durationSeconds:50,module:'spelling'});
  const summary=summarizeLearningActivities([first,second],{now:new Date('2026-10-22T03:00:00Z'),timeZone:tz});
  assert.equal(summary.today.activityCount,2);
  assert.equal(summary.today.durationSeconds,120);
  assert.equal(summary.today.learningItemCount,1);
  assert.equal(summary.today.entryCount,1);
  assert.equal(summary.learningItemsTouched,1);
  assert.equal(summary.today.moduleActivityCounts.vocabulary,1);
  assert.equal(summary.today.moduleActivityCounts.spelling,1);
});

test('different senses of one Entry remain separate while Entry counts stay distinct',()=>{
  const one=at('sense-1','2026-10-22T01:00:00Z');
  const two=at('sense-2','2026-10-22T01:02:00Z',{learningItemId:'itm_word-other-sense'});
  const anotherEntry=at('other-entry','2026-10-22T01:04:00Z',{
    entryId:'ent_other',learningItemId:'itm_other-sense',module:'review',
  });
  const summary=summarizeLearningActivities([one,two,anotherEntry],{now:new Date('2026-10-22T04:00:00Z'),timeZone:tz});
  assert.equal(summary.learningItemsTouched,3);
  assert.equal(summary.entriesTouched,2);
  assert.equal(summary.today.learningItemCount,3);
  assert.equal(summary.today.entryCount,2);
});

test('answer accuracy uses each module own denominator and omits zero-denominator percentages',()=>{
  const attempts=[
    at('v1','2026-10-22T01:00:00Z',{durationSeconds:undefined,answer:{correct:true}}),
    at('v2','2026-10-22T01:01:00Z',{durationSeconds:undefined,answer:{correct:false}}),
    at('l1','2026-10-22T01:02:00Z',{module:'listening',durationSeconds:undefined,answer:{correct:true}}),
    at('r1','2026-10-22T01:03:00Z',{module:'review',durationSeconds:undefined,answer:{correct:true}}),
  ];
  const summary=summarizeLearningActivities(attempts,{now:new Date('2026-10-22T04:00:00Z'),timeZone:tz});
  assert.deepEqual(summary.accuracyByModule.vocabulary,{status:'available',correct:1,incorrect:1,total:2,percentage:50});
  assert.deepEqual(summary.accuracyByModule.listening,{status:'available',correct:1,incorrect:0,total:1,percentage:100});
  assert.deepEqual(summary.accuracyByModule.review,{status:'available',correct:1,incorrect:0,total:1,percentage:100});
  assert.deepEqual(summary.review,summary.accuracyByModule.review);
});

test('local learning dates respect timezone midnight and a streak crosses consecutive local days',()=>{
  assert.equal(localDateKey(new Date('2026-10-21T15:59:59Z'),tz),'2026-10-21');
  assert.equal(localDateKey(new Date('2026-10-21T16:00:00Z'),tz),'2026-10-22');
  const previous=at('previous','2026-10-21T15:59:00Z',{durationSeconds:20});
  const today=at('today','2026-10-21T16:01:00Z',{durationSeconds:40});
  const summary=summarizeLearningActivities([previous,today],{now:new Date('2026-10-21T16:05:00Z'),timeZone:tz});
  assert.equal(summary.streakDays,2);
  assert.equal(summary.activeDaysThisWeek.length,2);
  assert.equal(summary.today.durationSeconds,40);
});

test('activity IDs make writes idempotent across repeated submissions and reloads',()=>{
  const storage=new MemoryStorage();
  const repository=createLearningStateRepository(storage);
  const activity=at('same-id','2026-10-22T01:00:00Z');
  assert.deepEqual(repository.append(activity),{status:'saved',duplicate:false});
  assert.deepEqual(repository.append(activity),{status:'saved',duplicate:true});
  const result=repository.load();
  assert.equal(result.status,'available');
  if(result.status==='available')assert.equal(result.document.activities.length,1);
});

test('missing, corrupt, unsupported, read-only and write-failed storage stay distinct and safe',()=>{
  assert.deepEqual(createLearningStateRepository(undefined).load(),{status:'unavailable',reason:'storage-unavailable'});
  const storage=new MemoryStorage();
  const repository=createLearningStateRepository(storage);
  storage.value='{bad';
  assert.deepEqual(repository.load(),{status:'invalid-data'});
  assert.deepEqual(repository.append(at('blocked','2026-10-22T01:00:00Z')),{status:'invalid-data'});
  assert.equal(storage.value,'{bad');
  storage.value=JSON.stringify({schemaVersion:2,activities:[]});
  assert.deepEqual(repository.load(),{status:'unsupported-version',version:2});
  storage.value=null;storage.failRead=true;
  assert.deepEqual(repository.load(),{status:'unavailable',reason:'read-failed'});
  storage.failRead=false;storage.failWrite=true;
  assert.deepEqual(repository.append(at('no-write','2026-10-22T01:00:00Z')),{status:'unavailable',reason:'write-failed'});
  assert.equal(storage.value,null);
});

test('content IDs can be written from a Repository record without modifying the published catalog',async()=>{
  const records=await learningContentRepository.listItems({kind:'word'});
  assert.equal(records.length,1);
  const record=records[0];
  const activity=at('from-repository','2026-10-22T01:00:00Z',{
    entryId:record.entry.id,learningItemId:record.item.id,
  });
  assert.equal(activity.entryId,record.item.entryId);
  assert.equal(activity.learningItemId,record.item.id);
  assert.equal(record.examples.length,1);
  assert.equal((await learningContentRepository.listItems()).length,1);
});

test('the six core Entry without LearningItems match frozen editorial decisions',()=>{
  const root=process.cwd();
  const catalogs=[1,2,3].map(batch=>JSON.parse(readFileSync(join(root,`data/learning-content/batch-${batch}/catalog.json`),'utf8')) as {
    entries:Array<{id:string;text:string}>;items:Array<{entryId:string}>;
  });
  const exceptions=JSON.parse(readFileSync(join(root,'data/learning-content/core-word-finalization-v1/final-exceptions.json'),'utf8')) as {
    editorialUnresolved:Array<{entryId:string;whyNotSafelyResolved:string}>;
    editoriallyExcludedFromV1:Array<{entryId:string;reason:unknown}>;
  };
  const entries=catalogs.flatMap(catalog=>catalog.entries);
  const items=catalogs.flatMap(catalog=>catalog.items);
  const missing=entries.filter(entry=>!items.some(item=>item.entryId===entry.id));
  const missingIds=missing.map(entry=>entry.id).sort();
  assert.deepEqual(missingIds,['ent_dig','ent_float','ent_pardon','ent_spread','ent_underline','ent_wake']);
  const unresolved=new Set(exceptions.editorialUnresolved.map(row=>row.entryId));
  const excluded=new Set(exceptions.editoriallyExcludedFromV1.map(row=>row.entryId));
  assert.equal(unresolved.size,10);
  assert.ok(['ent_dig','ent_float','ent_pardon','ent_spread','ent_underline'].every(id=>unresolved.has(id)));
  assert.deepEqual([...excluded],['ent_wake']);
  assert.ok(exceptions.editorialUnresolved.every(row=>row.whyNotSafelyResolved.trim()));
  assert.ok(exceptions.editoriallyExcludedFromV1.every(row=>row.reason));
});

test('daily flow progress resumes only within its local day and remains separate from learning records',()=>{
  const storage=new MemoryStorage();
  const empty=readDailyFlowProgress(storage,'2026-10-22');
  assert.equal(empty.status,'available');
  if(empty.status!=='available')return;
  assert.deepEqual(empty.progress,emptyDailyFlowProgress('2026-10-22'));
  assert.equal(createLearningStateRepository(storage).load().status,'available');
  const saved=saveDailyFlowProgress(storage,{
    ...empty.progress,activeStepId:'vocabulary',
    resume:{stepId:'vocabulary',mode:'spelling',index:3,sessionId:'session-1'},
  });
  assert.equal(saved.status,'available');
  const restored=readDailyFlowProgress(storage,'2026-10-22');
  assert.equal(restored.status,'available');
  if(restored.status==='available')assert.equal(restored.progress.resume?.index,3);
  const nextDay=readDailyFlowProgress(storage,'2026-10-23');
  assert.equal(nextDay.status,'available');
  if(nextDay.status==='available')assert.deepEqual(nextDay.progress,emptyDailyFlowProgress('2026-10-23'));
  assert.equal(JSON.parse(storage.value??'{}').schemaVersion,1);
});

test('daily steps keep their order, resume state, completion and unavailable modules distinct',()=>{
  const initial=emptyDailyFlowProgress('2026-10-22');
  assert.equal(dailyStepStatus(undefined,'pronunciation'),'unavailable');
  assert.equal(dailyStepStatus(initial,'pronunciation'),'not-started');
  assert.equal(dailyStepStatus(initial,'vocabulary'),'locked');
  assert.equal(dailyStepStatus(initial,'listening'),'locked');
  const running={...initial,activeStepId:'pronunciation' as const};
  assert.equal(dailyStepStatus(running,'pronunciation'),'in-progress');
  const done={...initial,completedStepIds:['pronunciation' as const]};
  assert.equal(dailyStepStatus(done,'pronunciation'),'completed');
  assert.equal(dailyStepStatus(done,'vocabulary'),'not-started');
});

test('Review opens only after Speaking and can complete as no-items without a learning activity',()=>{
  const storage=new MultiMemoryStorage();
  const base:DailyFlowProgress={...emptyDailyFlowProgress('2026-10-22'),completedStepIds:['pronunciation','vocabulary','listening']};
  assert.equal(dailyStepStatus(base,'review'),'locked');
  const ready={...base,completedStepIds:[...base.completedStepIds,'speaking' as const]};
  assert.equal(dailyStepStatus(ready,'review'),'not-started');
  const active:DailyFlowProgress={...ready,activeStepId:'review',resume:{stepId:'review',mode:'review',index:0,sessionId:'review-session'}};
  assert.equal(saveDailyFlowProgress(storage,active).status,'available');
  const restored=readDailyFlowProgress(storage,'2026-10-22');
  assert.equal(restored.status,'available');
  if(restored.status!=='available')return;
  const finished:DailyFlowProgress={...restored.progress,activeStepId:undefined,resume:undefined,completedStepIds:[...restored.progress.completedStepIds,'review'],reviewDisposition:{localDate:'2026-10-22',outcome:'no-items'}};
  assert.equal(saveDailyFlowProgress(storage,finished).status,'available');
  const learning=createLearningStateRepository(storage).load();
  assert.equal(learning.status,'available');
  if(learning.status==='available')assert.equal(learning.document.activities.length,0);
  assert.equal(dailyStepStatus(finished,'review'),'completed');
});

test('daily flow progress treats corrupt data and blocked storage as unavailable without inventing completion',()=>{
  const storage=new MemoryStorage();
  storage.value='{bad';
  assert.deepEqual(readDailyFlowProgress(storage,'2026-10-22'),{status:'invalid-data'});
  storage.value=JSON.stringify({...emptyDailyFlowProgress('2026-10-22'),activeStepId:'listening'});
  assert.equal(readDailyFlowProgress(storage,'2026-10-22').status,'available');
  storage.value=null;storage.failWrite=true;
  assert.deepEqual(saveDailyFlowProgress(storage,emptyDailyFlowProgress('2026-10-22')),{status:'unavailable'});
  storage.failWrite=false;storage.failRead=true;
  assert.deepEqual(readDailyFlowProgress(storage,'2026-10-22'),{status:'unavailable'});
});

test('saving daily navigation progress does not create dashboard learning activities',()=>{
  const storage=new MultiMemoryStorage();
  const flow=saveDailyFlowProgress(storage,emptyDailyFlowProgress('2026-10-22'));
  assert.equal(flow.status,'available');
  assert.ok(storage.values.has(DAILY_FLOW_STORAGE_KEY));
  const learning=createLearningStateRepository(storage).load();
  assert.equal(learning.status,'available');
  if(learning.status==='available'){
    assert.equal(learning.hasStoredData,false);
    assert.equal(learning.document.activities.length,0);
  }
});
