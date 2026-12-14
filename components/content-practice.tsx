'use client';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, AudioLines, BookOpen, CheckCircle2, Volume2 } from 'lucide-react';
import { usePreferredAudio } from '@/hooks/use-audio-preference';
import type { LearningContentRecord } from '@/lib/content/repository';
import type { AudioType } from '@/lib/audio/types';
import { browserLocalDate, readBrowserDailyFlowProgress, saveBrowserDailyFlowProgress } from '@/lib/daily-flow';
import type { DailyFlowProgress, DailyStepId, PracticeMode } from '@/lib/daily-flow';
import { createBrowserLearningStateRepository, createLearningActivity } from '@/lib/learning-state/repository';
import { useLearningState } from '@/hooks/use-learning-state';
import { getSpellingHint } from '@/lib/vocabulary/spelling-hint';
import { getSpellingMastery } from '@/lib/vocabulary/spelling-mastery';

const POS: Record<string,string> = {noun:'n.',verb:'v.',adjective:'adj.',adverb:'adv.',pronoun:'pron.',determiner:'det.',preposition:'prep.',conjunction:'conj.',interjection:'int.',numeral:'num.',auxiliary:'aux.','infinitive-marker':'inf.'};
function uniqueEntries(records: LearningContentRecord[]): LearningContentRecord[] {
  const seen = new Set<string>();
  return records.filter(record => { if (seen.has(record.entry.id)) return false; seen.add(record.entry.id); return true; });
}
const makeId = () => globalThis.crypto?.randomUUID?.() ?? `activity-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export default function ContentPractice({type,records,dailyFlow=false,initialMode,initialIndex=0,initialSessionId}:{type:'vocabulary'|'pronunciation';records:LearningContentRecord[];dailyFlow?:boolean;initialMode?:string;initialIndex?:number;initialSessionId?:string}) {
  const validMode: PracticeMode = type === 'pronunciation' ? 'pronunciation' : initialMode === 'spelling' ? 'spelling' : 'vocabulary';
  const [mode,setMode]=useState<PracticeMode>(validMode);
  const initialTaskCount=validMode==='spelling'?new Set(records.map(record=>record.entry.id)).size:records.length;
  const [index,setIndex]=useState(()=>Math.min(Math.max(0,initialIndex),Math.max(0,initialTaskCount-1)));
  const [answer,setAnswer]=useState('');
  const [checked,setChecked]=useState(false);
  const [wrongAttempts,setWrongAttempts]=useState(0);
  const [answerViewed,setAnswerViewed]=useState(false);
  const [answerVisible,setAnswerVisible]=useState(false);
  const [hintStateReady,setHintStateReady]=useState(false);
  const [hintStateKey,setHintStateKey]=useState<string>();
  const [answerSaved,setAnswerSaved]=useState(false);
  const [finished,setFinished]=useState(false);
  const [saveMessage,setSaveMessage]=useState('');
  const [flowProgress,setFlowProgress]=useState<DailyFlowProgress>();
  const writing=useRef(false);
  const lastSubmittedAnswer=useRef('');
  const standaloneSession=useRef(initialSessionId??makeId());
  const elapsed=useRef(0);
  const activeSince=useRef<number|undefined>(undefined);
  const learning=useLearningState();
  const {state,busy,speak,stop,ready}=usePreferredAudio();
  const entryRecords=useMemo(()=>uniqueEntries(records),[records]);
  const pronunciation=type==='pronunciation';
  const tasks=pronunciation||mode==='spelling'?entryRecords:records;
  const record=tasks[index];
  const correct=answer.trim().normalize('NFKC').toLowerCase()===record?.entry.normalizedText;
  const module = pronunciation ? 'pronunciation' : mode === 'spelling' ? 'spelling' : 'vocabulary';
  const flowSessionId = flowProgress?.resume?.stepId === (pronunciation ? 'pronunciation' : 'vocabulary') && flowProgress.resume.mode === mode ? flowProgress.resume.sessionId : undefined;
  const sessionId=dailyFlow?flowSessionId:standaloneSession.current;
  const spellingStateKey=mode==='spelling'&&record&&sessionId?`little-by-little.spelling-session.v1:${sessionId}:${record.item.id}`:undefined;
  const currentVocabularyActivities = !pronunciation && mode === 'vocabulary' && learning.state.status === 'available'
    ? learning.state.document.activities.filter(row => row.module === 'vocabulary' && row.entryId === record?.entry.id && row.learningItemId === record?.item.id)
    : [];
  const spellingMastery=mode==='spelling'&&!pronunciation&&record&&learning.state.status==='available'
    ?getSpellingMastery(learning.state.document.activities,record.entry.id,record.item.id):undefined;

  const readSeconds = useCallback(() => {
    const current = activeSince.current === undefined ? 0 : (performance.now() - activeSince.current) / 1000;
    return Math.max(1, Math.ceil(elapsed.current + current));
  }, []);
  const resetTimer = useCallback(() => { elapsed.current=0; activeSince.current=document.visibilityState==='visible'&&document.hasFocus()?performance.now():undefined; }, []);

  useEffect(()=>{
    if(!dailyFlow)return;
    const loaded=readBrowserDailyFlowProgress(browserLocalDate());
    if(loaded.status!=='available') { setSaveMessage('每日流程进度无法读取；练习仍可继续，但恢复位置不可用。'); return; }
    const flowStep=pronunciation?'pronunciation':'vocabulary';
    let p=loaded.progress;
    if(p.resume?.stepId===flowStep){
      const restoredMode:PracticeMode=pronunciation?'pronunciation':p.resume.mode==='spelling'?'spelling':'vocabulary';
      setMode(restoredMode);setIndex(Math.min(p.resume.index,restoredMode==='spelling'?entryRecords.length-1:records.length-1));
    }
    else if(!p.resume||p.activeStepId!==flowStep){p={...p,activeStepId:flowStep,resume:{stepId:flowStep as DailyStepId,mode:validMode,index:0,sessionId:makeId()}};const saved=saveBrowserDailyFlowProgress(p);if(saved.status!=='available')setSaveMessage('每日流程位置无法保存。');}
    setFlowProgress(p);
  // Initial resume is intentionally read once per mounted learning step.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[dailyFlow,pronunciation,validMode]);

  useEffect(()=>{
    if(dailyFlow)return;
    const token=standaloneSession.current;
    const params=new URLSearchParams(window.location.search);
    params.set('session',token);params.set('item',String(index));
    if(mode==='spelling')params.set('mode','spelling');else params.delete('mode');
    window.history.replaceState(window.history.state,'',`${window.location.pathname}?${params.toString()}`);
  },[dailyFlow,index,mode]);

  useEffect(()=>{
    if(mode!=='spelling'||!record||!sessionId||!spellingStateKey){setHintStateReady(true);setHintStateKey(undefined);return;}
    setHintStateReady(false);
    setHintStateKey(undefined);
    let restoredWrong=0,restoredViewed=false,restoredCorrect=false,restoredDraft='';
    const state=createBrowserLearningStateRepository().load();
    if(state.status==='available'){
      const attempts=state.document.activities.filter(row=>row.module==='spelling'&&row.entryId===record.entry.id&&row.learningItemId===record.item.id&&row.spelling?.sessionId===sessionId).sort((a,b)=>a.occurredAt.localeCompare(b.occurredAt));
      restoredWrong=attempts.filter(row=>row.answer?.correct===false).length;
      restoredViewed=attempts.some(row=>row.spelling?.answerViewed);
      restoredCorrect=attempts.at(-1)?.answer?.correct===true;
    }
    try {
      const stored=window.localStorage.getItem(spellingStateKey);
      if(stored){const parsed=JSON.parse(stored) as {wrongAttempts?:unknown;answerViewed?:unknown;answerDraft?:unknown};if(Number.isInteger(parsed.wrongAttempts)&&typeof parsed.wrongAttempts==='number')restoredWrong=Math.max(restoredWrong,Math.min(20,parsed.wrongAttempts));if(parsed.answerViewed===true)restoredViewed=true;if(typeof parsed.answerDraft==='string')restoredDraft=parsed.answerDraft;}
    } catch {}
    setWrongAttempts(restoredWrong);setAnswerViewed(restoredViewed);setAnswerVisible(false);setChecked(restoredCorrect);setAnswerSaved(restoredCorrect);setAnswer(restoredCorrect?record.entry.text:restoredDraft);setHintStateKey(spellingStateKey);
    setHintStateReady(true);
  },[mode,record,sessionId,spellingStateKey]);

  useEffect(()=>{
    if(mode!=='spelling'||!record||!sessionId||!hintStateReady||!spellingStateKey||hintStateKey!==spellingStateKey)return;
    try{window.localStorage.setItem(spellingStateKey,JSON.stringify({wrongAttempts,answerViewed,answerDraft:answer}));}catch{}
  },[mode,record,sessionId,spellingStateKey,hintStateKey,hintStateReady,wrongAttempts,answerViewed,answer]);

  useEffect(()=>{
    elapsed.current=0;
    activeSince.current=document.visibilityState==='visible'&&document.hasFocus()?performance.now():undefined;
    const pause=()=>{
      if(activeSince.current!==undefined)elapsed.current+=(performance.now()-activeSince.current)/1000;
      activeSince.current=undefined;
    };
    const resume=()=>{if(document.visibilityState==='visible'&&document.hasFocus()&&activeSince.current===undefined)activeSince.current=performance.now()};
    const onVisibility=()=>document.visibilityState==='hidden'?pause():resume();
    document.addEventListener('visibilitychange',onVisibility);
    window.addEventListener('blur',pause);
    window.addEventListener('focus',resume);
    return ()=>{
      pause();
      document.removeEventListener('visibilitychange',onVisibility);
      window.removeEventListener('blur',pause);
      window.removeEventListener('focus',resume);
    };
  },[index,mode]);
  useEffect(()=>()=>stop(),[index,mode,stop]);

  function updateFlow(nextIndex:number,complete=false,nextMode=mode) {
    if(!dailyFlow)return true;
    const current=readBrowserDailyFlowProgress(browserLocalDate());
    if(current.status!=='available') { setSaveMessage('练习记录已保存，但每日流程位置无法保存。'); return false; }
    const stepId:DailyStepId=pronunciation?'pronunciation':'vocabulary';
    const resume=complete?undefined:{stepId,mode:nextMode,index:nextIndex,sessionId:current.progress.resume?.stepId===stepId?current.progress.resume.sessionId:flowSessionId??makeId()};
    const next:DailyFlowProgress={...current.progress,activeStepId:complete?undefined:stepId,resume,completedStepIds:complete?[...new Set([...current.progress.completedStepIds,stepId])]:current.progress.completedStepIds};
    const result=saveBrowserDailyFlowProgress(next);
    setFlowProgress(result.status==='available'?result.progress:undefined);
    if(result.status!=='available'){setSaveMessage('练习记录已保存，但每日流程位置无法保存。');return false;}
    return true;
  }

  function appendActivity(options:{answer?:{correct:boolean};durationSeconds?:number;attempt?:boolean;spelling?:{sessionId:string;hintLevel:0|1|2|3;answerViewed:boolean}}) {
    if(!record||writing.current)return false;
    writing.current=true;
    const id=options.attempt?makeId():flowSessionId?`daily-flow:${flowSessionId}:${mode}:${index}:complete`:`vocabulary:${standaloneSession.current??makeId()}:${mode}:${index}:complete`;
    const activity=createLearningActivity({
      module,entryId:record.entry.id,learningItemId:record.item.id,
      ...(options.answer?{answer:options.answer}:{}),
      ...(options.spelling?{spelling:options.spelling}:{}),
      ...(options.durationSeconds?{durationSeconds:options.durationSeconds}:{}),
    },{id});
    const result=createBrowserLearningStateRepository().append(activity);
    writing.current=false;
    if(result.status==='saved') { setSaveMessage('本次真实练习已保存到本机。'); return true; }
    setSaveMessage('学习记录未能保存；请检查本机存储后重试。');
    return false;
  }

  function changeMode(next:'vocabulary'|'spelling') {
    stop();setMode(next);setIndex(0);setAnswer('');setChecked(false);setWrongAttempts(0);setAnswerViewed(false);setAnswerVisible(false);setAnswerSaved(false);setFinished(false);lastSubmittedAnswer.current='';
    if(dailyFlow){
      const current=readBrowserDailyFlowProgress(browserLocalDate());
      if(current.status==='available'){
        const p:DailyFlowProgress={...current.progress,activeStepId:'vocabulary',resume:{stepId:'vocabulary',mode:next,index:0,sessionId:makeId()}};
        const result=saveBrowserDailyFlowProgress(p);if(result.status==='available')setFlowProgress(result.progress);else setSaveMessage('每日流程位置无法保存。');
      }
    }
  }
  function submitSpelling() {
    if(!record||!answer.trim()||writing.current||lastSubmittedAnswer.current===answer.trim().normalize('NFKC').toLowerCase())return;
    lastSubmittedAnswer.current=answer.trim().normalize('NFKC').toLowerCase();
    const hintLevel=wrongAttempts===0?0:(getSpellingHint(record.entry.text,wrongAttempts)?.level??0);
    const saved=appendActivity({answer:{correct},durationSeconds:readSeconds(),attempt:true,spelling:{sessionId:sessionId??standaloneSession.current,hintLevel,answerViewed}});
    if(!saved)lastSubmittedAnswer.current='';
    if(!correct)setWrongAttempts(count=>count+1);
    setChecked(true);setAnswerSaved(saved);resetTimer();
  }
  function advance() {
    if(!record||writing.current)return;
    stop();
    if(mode!=='spelling'||pronunciation){
      const saved=appendActivity({durationSeconds:readSeconds()});
      if(!saved)return;
    } else if(!answerSaved) { setSaveMessage('先成功保存这次作答，再进入下一条。'); return; }
    const nextIndex=index+1;
    const complete=nextIndex===tasks.length;
    if(!updateFlow(nextIndex,complete))return;
    if(complete){setFinished(true);return;}
    setIndex(nextIndex);setAnswer('');setChecked(false);setWrongAttempts(0);setAnswerViewed(false);setAnswerVisible(false);setAnswerSaved(false);lastSubmittedAnswer.current='';
  }
  function previous() {
    if(index<=0)return;
    stop();
    const nextIndex=index-1;
    if(!updateFlow(nextIndex,false))return;
    setIndex(nextIndex);setAnswer('');setChecked(false);setWrongAttempts(0);setAnswerViewed(false);setAnswerVisible(false);setAnswerSaved(false);lastSubmittedAnswer.current='';setSaveMessage('');
  }
  function skipSpelling() {
    if(!record||mode!=='spelling'||pronunciation||writing.current)return;
    stop();
    const nextIndex=index+1;
    if(nextIndex>=tasks.length){
      setAnswer('');setChecked(false);setWrongAttempts(0);setAnswerViewed(false);setAnswerVisible(false);setAnswerSaved(false);lastSubmittedAnswer.current='';
      setSaveMessage('最后一条已跳过，未记为完成；可以返回每日流程稍后继续。');
      return;
    }
    if(!updateFlow(nextIndex,false))return;
    setIndex(nextIndex);setAnswer('');setChecked(false);setWrongAttempts(0);setAnswerViewed(false);setAnswerVisible(false);setAnswerSaved(false);lastSubmittedAnswer.current='';setSaveMessage('');resetTimer();
  }
  function play(text:string,audioType:AudioType){if(busy&&state.request?.normalizedText===text){stop();return}void speak({text,type:audioType})}
  function audioButton(text:string,audioType:AudioType,label:string){return <button className="button secondary" type="button" disabled={!ready} onClick={()=>play(text,audioType)}><Volume2 size={17}/>{busy&&state.request?.normalizedText===text?'停止播放':label}</button>}
  const audioStatus=state.status==='error'?state.message:state.status==='resolving'?'正在准备语音…':state.status==='playing'?`正在播放 · ${state.source==='browser-fallback'?'系统备用语音':'Edge TTS'}`:state.status==='completed'?'播放完成':state.status==='stopped'?'已停止':'';

  if(!record)return <section className="exam-intro"><h2>当前没有可用的已审核内容</h2><p>请稍后再试。</p></section>;
  if(finished)return <section className="exam-intro"><span className="exam-icon"><CheckCircle2 size={38}/></span><h2>这组内容练习完成了。</h2><p>你已实际完成 {tasks.length} {pronunciation||mode==='spelling'?'个词':'个义项'}。已保存的学习记录会更新今日时长和接触内容。</p><div className="completion-actions"><Link className="button" href={dailyFlow?'/today':'/'}>{dailyFlow?'返回每日流程':'回到今日学习'} <ArrowRight size={18}/></Link><button className="button secondary" onClick={()=>{if(!dailyFlow)standaloneSession.current=makeId();setIndex(0);setFinished(false);setAnswer('');setChecked(false);setWrongAttempts(0);setAnswerViewed(false);setAnswerVisible(false);setAnswerSaved(false);if(dailyFlow)updateFlow(0,false)}}>再练一次</button></div></section>;

  const {entry,item,examples}=record;
  const example=examples[0];
  const ipa=entry.pronunciation?.displayIpa;
  const variant=entry.pronunciation?.rawVariants.find(row=>row.usage==='primary')??entry.pronunciation?.rawVariants[0];
  const pronunciationContext=variant?.context==='base and present tense'?'基本形式和现在时':variant?.context;
  return <div className="practice-layout"><section className="exercise">
    {!pronunciation&&<div className="tabs" role="group" aria-label="词汇练习方式"><button type="button" className={mode==='vocabulary'?'selected':''} aria-pressed={mode==='vocabulary'} onClick={()=>changeMode('vocabulary')}>认识词汇</button><button type="button" className={mode==='spelling'?'selected':''} aria-pressed={mode==='spelling'} onClick={()=>changeMode('spelling')}>拼写练习</button></div>}
    <div className="exercise-top"><span>{pronunciation?'发音练习':mode==='spelling'?'拼写练习':'词汇记忆'} · {index+1} / {tasks.length}</span><span>{item.cefrLevel} · 已审核内容</span></div>
    <div className="progress-bar"><span style={{width:`${(index+1)/tasks.length*100}%`}}/></div>
    <div className="exercise-content"><span className="exercise-symbol">{pronunciation?<AudioLines/>:<BookOpen/>}</span><h2>{pronunciation?'先听清楚，再跟着读。':mode==='spelling'?'想起它的英文写法。':'认识一个词，也认识它的用法。'}</h2>
      <p>{pronunciation?'发音来自已审核词条；跟读反馈仍是原型演示。':mode==='spelling'?'根据中文提示写出词形；每个词形只出一题，可以多次尝试。':'这批内容来自 Golden Pilot 已审核义项。'}</p>
      {mode==='spelling'&&!pronunciation?<div className="word-display"><strong>{item.meaning.primaryZh}</strong><span>{POS[item.partOfSpeech??'']??item.partOfSpeech} · {item.cefrLevel}</span></div>:<div className="word-display"><strong>{entry.text}</strong><span>{ipa?`${ipa} · `:''}{POS[item.partOfSpeech??'']??item.partOfSpeech} · {item.cefrLevel} · {item.meaning.primaryZh}</span></div>}
      {!pronunciation&&mode==='vocabulary'&&<p className="sample-box" role="status">{learning.state.status==='available'?currentVocabularyActivities.length?`这个义项已有 ${currentVocabularyActivities.length} 次真实学习记录；这不代表已经掌握。`:'这个义项还没有学习记录。':learning.state.status==='loading'?'正在读取本机学习记录…':'本机学习记录暂时无法读取。'}</p>}
      {pronunciation&&pronunciationContext&&<p className="sample-box">本次展示：{pronunciationContext}。其它发音变体仍保留在词条中。</p>}
      {mode==='vocabulary'&&!pronunciation&&example&&<div className="sample-box"><strong>例句</strong><p>{example.english}</p><p>{example.chinese}</p></div>}
      {pronunciation&&example&&<div className="sample-box"><strong>跟读例句</strong><p>{example.english}</p><p>{example.chinese}</p></div>}
      <div className="audio-actions">{audioButton(entry.text,'word','听单词')}{example&&audioButton(example.english,'sentence','听例句')}{busy&&<button className="text-link audio-stop" type="button" onClick={stop}>停止</button>}</div>
      {audioStatus&&<p className={state.status==='error'?'audio-notice audio-error':'audio-notice'} role="status">{audioStatus}</p>}
      {saveMessage&&<p className="learning-save-status" role="status">{saveMessage}</p>}
    {mode==='spelling'&&!pronunciation?<div className="spelling"><label htmlFor="spelling-answer">输入「{item.meaning.primaryZh}」的英文词形</label><input id="spelling-answer" value={answer} onChange={event=>{setAnswer(event.target.value);setChecked(false);setAnswerSaved(false);lastSubmittedAnswer.current=''}} placeholder="输入英文单词" autoComplete="off" disabled={!hintStateReady||(answerViewed&&answerVisible)} onKeyDown={event=>{if(event.key==='Enter'&&answer.trim()&&!checked)submitSpelling()}}/><button className="button check-answer" disabled={!hintStateReady||!answer.trim()||checked||(answerViewed&&answerVisible)} onClick={submitSpelling}>检查答案 <ArrowRight size={17}/></button>{wrongAttempts>0&&!(checked&&correct)&&<div className="sample-box spelling-hint" role="status"><strong>第 {getSpellingHint(entry.text,wrongAttempts)?.level??1} 级提示</strong><p>{(getSpellingHint(entry.text,wrongAttempts)?.mask??'').split('').join(' ')} · 共 {getSpellingHint(entry.text,wrongAttempts)?.letterCount} 个字母</p>{wrongAttempts>=3&&<div className="answer-reveal">{answerViewed&&answerVisible?<><p>已使用答案帮助：<strong>{entry.text}</strong></p><button className="text-link" type="button" onClick={()=>{setAnswerVisible(false);setAnswer('');setChecked(false);setAnswerSaved(false);lastSubmittedAnswer.current=''}}>隐藏答案，重新拼写</button></>:<button className="text-link" type="button" onClick={()=>{setAnswerViewed(true);setAnswerVisible(true)}}>查看正确拼写</button>}</div>}<small>仍需在上方完整输入单词；可以再次播放发音。{wrongAttempts>=3&&(getSpellingHint(entry.text,wrongAttempts)?.level??0)<3?' 这个短词不会再显示更多字母；你可以继续尝试或主动查看答案。':''}</small></div>}{checked&&<div role="status" className={correct?'feedback':'feedback retry'}><div><strong>{correct?'拼对了！':'再试一次'}</strong><p>{correct?`${entry.text} · ${item.meaning.primaryZh}${answerViewed?'（使用答案帮助完成）':wrongAttempts?'（使用提示后完成）':''}`:'修改后请重新输入完整单词。'}</p>{correct&&<button className="text-link" onClick={advance}>{index+1===tasks.length?'完成':'下一个词'} <ArrowRight size={16}/></button>}</div></div>}<p className="spelling-mastery" aria-live="polite">拼写表现：{{'not-assessed':'尚未评估','needs-reinforcement':'需要加强','independently-correct':'曾独立拼对','preliminarily-stable':'初步稳定'}[spellingMastery??'not-assessed']}</p><small className="spelling-mastery-help">独立拼对表示未使用提示或答案；“初步稳定”要求至少在两个不同学习日独立拼对，不代表长期记忆已确认。</small><div className="spelling-actions">{index>0&&<button className="text-link" type="button" onClick={previous}>上一条</button>}{!(checked&&correct)&&<button className="text-link" type="button" onClick={skipSpelling}>跳过这条 <ArrowRight size={16}/></button>}</div></div>:<div className="practice-navigation">{index>0?<button className="button secondary" onClick={previous}>上一条</button>:<span/>}<button className="button check-answer" onClick={advance}>{pronunciation?'完成这条练习':index+1===tasks.length?'完成本组学习':'完成这条学习并继续'} <ArrowRight size={17}/></button></div>}
      {pronunciation&&<small className="honest-note">不会开启麦克风或进行真实发音评分</small>}
    </div></section><aside className="practice-aside"><h3>这次练习的来源</h3><p>词形、发音、中文义和例句都来自已审核的教材内容。</p><div className="aside-divider"/><h3>按自己的节奏</h3><p>完成一条内容后才计入实际学习；后台停留时间不计时。</p><Link href={dailyFlow?'/today':'/learn'} className="text-link">返回{dailyFlow?'每日流程':'学习路线'} <ArrowRight size={15}/></Link></aside></div>;
}
