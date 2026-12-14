'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Play, Square, ArrowLeft } from 'lucide-react';
import { useAudio } from '@/hooks/use-audio';
import { VOICE_LAB_WORDS, VOICE_LAB_SENTENCES, VOICE_LAB_SPEEDS } from '@/lib/audio/voice-lab-content';
import type { AudioState } from '@/lib/audio/types';
import type { EdgeVoice } from '@/lib/server/edge-core';
import styles from './voice-lab.module.css';

const statusLabels:Record<AudioState['status'],string>={idle:'待试听',resolving:'正在请求 Edge TTS…',playing:'正在播放',completed:'播放完成',stopped:'已停止',error:'播放失败'};
export default function VoiceLab(){
  const {state,busy,speak,stop}=useAudio();
  const [word,setWord]=useState<string>(VOICE_LAB_WORDS[0]);
  const [sentence,setSentence]=useState<string>(VOICE_LAB_SENTENCES[0]);
  const [speed,setSpeed]=useState(1);
  const [voices,setVoices]=useState<EdgeVoice[]>([]);
  const [connection,setConnection]=useState('正在读取 Edge TTS 声音列表…');
  const [checking,setChecking]=useState(false);
  const [history,setHistory]=useState<Record<string,AudioState>>({});
  const connectionController=useRef<AbortController|null>(null);
  async function checkConnection(){
    connectionController.current?.abort();const controller=new AbortController();connectionController.current=controller;
    setChecking(true);
    try{
      const response=await fetch('/api/audio/edge/voices',{cache:'no-store',signal:controller.signal});
      const body=await response.json();
      if(controller.signal.aborted)return;
      if(!response.ok){setVoices([]);setConnection(body?.error?.message??'Edge TTS unavailable：无法读取声音列表。');return;}
      setVoices(body.voices);
      setConnection(`已从 Edge TTS 实时声音列表筛选 ${body.voices.length} 个 en-GB 成人候选。全站默认 Sonia，可在网站顶部随时切换。`);
    }catch{if(!controller.signal.aborted){setVoices([]);setConnection('Edge TTS unavailable：无法读取在线声音列表，请稍后重试。');}}
    finally{if(!controller.signal.aborted)setChecking(false)}
  }
  useEffect(()=>{void checkConnection();return()=>connectionController.current?.abort()},[]);
  useEffect(()=>{if(state.request)setHistory(previous=>({...previous,[state.request!.voiceId]:state}))},[state]);
  function play(voiceId:string,type:'word'|'sentence'){
    if(busy&&state.request&&state.request.voiceId!==voiceId){
      const previous=state.request.voiceId;
      setHistory(history=>({...history,[previous]:{...state,status:'stopped',message:'已切换到其它声音。'}}));
    }
    void speak({text:type==='word'?word:sentence,type,voiceId,locale:'en-GB',accent:'british',speed,sourcePreference:'no-browser-fallback'});
  }
  return <main className={styles.page}>
    <nav className={styles.nav}><Link className="text-link" href="/"><ArrowLeft size={16}/>学习首页</Link><Link className="text-link" href="/voice-debug">Voice Debug</Link></nav>
    <h1>British Voice Lab<span className="heading-dot">.</span></h1>
    <p className={styles.intro}>同样的内容，听听不同的英式声音。先比较发音，再选择你喜欢的男声与女声。</p>
    <div className={styles.connection}><p role="status">{connection}</p><button className="button secondary" disabled={checking} onClick={()=>void checkConnection()}>{checking?'读取中…':'重新读取声音'}</button></div>
    <section className={styles.controls} aria-label="所有声音共用的试听内容">
      <label>单词测试 · 同一组 14 词<select value={word} onChange={event=>{stop();setWord(event.target.value)}}>{VOICE_LAB_WORDS.map(item=><option key={item}>{item}</option>)}</select></label>
      <label>句子测试 · 同一组 7 句<select value={sentence} onChange={event=>{stop();setSentence(event.target.value)}}>{VOICE_LAB_SENTENCES.map((item,index)=><option key={item} value={item}>{index+1}. {item}</option>)}</select></label>
      <fieldset><legend>统一语速 · 默认 1.0×</legend><div className={styles.speeds}>{VOICE_LAB_SPEEDS.map(rate=><label key={rate}><input type="radio" name="lab-speed" value={rate} checked={rate===speed} onChange={()=>{stop();setSpeed(rate)}}/>{rate===1?'1.0':rate}×</label>)}</div></fieldset>
      <div className={styles.preview}><strong>本轮对比内容</strong><p>{word} <span>· {speed===1?'1.0':speed}×</span></p><p>{sentence}</p><small>第 6、7 句分别检查 read 的现在时 /riːd/ 和过去时 /red/。播放原始文本，不预先修正发音。</small></div>
    </section>
    <p className={styles.criteria}>评价顺序：发音正确 → 清晰度 → 单词重音 → 句子节奏 → 自然度 → 个人喜好。这里不自动打分；全站默认 Sonia。</p>
    <div className={styles.groups}>{(['female','male'] as const).map(gender=><section key={gender} aria-label={`British ${gender==='female'?'Female':'Male'}`}><h2>British {gender==='female'?'Female':'Male'}<span>{voices.filter(voice=>voice.gender===gender).length} 个候选声音</span></h2>{voices.filter(voice=>voice.gender===gender).map(voice=>{
      const current=state.request?.voiceId===voice.id;
      const result=current?state:history[voice.id];
      const running=current&&busy;
      return <article key={voice.id} className={styles.voice} aria-label={voice.displayName}>
        <div className={styles.voiceHeading}><h3>{voice.displayName}</h3><span>{gender==='female'?'Female':'Male'} · British English</span></div>
        <p className={styles.voiceId}>{voice.id}</p>
        <p className={styles.availability}>Locale: {voice.locale} · Provider: Edge TTS</p>
        <div className={styles.buttons}><button className="button" onClick={()=>play(voice.id,'word')}><Play size={15}/>Play Word Test</button><button className="button secondary" onClick={()=>play(voice.id,'sentence')}><Play size={15}/>Play Sentence Test</button><button className={styles.stop} aria-label={`Stop ${voice.displayName}`} disabled={!running} onClick={stop}><Square size={14}/>Stop</button></div>
        <p className={result?.status==='error'?styles.error:styles.playStatus} role={current?'status':undefined}>{result?.status==='error'?result.message??'Edge TTS unavailable：播放失败。':result?statusLabels[result.status]:'待试听'}</p>
        {result?.source==='cloud'&&['playing','completed'].includes(result.status)&&<small>Source: Edge TTS · {voice.displayName} · {result.request?.speed}×</small>}
        {result?.request&&<p className={styles.lastText}>本次：{result.request.text}</p>}
      </article>;
    })}</section>)}</div>
    <footer>Edge TTS · 临时 MP3 · Voice Lab 不启用浏览器 fallback<span>四个正式学习声音均可在网站顶部切换。</span></footer>
  </main>;
}
