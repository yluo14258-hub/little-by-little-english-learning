'use client';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, Circle, Clock3, LockKeyhole, Play, RotateCcw } from 'lucide-react';
import { DAILY_STEPS, browserLocalDate, dailyStepStatus, emptyDailyFlowProgress, readBrowserDailyFlowProgress, saveBrowserDailyFlowProgress } from '@/lib/daily-flow';
import type { DailyFlowProgress, DailyStepId, DailyFlowState } from '@/lib/daily-flow';
import type { DashboardLearningSummary, LearningStateReadResult } from '@/lib/learning-state/types';

function routeFor(step: typeof DAILY_STEPS[number], progress: DailyFlowProgress, restart = false) {
  if (restart) return `${step.href}?flow=1`;
  const resume = progress.resume?.stepId === step.id ? progress.resume : undefined;
  return `${step.href}?flow=1${resume ? `&mode=${resume.mode}&session=${resume.sessionId}&item=${resume.index}` : ''}`;
}

export default function DailyFlow({ learningState, summary, now, timeZone }: {
  learningState: LearningStateReadResult | { status: 'loading' };
  summary?: DashboardLearningSummary;
  now?: Date;
  timeZone: string;
}) {
  const [flowState, setFlowState] = useState<DailyFlowState>({ status: 'available', progress: emptyDailyFlowProgress(browserLocalDate()) });
  const day = now ? new Intl.DateTimeFormat('zh-CN', { timeZone, year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }).format(now) : '正在读取本地日期';
  useEffect(() => {
    const refresh = () => setFlowState(readBrowserDailyFlowProgress(browserLocalDate()));
    refresh();
    const onChange = () => refresh();
    const timer=window.setInterval(refresh,30_000);
    const onVisibility=()=>{if(document.visibilityState==='visible')refresh()};
    window.addEventListener('storage', onChange);
    document.addEventListener('visibilitychange',onVisibility);
    return () => {window.removeEventListener('storage', onChange);document.removeEventListener('visibilitychange',onVisibility);window.clearInterval(timer)};
  }, []);
  const progress = flowState.status === 'available' ? flowState.progress : undefined;
  const completed = useMemo(() => new Set(progress?.completedStepIds ?? []), [progress]);
  const availableRecords = learningState.status === 'available';
  const todaySeconds = summary?.today.durationSeconds ?? 0;
  const actualDuration = todaySeconds < 60 ? `${todaySeconds} 秒` : `${Math.floor(todaySeconds / 60)} 分钟${todaySeconds % 60 ? ` ${todaySeconds % 60} 秒` : ''}`;
  const reviewHadNoItems = progress?.reviewDisposition?.localDate === browserLocalDate() && progress.reviewDisposition.outcome === 'no-items';
  const completedTargets = DAILY_STEPS.filter(step => completed.has(step.id) && !(step.id === 'review' && reviewHadNoItems)).reduce((sum, step) => sum + step.targetMinutes, 0);
  const resumable = progress?.activeStepId ? DAILY_STEPS.find(step => step.id === progress.activeStepId && step.available) : undefined;
  const firstAvailable = DAILY_STEPS.find(step => step.available && !completed.has(step.id));
  const continueStep = resumable ?? firstAvailable;
  const persistStart = (stepId: DailyStepId, restart = false) => {
    if (!progress) return;
    const step = DAILY_STEPS.find(item => item.id === stepId);
    const mode = stepId === 'pronunciation' ? 'pronunciation' : stepId === 'listening' ? 'listening' : stepId === 'review' ? 'review' : stepId === 'speaking' ? (!restart && progress.resume?.stepId === stepId ? progress.resume.mode : 'speaking-shadowing') : (!restart && progress.resume?.stepId === stepId ? progress.resume.mode : 'vocabulary');
    const next: DailyFlowProgress = {
      ...progress,
      activeStepId: stepId,
      ...(restart ? { completedStepIds: progress.completedStepIds.filter(id => id !== stepId) } : {}),
      ...(stepId === 'review' && restart ? { reviewDisposition: undefined } : {}),
      resume: !restart && progress.resume?.stepId === stepId ? progress.resume : { stepId, mode, index: 0, sessionId: globalThis.crypto?.randomUUID?.() ?? `daily-${Date.now()}` },
    };
    const saved = saveBrowserDailyFlowProgress(next);
    setFlowState(saved);
  };
  const unavailable = learningState.status !== 'available';
  const headerHint = flowState.status === 'unavailable' || flowState.status === 'invalid-data'
    ? '每日流程状态暂时无法读取，请检查本机存储后再继续。'
    : unavailable ? '学习记录不可用时不会显示已完成进度。' : '计划分钟数是建议时长；实际时长只统计前台练习记录。';
  return <div className="daily-flow-page">
    <section className="daily-flow-hero">
      <div><span className="pill">TODAY · DAILY FLOW</span><h2>今天，按自己的节奏走完几小步。</h2><p>{day}</p><small>{headerHint}</small></div>
      <div className="daily-flow-totals"><span><Clock3 size={17}/> 实际学习</span><strong>{actualDuration}</strong><span>建议计划共 50 分钟</span></div>
    </section>
    <section className="daily-flow-progress" aria-label="今日流程进度">
      <div><strong>今日流程</strong><span>已完成环节对应建议时长 {completedTargets} / 50 分钟</span></div>
      <div className="progress-bar"><span style={{ width: `${Math.min(100, completedTargets / 50 * 100)}%` }}/></div>
      <p>未开放环节不会自动跳过或计为完成；计划时间与真实学习时长分开统计。</p>
    </section>
    <section className="daily-flow-list" aria-label="每日学习环节">
      {DAILY_STEPS.map((step, index) => {
        const statusForStep=dailyStepStatus(progress,step.id);
        const done = statusForStep==='completed';
        const isResume = statusForStep==='in-progress';
        const lockedByOrder = statusForStep==='locked';
        const locked = statusForStep==='unavailable' || lockedByOrder || flowState.status !== 'available' || unavailable;
        const StateIcon = done ? CheckCircle2 : locked ? LockKeyhole : isResume ? RotateCcw : Circle;
        const noReviewItems = done && step.id === 'review' && reviewHadNoItems;
        const status = noReviewItems ? '今日无需复习' : done ? '已完成' : statusForStep==='unavailable' ? '尚未开放' : lockedByOrder ? '按顺序解锁' : isResume ? '正在进行' : locked ? '暂不可用' : '未开始';
        const href = routeFor(step, progress ?? emptyDailyFlowProgress(browserLocalDate()), done);
        const action = noReviewItems ? '查看复习状态' : done ? '再练一次' : isResume ? '继续学习' : '开始练习';
        return <article className={`daily-flow-step${done ? ' is-done' : ''}${isResume ? ' is-current' : ''}${locked ? ' is-locked' : ''}`} key={step.id}>
          <div className="daily-flow-step-icon"><StateIcon size={20}/></div>
          <div className="daily-flow-step-copy"><div><span className="daily-flow-step-number">{String(index + 1).padStart(2, '0')}</span><h3>{step.label}</h3><span className="pill">建议 {step.targetMinutes} 分钟</span></div>
            <p>{!step.available ? '这个练习需要后续正式模块提供可靠的完成事件，目前不会写入完成记录。' : step.id === 'review' ? '根据已审核词条上的真实拼写作答安排复习；今日没有到期内容时会明确显示，无需凑满建议时长。' : step.id === 'pronunciation' ? '听已审核词条的发音，并完成这组练习。跟读评分尚未接入。' : step.id === 'listening' ? '听 10 段已审核例句，选择对应的中文含义。' : step.id === 'speaking' ? '跟读或从中文回忆英文；完成录音和回听后才会记录练习。' : '学习已审核词义，或切换到拼写练习；完成每条后才会记录。'}</p>
          </div>
          <div className="daily-flow-step-action"><span className={done ? 'flow-state done' : locked ? 'flow-state locked' : 'flow-state'}>{status}</span>
            {step.available && !locked ? <Link href={href} className={done ? 'button secondary' : 'button'} onClick={() => persistStart(step.id,done)}>{done ? '再练一次' : action}<ArrowRight size={17}/></Link> : <span className="flow-locked-note">{lockedByOrder ? '完成前一环节后开放' : '等待后续阶段接入'}</span>}
          </div>
        </article>;
      })}
    </section>
    <p className="daily-flow-footnote">已记录今日实际活动：{availableRecords ? summary?.today.activityCount ?? 0 : '暂不可用'} 次。{continueStep ? ` 当前建议先${resumable ? '继续' : '开始'}「${continueStep.label}」。` : '今天已完成所有当前可用环节。'}</p>
    {continueStep && !completed.has(continueStep.id) && flowState.status==='available' && !unavailable && <Link href={routeFor(continueStep, progress ?? emptyDailyFlowProgress(browserLocalDate()))} className="daily-flow-mobile-continue" onClick={() => persistStart(continueStep.id)}><Play size={18}/> {resumable ? '继续今天的学习' : '开始今天的学习'} <ArrowRight size={18}/></Link>}
  </div>;
}
