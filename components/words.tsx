'use client';
import {useState} from 'react';
import {Plus,Search,Volume2,X} from 'lucide-react';
import {initialWords} from '@/lib/data';
import {usePreferredAudio} from '@/hooks/use-audio-preference';

type WordEntry=(typeof initialWords)[number]&{example?:string};
export default function Words(){
  const [words,setWords]=useState<WordEntry[]>(initialWords);
  const [search,setSearch]=useState('');
  const [adding,setAdding]=useState(false);
  const [word,setWord]=useState('');
  const [meaning,setMeaning]=useState('');
  const [example,setExample]=useState('');
  const [error,setError]=useState('');
  const {state,busy,speak,stop,ready}=usePreferredAudio();
  const play=(text:string)=>{
    if(busy&&state.request?.normalizedText===text){stop();return}
    void speak({text,type:text.trim().includes(' ')?'sentence':'word'});
  };
  const filtered=words.filter(item=>`${item.word}${item.meaning}${item.example??''}`.toLowerCase().includes(search.toLowerCase()));
  const status=state.status==='error'?state.message:state.status==='resolving'?'正在准备语音…':state.status==='playing'?`正在播放 ${state.request?.text} · ${state.source==='browser-fallback'?'系统备用语音':'Edge TTS'}`:state.status==='completed'?`播放完成 · ${state.source==='browser-fallback'?'系统备用语音':'Edge TTS'}`:state.status==='stopped'?'已停止':'';
  return <section className="word-library"><div className="library-toolbar"><div className="search"><Search size={18}/><input aria-label="搜索单词或释义" placeholder="搜索单词或释义" value={search} onChange={event=>setSearch(event.target.value)}/></div><button className="button" onClick={()=>setAdding(value=>!value)}>{adding?<X size={18}/>:<Plus size={18}/>} {adding?'收起表单':'添加单词'}</button></div>
    {adding&&<form className="add-form" onSubmit={event=>{event.preventDefault();const value=word.trim();if(!value||!meaning.trim()){setError('请填写英文内容和中文释义。');return}if(words.some(item=>item.word.toLowerCase()===value.toLowerCase())){setError('这个内容已经在词库里了，试试其他内容。');return}setWords(current=>[...current,{word:value,meaning:meaning.trim(),example:example.trim()||undefined,phonetic:'自定义内容',tag:'我的收藏'}]);setWord('');setMeaning('');setExample('');setError('');setAdding(false)}}><label>英文单词或短语<input value={word} maxLength={120} onChange={event=>setWord(event.target.value)} placeholder="例如：interoperability 或 work with clients"/></label><label>中文释义<input value={meaning} maxLength={80} onChange={event=>setMeaning(event.target.value)} placeholder="例如：互操作性"/></label><label>英文例句（选填）<input value={example} maxLength={300} onChange={event=>setExample(event.target.value)} placeholder="例如：Clear communication matters."/></label><button className="button" type="submit">加入词库</button>{error&&<p role="alert">{error}</p>}</form>}
    <div className="section-title"><h2>我的收藏 <span className="muted">{words.length}</span></h2><span>本次页面内可添加 · 离开或刷新后重置</span></div>
    {status&&<p className={state.status==='error'?'audio-notice audio-error':'audio-notice'} role="status">{status}</p>}
    <div className="word-table">{filtered.map(item=><div className="word-row" key={item.word}><div><strong>{item.word}</strong><small>{item.phonetic}</small>{item.example&&<p className="word-example">{item.example}</p>}</div><span>{item.meaning}</span><span className="pill">{item.tag}</span><div className="word-audio"><button type="button" disabled={!ready} aria-label={`播放 ${item.word}`} onClick={()=>play(item.word)}><Volume2 size={16}/><span>{busy&&state.request?.normalizedText===item.word?'停止':'播放'}</span></button>{item.example&&<button type="button" disabled={!ready} aria-label={`播放例句 ${item.example}`} onClick={()=>play(item.example!)}><Volume2 size={16}/><span>例句</span></button>}</div></div>)}</div>
    {!filtered.length&&<div className="empty"><Search/><h3>还没找到这个单词</h3><p>换个关键词，或把它加入你的词库。</p><button className="button secondary" onClick={()=>setSearch('')}>清除搜索</button></div>}
  </section>;
}
