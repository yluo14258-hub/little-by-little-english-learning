'use client';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, Mic, MicOff, Play, RotateCcw, Volume2 } from 'lucide-react';
import { usePreferredAudio } from '@/hooks/use-audio-preference';
import { LocalRecordingPlayer } from '@/lib/audio/adapters/local-recording-player';
import type { SpeakingPracticeItem } from '@/lib/speaking/repository';
import { speakingActivityId, parseSpeakingSessionState, speakingSessionKey } from '@/lib/speaking/session';
import type { SpeakingMode, SpeakingSessionState } from '@/lib/speaking/session';
import { browserLocalDate, dailyStepStatus, readBrowserDailyFlowProgress, saveBrowserDailyFlowProgress } from '@/lib/daily-flow';
import type { DailyFlowProgress, DailyStepId, PracticeMode } from '@/lib/daily-flow';
import { createBrowserLearningStateRepository, createLearningActivity } from '@/lib/learning-state/repository';
import { useLearningState } from '@/hooks/use-learning-state';

type RecorderState = 'idle' | 'requesting' | 'recording' | 'processing' | 'ready' | 'playing' | 'error';
type DailyGate = 'checking' | 'allowed' | 'locked' | 'completed' | 'unavailable';
const makeId = () => globalThis.crypto?.randomUUID?.() ?? `speaking-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const RECORDING_LIMIT_MS = 90_000;

function supportedRecordingType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return undefined;
  return ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/ogg']
    .find(type => MediaRecorder.isTypeSupported(type));
}

export default function SpeakingLearning({ items, dailyFlow = false, initialMode, initialIndex = 0, initialSessionId }: {
  items: SpeakingPracticeItem[]; dailyFlow?: boolean; initialMode?: string; initialIndex?: number; initialSessionId?: string;
}) {
  const initialSpeakingMode: SpeakingMode = initialMode === 'speaking-recall' ? 'recall' : 'shadowing';
  const [sessionId, setSessionId] = useState(initialSessionId || makeId());
  const [mode, setMode] = useState<SpeakingMode>(initialSpeakingMode);
  const [index, setIndex] = useState(Math.min(Math.max(0, initialIndex), Math.max(0, items.length - 1)));
  const [referenceViewed, setReferenceViewed] = useState(initialSpeakingMode === 'shadowing');
  const [referenceVisible, setReferenceVisible] = useState(initialSpeakingMode === 'shadowing');
  const [recorderState, setRecorderState] = useState<RecorderState>('idle');
  const [displayMimeType, setDisplayMimeType] = useState('');
  const [recordingUrl, setRecordingUrl] = useState('');
  const [heardRecording, setHeardRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [statusMessage, setStatusMessage] = useState('');
  const [saveMessage, setSaveMessage] = useState('');
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [flowProgress, setFlowProgress] = useState<DailyFlowProgress>();
  const [finished, setFinished] = useState(false);
  const [dailyGate, setDailyGate] = useState<DailyGate>(dailyFlow ? 'checking' : 'allowed');
  const mediaRecorder = useRef<MediaRecorder | undefined>(undefined);
  const mediaStream = useRef<MediaStream | undefined>(undefined);
  const chunks = useRef<Blob[]>([]);
  const recorderGeneration = useRef(0);
  const stopTimer = useRef<number | undefined>(undefined);
  const recordingStartedAt = useRef(0);
  const localPlayer = useRef(new LocalRecordingPlayer());
  const writing = useRef(false);
  const elapsed = useRef(0);
  const activeSince = useRef<number | undefined>(undefined);
  const learning = useLearningState();
  const { state: demoState, busy: demoBusy, speak, stop: stopDemo, ready: audioReady } = usePreferredAudio();
  const item = items[index];
  const activityId = item ? speakingActivityId(sessionId, item) : '';
  const savedActivity = learning.state.status === 'available' && item
    ? learning.state.document.activities.find(row => row.id === activityId && row.module === 'speaking')
    : undefined;
  const completeCount = useMemo(() => learning.state.status === 'available'
    ? new Set(learning.state.document.activities.filter(row => row.module === 'speaking' && row.speaking?.sessionId === sessionId).map(row => row.speaking?.exampleId)).size
    : 0, [learning.state, sessionId]);

  const stopCapture = useCallback(() => {
    if (stopTimer.current) window.clearTimeout(stopTimer.current);
    stopTimer.current = undefined;
    const recorder = mediaRecorder.current;
    if (recorder && recorder.state !== 'inactive') {
      try { recorder.stop(); } catch { /* A concurrent stop is harmless. */ }
    }
    mediaStream.current?.getTracks().forEach(track => track.stop());
    mediaStream.current = undefined;
  }, []);

  const releaseRecording = useCallback(() => {
    stopCapture();
    recorderGeneration.current += 1;
    localPlayer.current.stop();
    setRecordingUrl(current => { if (current) URL.revokeObjectURL(current); return ''; });
    setHeardRecording(false);
    setRecordingSeconds(0);
    setRecorderState('idle');
  }, [stopCapture]);

  useEffect(() => {
    if (dailyFlow) {
      const current = readBrowserDailyFlowProgress(browserLocalDate());
      if (current.status !== 'available') {
        setDailyGate('unavailable'); setSessionLoaded(true); return;
      }
      const status = dailyStepStatus(current.progress, 'speaking');
      if (status === 'locked' || status === 'unavailable') {
        setDailyGate('locked'); setSessionLoaded(true); return;
      }
      if (status === 'completed') {
        setDailyGate('completed'); setSessionLoaded(true); return;
      }
      setDailyGate('allowed');
      if (current.progress.resume?.stepId === 'speaking') {
        const resume = current.progress.resume;
        setSessionId(resume.sessionId);
        setMode(resume.mode === 'speaking-recall' ? 'recall' : 'shadowing');
        setReferenceVisible(resume.mode !== 'speaking-recall');
        setIndex(Math.min(resume.index, Math.max(0, items.length - 1)));
        setFlowProgress(current.progress);
      } else if (current.status === 'available') {
        const modeId: PracticeMode = initialSpeakingMode === 'recall' ? 'speaking-recall' : 'speaking-shadowing';
        const progress = { ...current.progress, activeStepId: 'speaking' as const, resume: { stepId: 'speaking' as const, mode: modeId, index, sessionId } };
        const saved = saveBrowserDailyFlowProgress(progress);
        if (saved.status === 'available') setFlowProgress(saved.progress);
      }
    }
    setSessionLoaded(true);
  // Restore one session on mount; later navigation is saved explicitly.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!sessionLoaded || !items.length) return;
    const key = speakingSessionKey(sessionId);
    let restored: SpeakingSessionState | undefined;
    try { restored = parseSpeakingSessionState(window.localStorage.getItem(key), sessionId, items.length); } catch { /* Learning records remain authoritative. */ }
    if (restored) {
      if (!dailyFlow) { setMode(restored.mode); setIndex(restored.index); }
      setReferenceViewed(restored.referenceViewed);
      setReferenceVisible(restored.mode === 'shadowing');
      if (restored.recordingReady) setStatusMessage('页面刷新后，本地录音已清除；请重新录制后再完成这条练习。');
    }
  // Initial restore only; subsequent state changes are persisted below.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionLoaded, sessionId, items.length]);

  useEffect(() => {
    if (!sessionLoaded || !items.length) return;
    try { window.localStorage.setItem(speakingSessionKey(sessionId), JSON.stringify({ sessionId, mode, index, referenceViewed, recordingReady: Boolean(recordingUrl) } satisfies SpeakingSessionState)); } catch { /* Session position is a convenience; activity records remain authoritative. */ }
  }, [sessionLoaded, sessionId, mode, index, referenceViewed, recordingUrl, items.length]);

  useEffect(() => { setDisplayMimeType(supportedRecordingType() ?? ''); }, []);

  useEffect(() => {
    if (dailyFlow || !sessionLoaded) return;
    const params = new URLSearchParams(window.location.search);
    params.set('session', sessionId); params.set('item', String(index));
    window.history.replaceState(window.history.state, '', `${window.location.pathname}?${params.toString()}`);
  }, [dailyFlow, sessionLoaded, sessionId, index]);

  const readSeconds = useCallback(() => Math.max(1, Math.ceil(elapsed.current + (activeSince.current === undefined ? 0 : (performance.now() - activeSince.current) / 1000))), []);
  useEffect(() => {
    elapsed.current = 0;
    activeSince.current = document.visibilityState === 'visible' && document.hasFocus() ? performance.now() : undefined;
    const pause = () => { if (activeSince.current !== undefined) elapsed.current += (performance.now() - activeSince.current) / 1000; activeSince.current = undefined; };
    const resume = () => { if (document.visibilityState === 'visible' && document.hasFocus() && activeSince.current === undefined) activeSince.current = performance.now(); };
    const visibility = () => document.visibilityState === 'hidden' ? pause() : resume();
    document.addEventListener('visibilitychange', visibility); window.addEventListener('blur', pause); window.addEventListener('focus', resume);
    return () => { pause(); document.removeEventListener('visibilitychange', visibility); window.removeEventListener('blur', pause); window.removeEventListener('focus', resume); };
  }, [index, sessionId]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (recorderState === 'recording') setRecordingSeconds(Math.floor((Date.now() - recordingStartedAt.current) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [recorderState]);

  useEffect(() => {
    releaseRecording(); stopDemo();
    return () => releaseRecording();
  // A changed item or mode always discards its transient recording.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, mode]);

  useEffect(() => () => { stopDemo(); releaseRecording(); }, [releaseRecording, stopDemo]);

  async function beginRecording() {
    if (!item || recorderState === 'requesting' || recorderState === 'recording' || recorderState === 'processing') return;
    if (!window.isSecureContext && window.location.hostname !== 'localhost') {
      setRecorderState('error'); setStatusMessage('麦克风需要安全连接。请通过 HTTPS 打开网站，或在本机使用 localhost。'); return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setRecorderState('error'); setStatusMessage('此浏览器暂不支持录音。请使用最新版 Safari 或 Chrome；你仍可查看学习内容。'); return;
    }
    stopDemo();
    localPlayer.current.stop();
    if (recordingUrl) { URL.revokeObjectURL(recordingUrl); setRecordingUrl(''); }
    setHeardRecording(false); setStatusMessage(''); setSaveMessage(''); setRecorderState('requesting');
    const generation = ++recorderGeneration.current;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      if (generation !== recorderGeneration.current) { stream.getTracks().forEach(track => track.stop()); return; }
      mediaStream.current = stream;
      const mimeType = supportedRecordingType();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      chunks.current = []; mediaRecorder.current = recorder;
      recorder.ondataavailable = event => { if (event.data.size > 0) chunks.current.push(event.data); };
      recorder.onstop = () => {
        const finalType = recorder.mimeType || mimeType || chunks.current.find(chunk => chunk instanceof Blob && chunk.type)?.type || '';
        const blob = new Blob(chunks.current, finalType ? { type: finalType } : undefined);
        chunks.current = []; mediaRecorder.current = undefined;
        stream.getTracks().forEach(track => track.stop());
        if (generation !== recorderGeneration.current) return;
        if (!blob.size) { setRecorderState('error'); setStatusMessage('没有录到有效声音，请检查麦克风后重新录制。'); return; }
        const url = URL.createObjectURL(blob);
        setRecordingUrl(current => { if (current) URL.revokeObjectURL(current); return url; });
        setRecorderState('ready'); setStatusMessage('录音保存在当前页面内存中；离开或刷新页面后会清除。');
      };
      recorder.onerror = () => {
        if (generation !== recorderGeneration.current) return;
        recorderGeneration.current += 1; stopCapture();
        setRecorderState('error'); setStatusMessage('录音过程中出现问题，请重新尝试。');
      };
      recorder.start(); setRecorderState('recording'); setRecordingSeconds(0); recordingStartedAt.current = Date.now();
      stopTimer.current = window.setTimeout(() => { if (generation === recorderGeneration.current) { setStatusMessage('已达到单次 90 秒录音上限。'); stopCapture(); setRecorderState('processing'); } }, RECORDING_LIMIT_MS);
    } catch (error) {
      if (generation !== recorderGeneration.current) return;
      recorderGeneration.current += 1; stopCapture();
      setRecorderState('error');
      const name = error instanceof DOMException ? error.name : '';
      setStatusMessage(name === 'NotAllowedError' || name === 'SecurityError'
        ? '没有麦克风权限。请在浏览器地址栏的站点设置中允许麦克风，然后重新尝试。'
        : name === 'NotFoundError' ? '没有检测到麦克风设备。你仍可查看学习内容。'
          : name === 'NotReadableError' ? '麦克风可能正被其它应用占用，请关闭其它录音应用后重试。'
            : '无法启动麦克风录音。请检查设备连接和浏览器权限后重试。');
    }
  }

  function stopRecording() {
    if (recorderState !== 'recording') return;
    setRecorderState('processing');
    if (stopTimer.current) window.clearTimeout(stopTimer.current);
    stopTimer.current = undefined;
    stopCapture();
    setRecordingSeconds(Math.max(0, Math.floor((Date.now() - recordingStartedAt.current) / 1000)));
  }

  function playRecording() {
    if (!recordingUrl) return;
    stopDemo(); setHeardRecording(false); setRecorderState('playing');
    localPlayer.current.play(recordingUrl,
      () => { setRecorderState('ready'); setHeardRecording(true); setStatusMessage('已回听完整录音。你可以与参考句对照。'); },
      () => { setRecorderState('error'); setStatusMessage('录音无法回放。请重新录制，或检查浏览器的媒体播放设置。'); });
  }

  function stopRecordingPlayback() {
    localPlayer.current.stop(); setRecorderState('ready'); setHeardRecording(false);
    setStatusMessage('回听已停止。请完整回听后再确认完成。');
  }

  function saveProgress(nextIndex: number, nextMode: SpeakingMode, complete: boolean): boolean {
    if (!dailyFlow) return true;
    const current = readBrowserDailyFlowProgress(browserLocalDate());
    if (current.status !== 'available') { setSaveMessage('练习活动已保存，但每日流程位置无法保存。请返回后重试。'); return false; }
    const progress: DailyFlowProgress = complete ? {
      ...current.progress, activeStepId: undefined, resume: undefined,
      completedStepIds: [...new Set<DailyStepId>([...current.progress.completedStepIds, 'speaking'])],
    } : {
      ...current.progress, activeStepId: 'speaking',
      resume: { stepId: 'speaking', mode: nextMode === 'recall' ? 'speaking-recall' : 'speaking-shadowing', index: nextIndex, sessionId },
    };
    const saved = saveBrowserDailyFlowProgress(progress);
    setFlowProgress(saved.status === 'available' ? saved.progress : undefined);
    if (saved.status !== 'available') { setSaveMessage('练习活动已保存，但每日流程位置无法保存。请返回后重试。'); return false; }
    setSaveMessage(''); return true;
  }

  function setExerciseMode(next: SpeakingMode) {
    if (next === mode) return;
    stopDemo(); releaseRecording(); setMode(next); setReferenceVisible(next === 'shadowing'); setReferenceViewed(current => current || next === 'shadowing'); setStatusMessage(''); setSaveMessage('');
    if (dailyFlow) saveProgress(index, next, false);
  }

  function viewReference() {
    setReferenceViewed(true);
    setReferenceVisible(true);
    setSaveMessage('查看参考表达不会被记录为已完成练习。');
  }

  function confirmPractice() {
    if (!item || !recordingUrl || !heardRecording || writing.current) return;
    writing.current = true;
    const record = createLearningActivity({
      module: 'speaking', entryId: item.entryId, learningItemId: item.learningItemId,
      durationSeconds: readSeconds(),
      speaking: { sessionId, exampleId: item.id, mode, referenceViewed },
    }, { id: activityId });
    const result = createBrowserLearningStateRepository().append(record);
    writing.current = false;
    if (result.status !== 'saved') { setSaveMessage('练习记录未能保存到本机。请检查本机存储后重试。'); return; }
    setSaveMessage('这次开口练习已保存到本机；系统没有评估发音准确度。');
    const nextIndex = index + 1;
    const done = nextIndex >= items.length;
    if (!saveProgress(nextIndex, mode, done)) return;
    if (done) { releaseRecording(); setFinished(true); return; }
    setIndex(nextIndex); setReferenceViewed(mode === 'shadowing'); setReferenceVisible(mode === 'shadowing'); setStatusMessage(''); setSaveMessage(''); releaseRecording();
  }

  function goPrevious() {
    if (index <= 0) return;
    stopDemo(); releaseRecording(); setIndex(index - 1); setReferenceViewed(mode === 'shadowing'); setReferenceVisible(mode === 'shadowing'); setStatusMessage(''); setSaveMessage('');
    saveProgress(index - 1, mode, false);
  }

  function demo() {
    if (!item || demoBusy) { stopDemo(); return; }
    localPlayer.current.stop();
    void speak({ text: item.english, type: 'sentence' });
  }

  function restartRound() {
    const next = makeId();
    if (dailyFlow) {
      const current = readBrowserDailyFlowProgress(browserLocalDate());
      if (current.status !== 'available') { setSaveMessage('无法读取每日流程状态，因此不能重新开始。'); return; }
      const progress: DailyFlowProgress = {
        ...current.progress, activeStepId: 'speaking',
        completedStepIds: current.progress.completedStepIds.filter(step => step !== 'speaking'),
        resume: { stepId: 'speaking', mode: 'speaking-shadowing', index: 0, sessionId: next },
      };
      const saved = saveBrowserDailyFlowProgress(progress);
      if (saved.status !== 'available') { setSaveMessage('每日流程位置无法保存，因此不能重新开始。'); return; }
    }
    setSessionId(next); setIndex(0); setMode('shadowing'); setReferenceViewed(true); setReferenceVisible(true); setFinished(false); setSaveMessage(''); setStatusMessage('');
  }

  if (dailyGate === 'checking') return <section className="speaking-loading" role="status">正在读取今日口语练习…</section>;
  if (dailyGate === 'locked') return <section className="speaking-empty"><Mic size={30}/><h2>先完成前面的学习环节</h2><p>每日流程会按发音、词汇与拼写、听力、口语的顺序开放。回到今日流程继续即可。</p><Link className="button secondary" href="/today">返回每日流程 <ArrowLeft size={17}/></Link></section>;
  if (dailyGate === 'completed') return <section className="speaking-empty"><CheckCircle2 size={30}/><h2>今天的口语环节已完成</h2><p>已保存的练习记录会保留。若想再练，请从每日流程选择“再练一次”。</p><Link className="button secondary" href="/today">返回每日流程 <ArrowLeft size={17}/></Link></section>;
  if (dailyGate === 'unavailable') return <section className="speaking-empty"><Mic size={30}/><h2>每日流程状态暂时无法读取</h2><p>为避免绕过学习顺序或产生错误记录，请返回每日流程重试。</p><Link className="button secondary" href="/today">返回每日流程 <ArrowLeft size={17}/></Link></section>;
  if (!items.length) return <section className="speaking-empty"><Mic size={30}/><h2>已审核口语素材暂时无法读取</h2><p>目前没有可安全用于口语练习的已审核例句；草稿内容不会自动开放。</p><Link className="button secondary" href="/today">返回每日流程 <ArrowLeft size={17}/></Link></section>;
  if (finished) return <section className="speaking-finished"><CheckCircle2 size={40}/><h2>这组开口练习完成了。</h2><p>你完成了 {items.length} 条实际录音、回听和确认。记录代表完成练习，不代表系统判断你已经发音准确或掌握表达。</p><div className="speaking-actions"><Link className="button" href={dailyFlow ? '/today' : '/'}>返回{dailyFlow ? '每日流程' : '今日学习'} <ArrowRight size={17}/></Link><button className="button secondary" onClick={restartRound}>再练一轮 <RotateCcw size={16}/></button></div></section>;
  if (!item) return null;
  const mimeType = recordingUrl ? undefined : displayMimeType;
  const demoStatus = demoState.status === 'error' ? demoState.message
    : demoState.status === 'resolving' ? '正在准备英式示范语音…'
      : demoState.status === 'playing' ? `正在播放英式示范 · ${demoState.source === 'browser-fallback' ? '浏览器备用语音' : 'Edge TTS'}`
        : demoState.status === 'completed' ? '英式示范播放完成。' : '';
  const currentSaved = Boolean(savedActivity);
  return <div className="speaking-layout">
    <section className="speaking-panel" aria-labelledby="speaking-title">
      <div className="speaking-toolbar"><span>{index + 1} / {items.length} 条 · {completeCount} 条已完成</span><span>{item.cefrLevel} · {item.entryKind === 'expression' ? '日常表达' : item.entryKind === 'phrase' ? '词组' : '例句'}</span></div>
      <div className="progress-bar" role="progressbar" aria-label="练习进度" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={completeCount}><span style={{ width: `${Math.min(100, (completeCount / items.length) * 100)}%` }}/></div>
      <fieldset className="speaking-mode-picker" disabled={recorderState === 'recording' || recorderState === 'requesting' || recorderState === 'processing'}>
        <legend>选择练习方式</legend>
        <button type="button" className={mode === 'shadowing' ? 'selected' : ''} aria-pressed={mode === 'shadowing'} onClick={() => setExerciseMode('shadowing')}>跟读练习</button>
        <button type="button" className={mode === 'recall' ? 'selected' : ''} aria-pressed={mode === 'recall'} onClick={() => setExerciseMode('recall')}>中文回忆英文</button>
      </fieldset>
      <div className="speaking-content">
        <h2 id="speaking-title">{mode === 'shadowing' ? '先听一句，再跟着说。' : '先根据中文，试着说出英文。'}</h2>
        {mode === 'shadowing' ? <>
          <p className="speaking-prompt">{item.english}</p>
          <p className="speaking-translation">{item.chinese}</p>
          <button className="button secondary" type="button" onClick={demo} disabled={!audioReady || recorderState === 'recording' || recorderState === 'requesting'}><Volume2 size={17}/>{demoBusy ? '停止示范' : '听英式示范'}</button>
        </> : <>
          <p className="speaking-recall-prompt">{item.chinese}</p>
          {referenceVisible ? <div className="speaking-reference"><span>参考表达</span><strong>{item.english}</strong><button className="text-link" type="button" onClick={() => setReferenceVisible(false)}>隐藏参考表达</button><button className="button secondary" type="button" onClick={demo} disabled={!audioReady || recorderState === 'recording' || recorderState === 'requesting'}><Volume2 size={17}/>{demoBusy ? '停止示范' : '听英式示范'}</button></div> : <button className="text-link speaking-reveal" type="button" onClick={viewReference}>{referenceViewed ? '再次查看参考表达' : '查看参考表达'}</button>}
        </>}
        {demoStatus && <p className={`speaking-status${demoState.status === 'error' ? ' is-error' : ''}`} role="status">{demoStatus}</p>}
        <p className="speaking-privacy"><Mic size={15}/> 录音只在当前页面本地处理，不会上传。刷新或离开页面后会清除。</p>
        <div className={`speaking-recorder speaking-recorder-${recorderState}`}>
          <div className="speaking-recorder-heading"><strong>{recorderState === 'recording' ? '正在录音' : recorderState === 'requesting' ? '等待麦克风权限' : recorderState === 'processing' ? '正在整理录音' : recordingUrl ? '我的录音' : '准备好后开始录音'}</strong>{recorderState === 'recording' && <span aria-live="polite">{recordingSeconds} 秒 · 最多 90 秒</span>}</div>
          {recorderState === 'recording' ? <div className="speaking-live"><span className="speaking-live-dot"/> 麦克风正在使用。完成后请按停止。</div> : null}
          {recorderState === 'requesting' && <p role="status">请在浏览器弹窗中允许麦克风访问；不会启用摄像头。</p>}
          <div className="speaking-recorder-actions">
            {recorderState === 'recording' ? <button className="button speaking-stop" type="button" onClick={stopRecording}><MicOff size={17}/>停止录音</button>
              : <button className="button" type="button" onClick={beginRecording} disabled={['requesting', 'processing'].includes(recorderState)}><Mic size={17}/>{recordingUrl ? '重新录制' : '开始录音'}</button>}
            {recordingUrl && <button className="button secondary" type="button" onClick={recorderState === 'playing' ? stopRecordingPlayback : playRecording}><Play size={16}/>{recorderState === 'playing' ? '停止回听' : '回听我的录音'}</button>}
            {recordingUrl && <button className="text-link" type="button" onClick={() => { releaseRecording(); setStatusMessage('录音已清除。可以重新录制。'); }}>清除录音</button>}
          </div>
        </div>
        {statusMessage && <p className={`speaking-status${recorderState === 'error' ? ' is-error' : ''}`} role="status">{statusMessage}</p>}
        {saveMessage && <p className="learning-save-status" role="status">{saveMessage}</p>}
        {currentSaved ? <p className="speaking-done-note"><CheckCircle2 size={16}/> 本条练习已保存，不会重复计数。</p> : <button className="button speaking-complete" type="button" disabled={!recordingUrl || !heardRecording || recorderState === 'playing' || recorderState === 'recording' || recorderState === 'processing'} onClick={confirmPractice}>确认完成本条练习 <ArrowRight size={17}/></button>}
        <div className="speaking-navigation"><button className="text-link" type="button" disabled={index === 0 || recorderState === 'recording'} onClick={goPrevious}><ArrowLeft size={16}/> 上一条</button>{currentSaved && index < items.length - 1 && <button className="button secondary" type="button" onClick={() => { saveProgress(index + 1, mode, false); setIndex(index + 1); setReferenceViewed(mode === 'shadowing'); setReferenceVisible(mode === 'shadowing'); setStatusMessage(''); setSaveMessage(''); releaseRecording(); }}>下一条 <ArrowRight size={16}/></button>}{currentSaved && index === items.length - 1 && <button className="button secondary" type="button" onClick={() => { if (saveProgress(items.length, mode, true)) setFinished(true); }}>完成这一组 <ArrowRight size={16}/></button>}</div>
      </div>
    </section>
    <aside className="speaking-aside"><h3>听一听，也听听自己</h3><p>回听时留意句子的节奏和你想调整的地方。表达和参考句不同，也不代表答错。</p><div className="speaking-aside-note"><strong>这不是发音考试</strong><p>练习完成仅表示你录下并回听了一次开口练习。网站不会上传录音或自动评分。</p></div><p className="speaking-aside-note">{mimeType ? `浏览器将使用 ${mimeType} 录音格式。` : '录音格式由当前浏览器自动选择。'}</p><Link href={dailyFlow ? '/today' : '/learn'} className="text-link"><ArrowLeft size={15}/> 返回{dailyFlow ? '每日流程' : '学习路线'}</Link></aside>
  </div>;
}
