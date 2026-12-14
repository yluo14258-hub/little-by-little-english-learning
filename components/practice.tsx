'use client';
import Link from 'next/link';
import {useEffect,useState} from 'react';
import {ArrowRight,AudioLines,BookOpen,CheckCircle2,Clock,Headphones,Mic,RotateCcw,Volume2} from 'lucide-react';
import {usePreferredAudio} from '@/hooks/use-audio-preference';
import type {AudioType} from '@/lib/audio/types';
import type {LearningContentRecord} from '@/lib/content/repository';
import ContentPractice from './content-practice';
import SpeakingLearning from './speaking-learning';
import type { SpeakingPracticeItem } from '@/lib/speaking/repository';

const DIALOGUE='Could I have a small latte, please? Would you like it hot or iced? Iced, please.';
export default function Practice({type,records,speakingItems,dailyFlow=false,initialMode,initialIndex,initialSessionId}:{type:string;records?:LearningContentRecord[];speakingItems?:SpeakingPracticeItem[];dailyFlow?:boolean;initialMode?:string;initialIndex?:number;initialSessionId?:string}){
  if (type==='vocabulary'||type==='pronunciation') return records?<ContentPractice type={type} records={records} dailyFlow={dailyFlow} initialMode={initialMode} initialIndex={initialIndex} initialSessionId={initialSessionId}/>:<section className="exam-intro"><h2>已审核内容暂时无法读取</h2><p>请稍后再试。</p></section>;
  if (type==='speaking') return <SpeakingLearning items={speakingItems??[]} dailyFlow={dailyFlow} initialMode={initialMode} initialIndex={initialIndex} initialSessionId={initialSessionId}/>;
  return <MockPractice type={type}/>;
}
function MockPractice({type}:{type:string}){
  const [answer,setAnswer]=useState('');
  const [checked,setChecked]=useState(false);
  const [step,setStep]=useState(1);
  const [reveal,setReveal]=useState(false);
  const [finished,setFinished]=useState(false);
  const [recall,setRecall]=useState(false);
  const [trainingRate,setTrainingRate]=useState<number|null>(null);
  const {state,busy,speak,stop,preference,ready}=usePreferredAudio();
  useEffect(()=>()=>stop(),[step,finished,stop]);
  const vocab=type==='vocabulary'||type==='review';
  const speech=type==='speaking';
  const pronounce=type==='pronunciation';
  const listening=type==='listening'||type==='exam';
  const correct=speech||pronounce||(vocab?answer.trim().toLowerCase()==='curious':answer==='An iced latte');
  const play=(text:string,audioType:AudioType)=>{
    if(busy&&state.request?.normalizedText===text){stop();return}
    void speak({text,type:audioType,...(listening&&trainingRate!==null?{speed:trainingRate}:{})});
  };
  const status=state.status==='error'?state.message:state.status==='resolving'?'正在准备语音…':state.status==='playing'?`正在播放 · ${state.source==='browser-fallback'?'系统备用语音':'Edge TTS'}`:state.status==='completed'?`播放完成 · ${state.source==='browser-fallback'?'系统备用语音':'Edge TTS'}`:state.status==='stopped'?'已停止':'';
  const audioButton=(text:string,audioType:AudioType,label:string)=>{
    const active=busy&&state.request?.normalizedText===text;
    return <button className="button secondary" type="button" disabled={!ready} onClick={()=>play(text,audioType)}><Volume2 size={17}/>{active?'停止播放':label}</button>;
  };
  if(finished)return <section className="exam-intro"><span className="exam-icon"><CheckCircle2 size={38}/></span><h2>今天，又向前了一小步。</h2><p>你已完成 5 次模拟练习。谢谢你给英语留出这段时间。</p><div className="completion-actions"><Link className="button" href="/">回到今日学习 <ArrowRight size={18}/></Link><button className="button secondary" onClick={()=>{setFinished(false);setStep(1);setChecked(false);setAnswer('');setRecall(false)}}>再体验一次</button></div><small className="honest-note">原型完成页 · 不计入真实进度或等级</small></section>;
  return <div className="practice-layout"><section className="exercise"><div className="exercise-top"><span>{vocab?'词汇记忆':speech?'情景表达':pronounce?'音素训练':type==='exam'?'模拟测验 · 听力':'听懂日常'} · {step} / 5</span><span><Clock size={14}/> 约 5 分钟</span></div><div className="progress-bar"><span style={{width:`${step*20}%`}}/></div><div className="exercise-content"><span className="exercise-symbol">{speech?<Mic/>:pronounce?<AudioLines/>:vocab?<BookOpen/>:<Headphones/>}</span><h2>{vocab?'给好奇心，多一点空间。':speech?'聊聊你的闲暇时光':pronounce?'让 /θ/ 的声音更清晰':'A coffee, please.'}</h2><p>{vocab?'读一读这个词，再试着拼写它。':speech?'想象你刚认识了一位新朋友，试着回答：':pronounce?'舌尖轻放在上下齿之间，轻轻送气。':'听一段咖啡店对话，选出客人想要的饮品。'}</p>
    {vocab?<div className="word-display"><strong>{recall?'好奇的':'curious'}</strong><span>{recall?'试着回忆刚才的单词':'/ˈkjʊriəs/ · adj. 好奇的'}</span></div>:speech?<blockquote>“What do you enjoy doing<br/>in your free time?”</blockquote>:pronounce?<div className="word-display"><strong>think <span>/θɪŋk/</span></strong><span>“I think it’s a good idea.”</span></div>:<div className={'waveform '+(state.status==='playing'?'playing':'')}>{Array.from({length:38},(_,i)=><i key={i} style={{height:12+(i*17%43)}}/>)}</div>}
    {listening&&<div className="audio-rate"><label htmlFor="exercise-rate">这题的语速</label><select id="exercise-rate" value={trainingRate??'default'} onChange={event=>{stop();setTrainingRate(event.target.value==='default'?null:Number(event.target.value))}}><option value="default">跟随全站 · {preference.rate}×</option>{[0.7,0.85,1,1.15].map(rate=><option key={rate} value={rate}>{rate}×</option>)}</select></div>}
    <div className="audio-actions">{pronounce?<>{audioButton('think','word','听示例词 think')}{audioButton('I think it is a good idea.','sentence','听例句')}</>:vocab?<>{audioButton('curious','word','听单词 / 拼写提示')}{audioButton('Stay curious about the world.','sentence','听例句')}</>:speech?<>{audioButton('In my free time, I enjoy listening to music.','sentence','听标准示范')}{audioButton('What do you enjoy doing in your free time?','sentence','听跟读内容')}</>:audioButton(DIALOGUE,'sentence',type==='exam'?'播放考试听力':'播放听力对话')}{busy&&<button className="text-link audio-stop" type="button" onClick={stop}>停止</button>}</div>
    {status&&<p className={state.status==='error'?'audio-notice audio-error':'audio-notice'} role="status">{status}</p>}
    {(speech||pronounce)?<><div className="sample-box"><strong>跟读小提示</strong><p>{speech?'In my free time, I enjoy listening to music. It helps me relax.':'注意 think 和 sink 的区别。/θ/ 需要让舌尖轻轻碰到牙齿。'}</p></div><button className="button" onClick={()=>setChecked(true)}><Mic size={18}/>体验{speech?'口语':'跟读'}反馈</button><small className="honest-note">原型演示：不会开启麦克风或进行真实评分</small></>:vocab?<div className="spelling"><button className="text-link" onClick={()=>setRecall(!recall)}>{recall?'需要一点提示':'我记住了，试着回忆'}</button><label htmlFor="spelling">输入「好奇的」的英文单词</label><input id="spelling" value={answer} onChange={e=>{setAnswer(e.target.value);setChecked(false)}} placeholder="输入英文单词" autoComplete="off" onKeyDown={e=>{if(e.key==='Enter'&&answer.trim())setChecked(true)}}/></div>:<div className="answer-options" role="radiogroup" aria-label="客人想要哪一种饮品？">{['A hot latte','An iced latte','A cup of tea'].map((a,i)=><label className={answer===a?'option chosen':'option'} key={a}><input type="radio" name="drink" checked={answer===a} onChange={()=>{setAnswer(a);setChecked(false)}}/><span>{String.fromCharCode(65+i)}</span>{a}</label>)}</div>}
    {!speech&&!pronounce&&<button className="button check-answer" disabled={!answer.trim()} onClick={()=>setChecked(true)}>检查答案 <ArrowRight size={17}/></button>}
    {checked&&<div role="status" className={correct?'feedback':'feedback retry'}>{correct?<CheckCircle2 size={22}/>:<RotateCcw size={22}/>}<div><strong>{speech||pronounce?'不错，愿意开口就是进步！':correct?'答对了，保持这份好奇心！':'再看一眼，你离答案很近。'}</strong><p>{speech||pronounce?'这是反馈效果演示，真实语音评估将在后续阶段考虑。':vocab?'curious · 好奇的。Stay curious about the world.':'客人说了 “Iced, please.”，所以答案是 An iced latte。'}</p><button className="text-link" onClick={()=>{if(!correct){setChecked(false);return}if(step===5){setFinished(true);return}setStep(step+1);setChecked(false);setAnswer('');setRecall(false)}}>{!correct?'再试一次':step===5?'完成本次体验':'下一题（模拟内容）'} <ArrowRight size={16}/></button></div></div>}
    {listening&&<><button className="text-link transcript" onClick={()=>setReveal(!reveal)}>{reveal?'收起':'查看'}对话文本</button>{reveal&&<p className="sample-box">— Could I have a small latte, please?<br/>— Would you like it hot or iced?<br/>— Iced, please.</p>}</>}
  </div></section><aside className="practice-aside"><h3>{type==='review'?'今天值得再见的内容':'这一小步，你会收获'}</h3><p>{speech?'用 2–3 句话介绍自己的爱好，不用担心说得不够完美。':pronounce?'分清相似的发音，让日常表达更清楚。':'从真实的小场景开始，让英语慢慢变成熟悉的声音。'}</p><div className="aside-divider"/><h3>不着急，按你的节奏来</h3><p>可以重复播放，也可以随时退出。每一次尝试都值得肯定。</p><Link href="/learn" className="text-link">返回学习路线 <ArrowRight size={15}/></Link></aside></div>;
}
