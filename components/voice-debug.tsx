'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useAudio } from '@/hooks/use-audio';
import { DEFAULT_VOICE_ID, VOICES } from '@/lib/audio';
import type { AudioRequest } from '@/lib/audio';
import type { SourcePreference } from '@/lib/audio/types';
import styles from './voice-debug.module.css';

const examples = ['apple', 'water', 'comfortable', 'vegetable', 'environment', 'world', 'three', 'clothes', 'through', 'schedule', 'Could you tell me where the nearest station is?'];
const statusLabels = { idle: '尚未播放', resolving: '正在准备', playing: '正在播放', completed: '播放完成', stopped: '已停止', error: '播放失败' };
export default function VoiceDebug() {
  const {state,busy,speak,stop} = useAudio();
  const [text,setText] = useState(examples[0]);
  const [type,setType] = useState<AudioRequest['type']>('word');
  const [voiceId,setVoiceId] = useState(DEFAULT_VOICE_ID);
  const [speed,setSpeed] = useState(1);
  const [sourcePreference,setPreference] = useState<SourcePreference>('auto');
  const [ipa,setIpa] = useState('');
  const [context,setContext] = useState('');
  const [pronunciationVersion,setVersion] = useState('v1');
  const voice = VOICES.find(item=>item.id===voiceId)!;
  return <main className={styles.page}>
    <Link className="text-link" href="/">← 返回学习首页</Link>
    <h1>Voice Debug / Test</h1><Link className="text-link" href="/voice-lab">进入 British Voice Lab →</Link>
    <p>通用语音诊断：保留原有来源策略。Edge TTS 候选音色公平比较请进入 Voice Lab；那里禁止系统 fallback。</p>
    <form className={styles.form} onSubmit={event=>{event.preventDefault();void speak({text,type,voiceId,locale:voice.locale,accent:voice.accent,speed,sourcePreference,ipa:ipa||undefined,context:context||undefined,pronunciationVersion});}}>
      <label className={styles.wide}>测试示例<select value={examples.includes(text)?text:''} onChange={event=>{setText(event.target.value);setType(event.target.value.includes('?')?'sentence':'word');}}><option value="" disabled>自定义文本</option>{examples.map(example=><option key={example}>{example}</option>)}</select></label>
      <label className={styles.wide}>朗读文本<textarea maxLength={2000} required value={text} onChange={event=>setText(event.target.value)}/></label>
      <label>请求类型<select value={type} onChange={event=>setType(event.target.value as AudioRequest['type'])}><option value="word">Word / 单词</option><option value="sentence">Sentence / 句子</option></select></label>
      <label>测试声音<select value={voiceId} onChange={event=>setVoiceId(event.target.value)}>{VOICES.filter(item=>item.enabled).map(item=><option key={item.id} value={item.id}>{item.displayName}</option>)}</select></label>
      <label>语速<select value={speed} onChange={event=>setSpeed(Number(event.target.value))}>{[0.75,1,1.25].map(rate=><option key={rate} value={rate}>{rate}×</option>)}</select></label>
      <label>来源策略<select value={sourcePreference} onChange={event=>setPreference(event.target.value as SourcePreference)}><option value="auto">按优先级尝试，允许备用</option><option value="no-browser-fallback">缓存与云端，禁止系统备用</option><option value="verified-only">仅已确认音频</option></select></label>
      <details className={styles.wide}><summary>可选发音上下文</summary><p>用于请求与缓存身份；系统备用语音不支持 IPA 覆盖，也不保证多音词读法。</p><label>IPA<input value={ipa} onChange={event=>setIpa(event.target.value)} placeholder="例如：/red/"/></label><label>Context<input value={context} onChange={event=>setContext(event.target.value)} placeholder="例如：I read it yesterday."/></label><label>Pronunciation version<input value={pronunciationVersion} onChange={event=>setVersion(event.target.value)} required/></label></details>
      <div className={`${styles.actions} ${styles.wide}`}><button className="button" type="submit">{busy?'重新播放':'播放测试'}</button><button className="button secondary" type="button" disabled={!busy} onClick={stop}>停止播放</button></div>
    </form>
    <section className={styles.result} aria-label="语音运行状态">
      <h2>本次请求</h2>
      <p role="status">{statusLabels[state.status]}{state.status==='error'&&state.message?` · ${state.message}`:''}</p>
      <dl><dt>实际来源</dt><dd>{state.source??'尚未选择'}</dd><dt>正式审核</dt><dd>{state.verified===undefined?'—':state.verified?'已确认':state.source==='browser-fallback'?'系统备用，非正式教材':'已生成，尚未确认'}</dd><dt>实际系统 voice</dt><dd>{state.actualVoice?`${state.actualVoice.name} · ${state.actualVoice.lang} · ${state.actualVoice.selection}`:'—'}</dd><dt>Voice URI</dt><dd>{state.actualVoice?.voiceURI||'—'}</dd><dt>错误代码</dt><dd>{state.errorCode??'—'}</dd></dl>
      <p>当前男女声仅供原页面临时朗读，尚未由你选为最终音色；系统备用不保证性别或跨设备一致。没有存储浏览器 voice 偏好。</p>
      <ol>{state.trace.map((event,index)=><li key={index}><code>{event.code}</code><span>{event.message}</span></li>)}</ol>
      <details><summary>查看实际请求结构</summary><pre>{JSON.stringify(state.request??{},null,2)}</pre></details>
    </section>
  </main>;
}
