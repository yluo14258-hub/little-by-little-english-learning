'use client';
import Link from 'next/link';
import {ArrowRight,ArrowUpRight,BookOpen,CheckCircle2,Clock,Flame,Headphones,Mic} from 'lucide-react';
import {localDateKey} from '@/lib/learning-state/date';
import type {DashboardLearningSummary,LearningStateReadResult} from '@/lib/learning-state/types';

function duration(seconds:number):string {
  if(seconds<=0)return '0 分钟';
  if(seconds<60)return `${Math.floor(seconds)} 秒`;
  const minutes=Math.floor(seconds/60);
  const remainder=seconds%60;
  return remainder>=30?`${minutes+1} 分钟`:`${minutes} 分钟`;
}

function dateLabel(date:Date,timeZone:string):string {
  return new Intl.DateTimeFormat('zh-CN',{timeZone,month:'long',day:'numeric',weekday:'long'}).format(date);
}

export default function Dashboard({
  state,summary,now,timeZone,
}:{state:LearningStateReadResult|{status:'loading'};summary?:DashboardLearningSummary;now?:Date;timeZone:string}) {
  const available=state.status==='available';
  const days=['一','二','三','四','五','六','日'];
  const week=summary?.durationByDayThisWeek??[];
  const weekDates=week.map(row=>row.date);
  const todayKey=now?localDateKey(now,timeZone):undefined;
  const moduleNames:Record<string,string>={learn:'学习路线',vocabulary:'词汇',spelling:'拼写',pronunciation:'发音',ipa:'音标',listening:'听力',speaking:'口语',review:'复习',exam:'测验'};
  const weekLabel=(date:string)=>new Intl.DateTimeFormat('zh-CN',{timeZone:'UTC',weekday:'short'}).format(new Date(`${date}T12:00:00Z`)).replace('周','');
  const streak=summary?.streakDays;
  const error=state.status==='unavailable'||state.status==='invalid-data'||state.status==='unsupported-version';
  const recordStatus=available?'学习记录已就绪':state.status==='loading'?'正在读取本机记录':'学习记录暂不可用';
  const problem=state.status==='unavailable'
    ?'本机暂时无法读取学习记录，恢复存储权限后再试。'
    :state.status==='invalid-data'
      ?'本机学习记录格式无法识别，暂不显示统计。'
      :state.status==='unsupported-version'
        ?'学习记录版本较新，当前版本暂时无法读取。'
        :'';
  return <>
    <div className="greeting"><div><h1>Hi, Lin. 今天也进步一点<span className="heading-dot">.</span></h1><p>每一次真实练习，都会成为看得见的积累。</p></div><span className="date">{now?dateLabel(now,timeZone):'读取本机日期'}</span></div>
    <div className="home-grid"><div className="home-primary">
      <section className="hero"><div className="hero-copy"><span className="pill light"><span className="live-dot"/> {recordStatus}</span><h2>一步一步，<br/>留下真实进步。</h2><p>教材内容与学习记录分开管理。<br/><span>从每日流程开始；完成真实练习后，记录会自动更新。</span></p><Link className="button" href="/today">开始今天的学习 <ArrowRight size={18}/></Link><div className="hero-bottom"><Clock size={14}/> 学习时长只统计实际练习</div></div><div className="type-art" aria-hidden="true"><div className="speech speech-one">One<span>step at a time.</span></div><div className="speech speech-two">Small steps count.</div><div className="art-star">✳</div><span className="art-caption">LEARNING, AT YOUR PACE</span></div></section>
      <section className="today"><div className="section-title"><h2>今天的真实记录</h2><span>{available?`${summary?.today.activityCount??0} 次活动`:'等待读取'}</span></div>
        {error?<div className="empty" role="status"><p>{problem}</p></div>:state.status==='loading'?<div className="empty" role="status"><p>正在读取本机学习记录…</p></div>:state.status==='available'&&(!state.hasStoredData||!summary?.today.activityCount)?<div className="empty"><CheckCircle2 size={25}/><p>今天还没有学习记录。开始真实练习后，时长、内容和练习结果会从活动中累积。</p></div>:<div className="practice-links">
          <div className="practice-link peach"><Clock size={24}/><div><h3>{duration(summary?.today.durationSeconds??0)}</h3><p>今日学习时长</p></div></div>
          <div className="practice-link lilac"><BookOpen size={24}/><div><h3>{summary?.today.learningItemCount??0}</h3><p>今日接触的不同义项</p></div></div>
          <div className="practice-link peach"><BookOpen size={24}/><div><h3>{summary?.today.entryCount??0}</h3><p>今日接触的不同词条</p></div></div>
        </div>}
        {available&&summary&&Object.keys(summary.today.moduleActivityCounts).length>0&&<div className="module-summary" aria-label="今日分模块活动">{Object.entries(summary.today.moduleActivityCounts).map(([module,count])=><span key={module}>{moduleNames[module]??module} <strong>{count}</strong></span>)}</div>}
      </section>
      <section><div className="section-title"><h2>换个方式，练一点</h2><Link href="/learn">查看学习路线 <ArrowUpRight size={16}/></Link></div><div className="practice-links"><Link href="/listening" className="practice-link peach"><Headphones size={26}/><div><h3>把耳朵交给英语</h3><p>一段咖啡店里的小对话</p><span>听力体验 <ArrowRight size={16}/></span></div></Link><Link href="/speaking" className="practice-link lilac"><Mic size={26}/><div><h3>先开口，再完美</h3><p>用三句话介绍自己</p><span>口语体验 <ArrowRight size={16}/></span></div></Link></div></section>
    </div><aside className="home-secondary">
      <section className="streak-card"><div className="section-title"><h2>连续学习</h2><Flame className="orange" size={23}/></div><div className="streak-total">{available?streak:'—'} <span>天</span></div><div className="week">{days.map((day,index)=>{const date=weekDates[index];const active=!!date&&summary?.activeDaysThisWeek.includes(date);return <div key={date??day}><small>{date?weekLabel(date):day}</small><span className={active?(date===todayKey?'day today-day':'day'):'day'}>{active?<CheckCircle2 size={15}/>:<span>·</span>}</span></div>})}</div><p>{error?problem:available&&summary?.activeDaysThisWeek.length?`本周有 ${summary.activeDaysThisWeek.length} 天记录到学习活动。`:'完成一次真实学习活动后，这里会开始记录连续天数。'}</p></section>
      <section className="level-card"><div className="section-title"><h2>累计作答正确率 · 分模块</h2><ArrowUpRight size={19}/></div>{available&&summary&&Object.entries(summary.accuracyByModule).some(([,value])=>value?.total)?<div>{Object.entries(summary.accuracyByModule).filter(([,value])=>value?.total).map(([module,value])=><div className="level-note" key={module}><span>{moduleNames[module]??module}</span><strong>{value?.percentage}% · {value?.correct}/{value?.total}</strong></div>)}</div>:<div className="level-line"><strong>—</strong><span>{error?'数据暂不可用':'尚无作答记录'}</span></div>}<p className="honest-note">正确率按模块分别统计，不混合不同题型；复习表现不等同于长期掌握。无作答时不显示百分比。</p><Link href="/progress" className="text-link">查看统计说明 <ArrowRight size={16}/></Link></section>
      <section className="daily-word"><span>学习记录口径</span><h2>一次练习，<br/>一个真实事件。</h2><p>打开页面不算学习。完成练习或提交作答后，后续学习流程会按稳定义项 ID 保存。</p><small>Entry 与 LearningItem 分别记录</small></section>
    </aside></div>
  </>;
}
