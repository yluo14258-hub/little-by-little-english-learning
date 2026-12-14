'use client';
import {useEffect,useRef,useState} from 'react';
import {AudioLines,Check,Play,Square,ChevronDown,X} from 'lucide-react';
import {usePreferredAudio,useAudioPreference} from '@/hooks/use-audio-preference';
import {VOICES} from '@/lib/audio/voices';
import {PREFERENCE_RATES} from '@/lib/audio/preference';
import styles from './voice-selector.module.css';

export default function VoiceSelector(){
  const [open,setOpen]=useState(false);
  const root=useRef<HTMLDivElement>(null);
  const {preference,setVoice,setRate,ready}=useAudioPreference();
  const {state,busy,speak,stop}=usePreferredAudio();
  useEffect(()=>{
    if(!open)return;
    const close=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))setOpen(false)};
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape')setOpen(false)};
    document.addEventListener('pointerdown',close);document.addEventListener('keydown',escape);
    return()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',escape)};
  },[open]);
  const preview=(voiceId:string)=>{
    if(busy&&state.request?.voiceId===voiceId){stop();return}
    void speak({text:'Could you tell me where the nearest station is?',type:'sentence',voiceId});
  };
  return <div className={styles.root} ref={root}>
    <button className={styles.trigger} disabled={!ready} aria-label={`声音设置，当前 ${preference.displayName}`} aria-expanded={open} aria-haspopup="dialog" onClick={()=>setOpen(value=>!value)}><AudioLines size={17}/><span>{preference.displayName}</span><ChevronDown size={14}/></button>
    {open&&<section className={styles.panel} role="dialog" aria-label="British English Voices">
      <div className={styles.heading}><div><h2>British English Voices</h2><p>选择一次，整个网站都会记住。</p></div><button aria-label="关闭声音设置" onClick={()=>setOpen(false)}><X size={17}/></button></div>
      {(['female','male'] as const).map(gender=><div className={styles.group} key={gender}><h3>{gender==='female'?'Female':'Male'}</h3>{VOICES.filter(voice=>voice.gender===gender).map(voice=><div className={styles.row} key={voice.id}><button className={styles.choice} aria-pressed={preference.voiceId===voice.id} onClick={()=>{setVoice(voice.id);setOpen(false)}}><span className={styles.check}>{preference.voiceId===voice.id&&<Check size={14}/>}</span><span><strong>{voice.displayName}</strong><small>{gender==='female'?'女声':'男声'} · British English</small></span></button><button className={styles.preview} aria-label={`${busy&&state.request?.voiceId===voice.id?'停止':'试听'} ${voice.displayName}`} onClick={()=>preview(voice.id)}>{busy&&state.request?.voiceId===voice.id?<Square size={16}/>:<Play size={16}/>}</button></div>)}</div>)}
      <div className={styles.rate}><label htmlFor="global-audio-rate">默认语速</label><select id="global-audio-rate" value={preference.rate} onChange={event=>setRate(Number(event.target.value))}>{PREFERENCE_RATES.map(rate=><option value={rate} key={rate}>{rate.toFixed(2).replace(/0$/,'')}×</option>)}</select></div>
      {state.status!=='idle'&&<p className={styles.status} role="status">{state.status==='error'?state.message:state.status==='resolving'?'正在准备试听…':state.status==='playing'?`正在试听 · ${state.source==='browser-fallback'?'系统备用语音':'Edge TTS'}`:state.status==='completed'?`试听完成 · ${state.source==='browser-fallback'?'系统备用语音':'Edge TTS'}`:'已停止'}</p>}
    </section>}
  </div>;
}
