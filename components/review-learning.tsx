'use client';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, Clock3, RotateCcw, Volume2 } from 'lucide-react';
import { usePreferredAudio } from '@/hooks/use-audio-preference';
import type { LearningContentRecord } from '@/lib/content/repository';
import { browserLocalDate, dailyStepStatus, readBrowserDailyFlowProgress, saveBrowserDailyFlowProgress } from '@/lib/daily-flow';
import type { DailyFlowProgress, DailyStepId } from '@/lib/daily-flow';
import { createReviewQueue, reviewTargetKey } from '@/lib/review/scheduler';
import type { ReviewQueueSnapshot, ReviewTarget } from '@/lib/review/scheduler';
import { createBrowserLearningStateRepository, createLearningActivity } from '@/lib/learning-state/repository';
import { getSpellingHint } from '@/lib/vocabulary/spelling-hint';
import styles from './review-learning.module.css';

const SESSION_PREFIX = 'little-by-little.review-session.v1:';
const makeId = () => globalThis.crypto?.randomUUID?.() ?? `review-${Date.now()}-${Math.random().toString(36).slice(2)}`;
type SavedSession = {
  version: 1; localDate: string; sessionId: string; queueKeys: string[]; currentKey?: string;
  answerDraft: string; answerViewed: boolean; answerVisible: boolean;
};
type Gate = 'loading' | 'ready' | 'locked' | 'completed' | 'unavailable' | 'error';

function sessionKey(day: string) { return `${SESSION_PREFIX}${day}`; }
function readSession(day: string): SavedSession | undefined {
  try {
    const raw = window.localStorage.getItem(sessionKey(day));
    if (!raw) return undefined;
    const value = JSON.parse(raw) as Partial<SavedSession>;
    if (value.version !== 1 || value.localDate !== day || typeof value.sessionId !== 'string' ||
        !Array.isArray(value.queueKeys) || value.queueKeys.some(key => typeof key !== 'string') ||
        typeof value.answerDraft !== 'string' || typeof value.answerViewed !== 'boolean' || typeof value.answerVisible !== 'boolean' ||
        (value.currentKey !== undefined && typeof value.currentKey !== 'string')) return undefined;
    return value as SavedSession;
  } catch { return undefined; }
}
function saveSession(value: SavedSession) {
  try { window.localStorage.setItem(sessionKey(value.localDate), JSON.stringify(value)); } catch { /* the learning record remains authoritative */ }
}
function normalized(value: string) { return value.trim().normalize('NFKC').toLowerCase(); }

export default function ReviewLearning({ records, dailyFlow = false, initialSessionId }: {
  records: LearningContentRecord[]; dailyFlow?: boolean; initialSessionId?: string;
}) {
  const [gate, setGate] = useState<Gate>('loading');
  const [snapshot, setSnapshot] = useState<ReviewQueueSnapshot>();
  const [session, setSession] = useState<SavedSession>();
  const [currentKey, setCurrentKey] = useState<string>();
  const [answer, setAnswer] = useState('');
  const [answerViewed, setAnswerViewed] = useState(false);
  const [answerVisible, setAnswerVisible] = useState(false);
  const [wrongAttempts, setWrongAttempts] = useState(0);
  const [attemptNumber, setAttemptNumber] = useState(0);
  const [checked, setChecked] = useState(false);
  const [lastCorrect, setLastCorrect] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [progress, setProgress] = useState<DailyFlowProgress>();
  const [completedDisposition, setCompletedDisposition] = useState<'completed' | 'no-items'>();
  const writing = useRef(false);
  const elapsed = useRef(0);
  const activeSince = useRef<number | undefined>(undefined);
  const { state: audioState, busy, speak, stop, ready } = usePreferredAudio();
  const repository = useMemo(() => createBrowserLearningStateRepository(), []);
  const targetByKey = useMemo(() => {
    const map = new Map<string, ReviewTarget>();
    if (!snapshot) return map;
    for (const target of [...snapshot.due, ...snapshot.processedToday, ...snapshot.needsReinforcement, ...snapshot.notDue]) map.set(target.key, target);
    return map;
  }, [snapshot]);
  const target = currentKey ? targetByKey.get(currentKey) : undefined;
  const record = target?.record;
  const hint = record ? getSpellingHint(record.entry.text, wrongAttempts) : undefined;
  const hintForThisAttempt = !wrongAttempts ? 0 : (record ? getSpellingHint(record.entry.text, wrongAttempts)?.level ?? 3 : 0);
  const correct = !!record && normalized(answer) === record.entry.normalizedText;
  const audioStatus = audioState.status === 'error' ? audioState.message
    : audioState.status === 'resolving' ? '正在准备语音…'
      : audioState.status === 'playing' ? `正在播放 · ${audioState.source === 'browser-fallback' ? '浏览器备用语音' : 'Edge TTS'}`
        : audioState.status === 'completed' ? '播放完成' : audioState.status === 'stopped' ? '已停止' : '';

  const getSnapshot = useCallback(() => {
    const state = repository.load();
    if (state.status !== 'available') return { state, queue: undefined } as const;
    return { state, queue: createReviewQueue(records, state.document.activities, { now: new Date(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' }) } as const;
  }, [records, repository]);

  const writeDailyProgress = useCallback((next: DailyFlowProgress) => {
    const saved = saveBrowserDailyFlowProgress(next);
    if (saved.status !== 'available') { setSaveMessage('复习记录已保存，但每日流程位置无法保存。请返回后重试。'); return false; }
    setProgress(saved.progress); window.dispatchEvent(new Event('little-by-little:daily-flow-change')); return true;
  }, []);

  const finishDaily = useCallback((outcome: 'completed' | 'no-items', current: DailyFlowProgress) => {
    const day = browserLocalDate();
    const next: DailyFlowProgress = {
      ...current, activeStepId: undefined, resume: undefined,
      completedStepIds: [...new Set<DailyStepId>([...current.completedStepIds, 'review'])],
      reviewDisposition: { localDate: day, outcome },
    };
    if (writeDailyProgress(next)) { setCompletedDisposition(outcome); setGate('completed'); }
    else setGate('unavailable');
  }, [writeDailyProgress]);

  useEffect(() => {
    if (gate !== 'loading') return;
    const day = browserLocalDate();
    let currentProgress: DailyFlowProgress | undefined;
    if (dailyFlow) {
      const flow = readBrowserDailyFlowProgress(day);
      if (flow.status !== 'available') { setGate('unavailable'); return; }
      const status = dailyStepStatus(flow.progress, 'review');
      if (status === 'locked' || status === 'unavailable') { setProgress(flow.progress); setGate('locked'); return; }
      if (status === 'completed') {
        setProgress(flow.progress);
        setCompletedDisposition(flow.progress.reviewDisposition?.localDate === day ? flow.progress.reviewDisposition.outcome : 'completed');
        setGate('completed'); return;
      }
      currentProgress = flow.progress;
    }
    const loaded = getSnapshot();
    if (!loaded.queue || loaded.state.status !== 'available') { setGate(loaded.state.status === 'unavailable' ? 'unavailable' : 'error'); return; }
    const queue = loaded.queue;
    setSnapshot(queue);
    const saved = readSession(day);
    const map = new Map([...queue.due, ...queue.processedToday, ...queue.needsReinforcement, ...queue.notDue].map(item => [item.key, item]));
    const dueKeys = new Set(queue.due.map(item => item.key));
    const processedToday = new Set(queue.processedToday.map(item => item.key));
    const queueKeys = [...new Set([...(saved?.queueKeys ?? []), ...queue.due.map(item => item.key)])].filter(key => map.has(key));
    const currentSavedKey = saved?.currentKey;
    const currentSavedIsStillActive = !!currentSavedKey && map.has(currentSavedKey) &&
      (dueKeys.has(currentSavedKey) || processedToday.has(currentSavedKey));
    const nextKey = currentSavedIsStillActive ? currentSavedKey : queueKeys.find(key => dueKeys.has(key)) ?? queue.due[0]?.key;
    const sessionId = saved?.sessionId ?? initialSessionId ?? makeId();
    const nextSession: SavedSession = {
      version: 1, localDate: day, sessionId, queueKeys,
      ...(nextKey ? { currentKey: nextKey } : {}),
      answerDraft: currentSavedIsStillActive ? saved?.answerDraft ?? '' : '',
      answerViewed: currentSavedIsStillActive ? saved?.answerViewed ?? false : false,
      answerVisible: currentSavedIsStillActive ? saved?.answerVisible ?? false : false,
    };
    setSession(nextSession);
    if (nextSession.queueKeys.length || nextSession.currentKey) saveSession(nextSession);
    setCurrentKey(nextKey); setAnswer(nextSession.answerDraft); setAnswerViewed(nextSession.answerViewed); setAnswerVisible(nextSession.answerVisible);
    if (nextKey) {
      const attempts = loaded.state.document.activities.filter(row => row.module === 'review' && row.learningItemId &&
        reviewTargetKey(row.learningItemId) === nextKey && row.review?.sessionId === sessionId && row.answer)
        .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.id.localeCompare(b.id));
      const wrong = attempts.filter(row => row.answer?.correct === false).length;
      const latest = attempts.at(-1);
      setWrongAttempts(wrong); setAttemptNumber(attempts.length); setChecked(!!latest); setLastCorrect(!!latest?.answer?.correct);
      setAnswerViewed(nextSession.answerViewed || attempts.some(row => row.review?.answerViewed));
      if (dailyFlow && currentProgress) {
        const active: DailyFlowProgress = {
          ...currentProgress, activeStepId: 'review',
          resume: { stepId: 'review', mode: 'review', index: queueKeys.indexOf(nextKey), sessionId },
        };
        writeDailyProgress(active);
      }
      setGate('ready');
      return;
    }
    if (dailyFlow && currentProgress) {
      const hadReviewToday = queue.processedToday.length > 0;
      finishDaily(hadReviewToday ? 'completed' : 'no-items', currentProgress);
    } else setGate('ready');
  // The persisted local session is reconciled once on entry; later changes happen through explicit actions.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dailyFlow, finishDaily, gate, getSnapshot, initialSessionId, records.length, writeDailyProgress]);

  useEffect(() => {
    if (gate !== 'ready' || !session) return;
    const next: SavedSession = { ...session, currentKey, answerDraft: answer, answerViewed, answerVisible };
    if (next.queueKeys.length || next.currentKey) saveSession(next);
  }, [gate, session, currentKey, answer, answerViewed, answerVisible]);

  useEffect(() => {
    if (gate !== 'ready') return;
    elapsed.current = 0;
    activeSince.current = document.visibilityState === 'visible' && document.hasFocus() ? performance.now() : undefined;
    const pause = () => { if (activeSince.current !== undefined) elapsed.current += (performance.now() - activeSince.current) / 1000; activeSince.current = undefined; };
    const resume = () => { if (document.visibilityState === 'visible' && document.hasFocus() && activeSince.current === undefined) activeSince.current = performance.now(); };
    const visibility = () => document.visibilityState === 'hidden' ? pause() : resume();
    document.addEventListener('visibilitychange', visibility); window.addEventListener('blur', pause); window.addEventListener('focus', resume);
    return () => { pause(); document.removeEventListener('visibilitychange', visibility); window.removeEventListener('blur', pause); window.removeEventListener('focus', resume); };
  }, [gate, currentKey, attemptNumber]);
  useEffect(() => () => stop(), [stop]);

  function saveActiveProgress(index: number) {
    if (!dailyFlow || !progress || !session) return true;
    const next: DailyFlowProgress = {
      ...progress, activeStepId: 'review',
      resume: { stepId: 'review', mode: 'review', index, sessionId: session.sessionId },
    };
    return writeDailyProgress(next);
  }

  function submitAnswer() {
    if (!record || !session || !answer.trim() || checked || writing.current) return;
    writing.current = true;
    const number = attemptNumber + 1;
    const durationSeconds = Math.max(0, Math.floor(elapsed.current + (activeSince.current === undefined ? 0 : (performance.now() - activeSince.current) / 1000)));
    const activity = createLearningActivity({
      module: 'review', entryId: record.entry.id, learningItemId: record.item.id,
      answer: { correct }, durationSeconds,
      review: { practiceType: 'spelling', sessionId: session.sessionId, hintLevel: hintForThisAttempt as 0 | 1 | 2 | 3, answerViewed },
    }, { id: `review:${session.sessionId}:${target!.key}:${number}` });
    const result = repository.append(activity);
    writing.current = false;
    if (result.status !== 'saved') { setSaveMessage('复习作答未能保存，本题没有推进。请检查本机学习记录后重试。'); return; }
    const loaded = getSnapshot();
    if (loaded.queue) setSnapshot(loaded.queue);
    setAttemptNumber(number); setChecked(true); setLastCorrect(correct); setSaveMessage('本次真实复习作答已保存。');
    if (!correct) setWrongAttempts(value => value + 1);
    elapsed.current = 0; activeSince.current = document.visibilityState === 'visible' && document.hasFocus() ? performance.now() : undefined;
  }

  function retryCurrent() {
    if (!target || writing.current) return;
    if (answerVisible) return;
    setAnswer(''); setChecked(false); setLastCorrect(false); setSaveMessage('');
    activeSince.current = document.visibilityState === 'visible' && document.hasFocus() ? performance.now() : undefined;
    elapsed.current = 0;
  }

  function continueQueue() {
    if (!session || !snapshot || !progress && dailyFlow) return;
    stop();
    const loaded = getSnapshot();
    if (loaded.state.status !== 'available' || !loaded.queue) { setSaveMessage('无法读取最新复习队列；当前页面不会推进。'); return; }
    const nextSnapshot = loaded.queue; setSnapshot(nextSnapshot);
    const processed = new Set(nextSnapshot.processedToday.map(item => item.key));
    const queueKeys = [...new Set([...session.queueKeys, ...nextSnapshot.due.map(item => item.key)])];
    const nextKey = nextSnapshot.due.find(item => !processed.has(item.key))?.key;
    const nextSession: SavedSession = {
      ...session, queueKeys, ...(nextKey ? { currentKey: nextKey } : { currentKey: undefined }),
      answerDraft: '', answerViewed: false, answerVisible: false,
    };
    setSession(nextSession); saveSession(nextSession); setAnswer(''); setAnswerViewed(false); setAnswerVisible(false);
    setWrongAttempts(0); setAttemptNumber(0); setChecked(false); setLastCorrect(false); setSaveMessage(''); setCurrentKey(nextKey);
    if (!nextKey) {
      if (dailyFlow && progress) finishDaily(queueKeys.some(key => processed.has(key)) ? 'completed' : 'no-items', progress);
      return;
    }
    if (!saveActiveProgress(queueKeys.indexOf(nextKey))) return;
    activeSince.current = document.visibilityState === 'visible' && document.hasFocus() ? performance.now() : undefined; elapsed.current = 0;
  }

  function playWord() {
    if (!record || !ready) return;
    if (busy && audioState.request?.normalizedText === record.entry.text.toLowerCase()) { stop(); return; }
    void speak({ text: record.entry.text, type: 'word' });
  }

  function viewAnswer() {
    if (!record || wrongAttempts < 3) return;
    setAnswerViewed(true); setAnswerVisible(true); setSaveMessage('答案辅助状态已保存在本机复习会话中。');
  }

  function hideAnswer() {
    setAnswerVisible(false); setAnswer(''); setChecked(false); setLastCorrect(false); setSaveMessage('已隐藏答案，请重新输入完整单词。');
    activeSince.current = document.visibilityState === 'visible' && document.hasFocus() ? performance.now() : undefined; elapsed.current = 0;
  }

  const queuePosition = useMemo(() => session && currentKey ? session.queueKeys.indexOf(currentKey) + 1 : 0, [currentKey, session]);
  const dueCount = snapshot?.due.length ?? 0;
  const reinforcementCount = snapshot?.needsReinforcement.length ?? 0;

  if (gate === 'loading') return <section className={styles.empty} role="status">正在读取本机复习记录…</section>;
  if (gate === 'unavailable' || gate === 'error') return <section className={styles.empty} role="status"><h2>复习记录暂时无法读取</h2><p>没有可靠的学习历史时，网站不会生成复习题。请检查本机学习记录后重试。</p><Link className="button secondary" href={dailyFlow ? '/today' : '/progress'}>返回{dailyFlow ? '每日流程' : '统计'} <ArrowLeft size={16}/></Link></section>;
  if (gate === 'locked') return <section className={styles.empty}><h2>先完成前面的学习环节</h2><p>每日复习会在发音、词汇与拼写、听力和口语环节完成后开放。</p><Link className="button secondary" href="/today">返回每日流程 <ArrowLeft size={16}/></Link></section>;
  if (gate === 'completed') return <section className={styles.empty}><CheckCircle2 size={32}/><h2>{completedDisposition === 'no-items' ? '今日无需复习' : '今日复习环节已处理'}</h2><p>{completedDisposition === 'no-items' ? '目前没有已到期且有真实学习依据的拼写内容。没有生成额外学习记录或学习时长。' : '今天的到期复习作答已保存。需要加强的项目会按计划在后续学习日再次出现。'}</p><Link className="button" href="/today">返回每日流程 <ArrowRight size={16}/></Link></section>;
  if (!record || !target || !session) return <section className={styles.empty}><h2>今日暂无待复习内容</h2><p>复习只从已审核内容和真实拼写作答生成。没有到期项目时，不会随机加入新词。</p><p className={styles.stats}>需要加强 {reinforcementCount} 项 · 尚未到期 {snapshot?.notDue.length ?? 0} 项</p>{dailyFlow ? <Link className="button" href="/today">返回每日流程 <ArrowRight size={16}/></Link> : <Link className="button secondary" href="/vocabulary">去学习新词 <ArrowRight size={16}/></Link>}</section>;

  const entry = record.entry;
  const item = record.item;
  const showContinue = checked;
  return <div className={styles.layout}>
    <section className={styles.panel} aria-labelledby="review-title">
      <div className={styles.toolbar}><span>今日复习 · {queuePosition} / {session.queueKeys.length}</span><span>{item.cefrLevel} · 已审核</span></div>
      <div className="progress-bar" role="progressbar" aria-label="复习进度" aria-valuemin={0} aria-valuemax={Math.max(1, session.queueKeys.length)} aria-valuenow={queuePosition}><span style={{ width: `${Math.min(100, queuePosition / Math.max(1, session.queueKeys.length) * 100)}%` }}/></div>
      <div className={styles.card}>
        <span className={styles.label}><RotateCcw size={15}/> 拼写复习 · {target.need === 'needs-reinforcement' ? '需要加强' : '按计划复习中'}</span>
        <h2 id="review-title">想起这个词的完整拼写。</h2>
        <p className={styles.meaning}>{item.meaning.primaryZh}</p>
        <p className={styles.meta}>{item.partOfSpeech ?? '词性暂无'} · {item.cefrLevel}</p>
        <button className="button secondary" type="button" onClick={playWord} disabled={!ready}><Volume2 size={17}/>{busy && audioState.request?.normalizedText === entry.text.toLowerCase() ? '停止播放' : '听单词'}</button>
        {audioStatus && <p className={audioState.status === 'error' ? styles.error : styles.status} role="status">{audioStatus}</p>}
        <label className={styles.inputLabel} htmlFor="review-spelling-answer">根据中文提示，输入完整英文单词</label>
        <input id="review-spelling-answer" value={answer} onChange={event => setAnswer(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && answer.trim() && !checked) submitAnswer(); }} placeholder="输入英文单词" autoComplete="off" disabled={answerVisible || checked}/>
        <button className="button" type="button" onClick={submitAnswer} disabled={!answer.trim() || checked || writing.current || answerVisible}>提交复习答案 <ArrowRight size={17}/></button>
        {wrongAttempts > 0 && !(checked && lastCorrect) && <div className={styles.hint} role="status"><strong>第 {hint?.level ?? 3} 级提示</strong><p>{hint?.mask.split('').join(' ') ?? ''}{hint?.letterCount ? ` · 共 ${hint.letterCount} 个字母` : ''}</p>{wrongAttempts >= 3 && (answerViewed && answerVisible ? <><p>已使用答案帮助：<strong>{entry.text}</strong></p><button className="text-link" type="button" onClick={hideAnswer}>隐藏答案，重新拼写</button></> : <button className="text-link" type="button" onClick={viewAnswer}>查看正确拼写</button>)}<small>仍需完整输入；听音和查看提示不会记为答对。</small></div>}
        {checked && <div className={`${styles.feedback} ${lastCorrect ? styles.success : styles.failure}`} role="status"><strong>{lastCorrect ? '拼对了' : '这次没有拼对'}</strong><p>{lastCorrect ? answerViewed ? '已记录正确作答；因使用答案辅助，不提升复习间隔。' : hintForThisAttempt > 0 ? '已记录正确作答；因使用提示，不提升复习间隔。' : '已记录独立正确作答，将按间隔安排下一次复习。' : '错误已保存；本项今天不会强制循环，可继续尝试或先处理下一项。'}</p></div>}
        {saveMessage && <p className={styles.status} role="status">{saveMessage}</p>}
        <div className={styles.actions}>
          {!checked ? <span className={styles.status}><Clock3 size={14}/> 前台练习时长会随真实作答记录</span> : <>
            {!lastCorrect && <button className="button secondary" type="button" onClick={retryCurrent} disabled={answerVisible}>再试一次</button>}
            <button className="button" type="button" onClick={continueQueue}>继续队列 <ArrowRight size={17}/></button>
          </>}
        </div>
      </div>
    </section>
    <aside className={styles.aside}>
      <h3>这次复习怎么安排</h3>
      <p>按本机日历日期计算，基础间隔为 1、3、7 天。只有不依赖提示或答案的正确拼写，才会推进间隔。</p>
      <div className={styles.asideStats}><span>今日待复习</span><strong>{dueCount}</strong><span>需要加强</span><strong>{reinforcementCount}</strong><span>下次计划</span><strong>{target.dueDate}</strong></div>
      <p>查看答案、提示后正确或错误作答都会保留真实结果，但不会被当成独立拼对。</p>
      <Link href={dailyFlow ? '/today' : '/'} className="text-link"><ArrowLeft size={15}/> 返回{dailyFlow ? '每日流程' : '今日学习'}</Link>
    </aside>
  </div>;
}
