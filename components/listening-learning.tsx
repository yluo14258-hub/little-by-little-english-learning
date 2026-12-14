'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, Headphones, RotateCcw, Volume2 } from 'lucide-react';
import { usePreferredAudio } from '@/hooks/use-audio-preference';
import type { ListeningQuestion } from '@/lib/listening/repository';
import { canRevealChallengeOptions, DEFAULT_LISTENING_SPEED, isListeningMode, isListeningSpeed, listeningSessionSettingsKey, LISTENING_MODES, LISTENING_SPEEDS, parseListeningSessionSettings, shouldShowListeningOptions } from '@/lib/listening/session-settings';
import type { ListeningMode, ListeningSpeed } from '@/lib/listening/session-settings';
import { browserLocalDate, readBrowserDailyFlowProgress, saveBrowserDailyFlowProgress } from '@/lib/daily-flow';
import type { DailyFlowProgress, DailyStepId } from '@/lib/daily-flow';
import { createBrowserLearningStateRepository, createLearningActivity } from '@/lib/learning-state/repository';
import { useLearningState } from '@/hooks/use-learning-state';

const makeId = () => globalThis.crypto?.randomUUID?.() ?? `listening-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export default function ListeningLearning({ questions, dailyFlow = false, initialIndex = 0, initialSessionId, initialMode }: {
  questions: ListeningQuestion[]; dailyFlow?: boolean; initialIndex?: number; initialSessionId?: string; initialMode?: string;
}) {
  const [sessionId, setSessionId] = useState(() => initialSessionId || makeId());
  const [index, setIndex] = useState(() => Math.max(0, Math.min(initialIndex, Math.max(0, questions.length - 1))));
  const startingMode: ListeningMode = isListeningMode(initialMode) ? initialMode : 'standard';
  const [mode, setMode] = useState<ListeningMode>(startingMode);
  const [speed, setSpeed] = useState<ListeningSpeed>(DEFAULT_LISTENING_SPEED[startingMode]);
  const [playedExampleIds, setPlayedExampleIds] = useState<string[]>([]);
  const [revealedExampleIds, setRevealedExampleIds] = useState<string[]>([]);
  const [settingsLoadedFor, setSettingsLoadedFor] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [audioExampleId, setAudioExampleId] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [finished, setFinished] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const writing = useRef(false);
  const playbackVersion = useRef(0);
  const previousVoiceId = useRef('');
  const elapsed = useRef(0);
  const activeSince = useRef<number | undefined>(undefined);
  const learning = useLearningState();
  const { state: audioState, busy, speak, stop, ready, preference } = usePreferredAudio();
  const question = questions[index];
  const activity = learning.state.status === 'available' && question
    ? learning.state.document.activities.find(row => row.module === 'listening' && row.sessionId === sessionId && row.exampleId === question.exampleId)
    : undefined;
  const saved = !!activity || submitted;
  const correct = activity ? activity.answer?.correct === true : selectedId === question?.correctChoiceId;

  useEffect(() => {
    if (!dailyFlow || initialSessionId) return;
    const current = readBrowserDailyFlowProgress(browserLocalDate());
    const resume = current.status === 'available' && current.progress.resume?.stepId === 'listening' && current.progress.resume.mode === 'listening'
      ? current.progress.resume : undefined;
    if (resume) {
      setSessionId(resume.sessionId);
      setIndex(Math.min(resume.index, Math.max(0, questions.length - 1)));
    }
  }, [dailyFlow, initialSessionId, questions.length]);

  useEffect(() => {
    setSettingsLoadedFor('');
    let saved: ReturnType<typeof parseListeningSessionSettings>;
    try { saved = parseListeningSessionSettings(window.sessionStorage.getItem(listeningSessionSettingsKey(sessionId))); } catch { saved = undefined; }
    if (saved) {
      setMode(saved.mode);
      setSpeed(saved.speed);
      setPlayedExampleIds(saved.playedExampleIds);
      setRevealedExampleIds(saved.revealedExampleIds);
    } else {
      setMode(startingMode);
      setSpeed(DEFAULT_LISTENING_SPEED[startingMode]);
      setPlayedExampleIds([]);
      setRevealedExampleIds([]);
    }
    setSettingsLoadedFor(sessionId);
  }, [sessionId]);

  useEffect(() => {
    if (settingsLoadedFor !== sessionId) return;
    try { window.sessionStorage.setItem(listeningSessionSettingsKey(sessionId), JSON.stringify({ mode, speed, playedExampleIds, revealedExampleIds })); } catch { /* Session settings are a convenience; learning records remain authoritative. */ }
  }, [mode, speed, playedExampleIds, revealedExampleIds, sessionId, settingsLoadedFor]);

  const readSeconds = useCallback(() => {
    const active = activeSince.current === undefined ? 0 : (performance.now() - activeSince.current) / 1000;
    return Math.max(1, Math.ceil(elapsed.current + active));
  }, []);
  const pauseTimer = useCallback(() => {
    if (activeSince.current !== undefined) elapsed.current += (performance.now() - activeSince.current) / 1000;
    activeSince.current = undefined;
  }, []);
  const resumeTimer = useCallback(() => {
    if (!finished && document.visibilityState === 'visible' && document.hasFocus() && activeSince.current === undefined) activeSince.current = performance.now();
  }, [finished]);

  useEffect(() => {
    elapsed.current = 0;
    activeSince.current = undefined;
    resumeTimer();
    const onVisibility = () => document.visibilityState === 'hidden' ? pauseTimer() : resumeTimer();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', pauseTimer);
    window.addEventListener('focus', resumeTimer);
    return () => {
      pauseTimer();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', pauseTimer);
      window.removeEventListener('focus', resumeTimer);
    };
  }, [index, sessionId, finished, pauseTimer, resumeTimer]);

  useEffect(() => {
    if (!question) return;
    setSelectedId(activity?.responseExampleId ?? '');
    setSubmitted(!!activity);
  }, [question, activity?.id]);

  useEffect(() => {
    return () => { playbackVersion.current += 1; stop(); };
  }, [index, stop]);

  useEffect(() => {
    if (previousVoiceId.current && previousVoiceId.current !== preference.voiceId) {
      playbackVersion.current += 1;
      setAudioExampleId('');
    }
    previousVoiceId.current = preference.voiceId;
  }, [preference.voiceId]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    params.set('session', sessionId);
    params.set('item', String(index));
    if (dailyFlow) params.set('flow', '1');
    window.history.replaceState(window.history.state, '', `${window.location.pathname}?${params.toString()}`);
  }, [dailyFlow, index, sessionId]);

  function saveDailyPosition(nextIndex: number, complete = false): boolean {
    if (!dailyFlow) return true;
    const current = readBrowserDailyFlowProgress(browserLocalDate());
    if (current.status !== 'available') {
      setSaveMessage('听力作答已保存，但每日流程进度暂时无法保存。请返回后重试。');
      return false;
    }
    const progress = current.progress;
    const completedStepIds: DailyStepId[] = complete ? [...new Set<DailyStepId>([...progress.completedStepIds, 'listening'])] : progress.completedStepIds;
    const next: DailyFlowProgress = complete ? {
      ...progress,
      activeStepId: undefined,
      resume: undefined,
      completedStepIds,
    } : {
      ...progress,
      activeStepId: 'listening',
      resume: { stepId: 'listening', mode: 'listening', index: nextIndex, sessionId },
    };
    const result = saveBrowserDailyFlowProgress(next);
    if (result.status !== 'available') {
      setSaveMessage('听力作答已保存，但每日流程进度暂时无法保存。请返回后重试。');
      return false;
    }
    setSaveMessage('');
    return true;
  }

  function finishSet() {
    if (saveDailyPosition(questions.length, true)) setFinished(true);
  }

  function changeMode(next: ListeningMode) {
    if (next === mode) return;
    playbackVersion.current += 1;
    stop();
    setAudioExampleId('');
    setMode(next);
    setSpeed(DEFAULT_LISTENING_SPEED[next]);
    if (next === 'challenge' && !submitted) setSelectedId('');
  }

  function changeSpeed(next: ListeningSpeed) {
    if (next === speed) return;
    playbackVersion.current += 1;
    stop();
    setAudioExampleId('');
    setSpeed(next);
  }

  function stopListeningAudio() {
    playbackVersion.current += 1;
    stop();
  }

  async function playQuestion() {
    if (!question || !ready || saved) return;
    const version = ++playbackVersion.current;
    const playedQuestionId = question.exampleId;
    setAudioExampleId(playedQuestionId);
    const result = await speak({ text: question.english, type: 'sentence', speed });
    if (version !== playbackVersion.current || result.status !== 'completed' || question.exampleId !== playedQuestionId || mode !== 'challenge') return;
    setPlayedExampleIds(current => current.includes(playedQuestionId) ? current : [...current, playedQuestionId]);
  }

  function submit() {
    if (!question || !selectedId || saved || writing.current || learning.state.status !== 'available') return;
    writing.current = true;
    setSubmitting(true);
    playbackVersion.current += 1;
    stop();
    setAudioExampleId('');
    const answer = { correct: selectedId === question.correctChoiceId };
    const record = createLearningActivity({
      module: 'listening', entryId: question.entryId, learningItemId: question.learningItemId,
      exampleId: question.exampleId, responseExampleId: selectedId, sessionId,
      answer, durationSeconds: readSeconds(),
    }, { id: `listening:${sessionId}:${question.exampleId}` });
    const result = createBrowserLearningStateRepository().append(record);
    writing.current = false;
    setSubmitting(false);
    if (result.status !== 'saved') {
      setSaveMessage('这次听力作答未能保存。请检查本机存储后重试；本题尚未计入结果。');
      return;
    }
    setSubmitted(true);
    setSaveMessage(result.duplicate ? '这道题此前已保存，未重复计数。' : '本次听力作答已保存。');
    if (!saveDailyPosition(index, false)) return;
    if (index === questions.length - 1) finishSet();
  }

  function moveTo(nextIndex: number) {
    if (nextIndex < 0 || nextIndex >= questions.length) return;
    if (!saveDailyPosition(nextIndex, false)) return;
    playbackVersion.current += 1;
    stop();
    setIndex(nextIndex);
    setSelectedId('');
    setSubmitted(false);
    setSaveMessage('');
  }

  function restart() {
    playbackVersion.current += 1;
    stop();
    setAudioExampleId('');
    const nextSessionId = makeId();
    try { window.sessionStorage.setItem(listeningSessionSettingsKey(nextSessionId), JSON.stringify({ mode, speed, playedExampleIds: [], revealedExampleIds: [] })); } catch { /* Starting a fresh round still works without optional settings storage. */ }
    if (dailyFlow) {
      const current = readBrowserDailyFlowProgress(browserLocalDate());
      if (current.status !== 'available') {
        setSaveMessage('无法重开每日听力环节；每日流程状态暂时无法读取。');
        return;
      }
      const result = saveBrowserDailyFlowProgress({
        ...current.progress,
        activeStepId: 'listening',
        completedStepIds: current.progress.completedStepIds.filter(id => id !== 'listening'),
        resume: { stepId: 'listening', mode: 'listening', index: 0, sessionId: nextSessionId },
      });
      if (result.status !== 'available') {
        setSaveMessage('无法重开每日听力环节；进度状态未能保存。');
        return;
      }
    }
    setSessionId(nextSessionId);
    setIndex(0);
    setSelectedId('');
    setSubmitted(false);
    setFinished(false);
    setPlayedExampleIds([]);
    setRevealedExampleIds([]);
    setSaveMessage('');
  }

  if (!questions.length) return <section className="exam-intro"><Headphones size={34}/><h2>暂时没有可用的听力题</h2><p>目前没有能通过已审核教材和清晰选项校验的例句。内容不会用草稿或临时翻译补齐。</p><Link href={dailyFlow ? '/today' : '/'} className="button">返回{dailyFlow ? '每日流程' : '今日学习'} <ArrowRight size={18}/></Link></section>;
  if (learning.state.status === 'loading') return <section className="listening-loading" role="status"><span className="listening-skeleton"/><span className="listening-skeleton short"/><p>正在读取本机听力记录…</p></section>;
  if (learning.state.status !== 'available') return <section className="exam-intro"><Headphones size={34}/><h2>学习记录暂时不可读取</h2><p>为了避免重复计分，当前练习已暂停。请稍后重试。</p><Link href={dailyFlow ? '/today' : '/'} className="button">返回{dailyFlow ? '每日流程' : '今日学习'} <ArrowRight size={18}/></Link></section>;
  if (finished) return <section className="listening-finished"><CheckCircle2 size={38}/><h2>这组听力练习完成了。</h2><p>你已提交 {questions.length} 道已审核例句练习。结果记录为听力作答，不代表词义掌握或听力等级。</p><div className="completion-actions"><Link href={dailyFlow ? '/today' : '/'} className="button">返回{dailyFlow ? '每日流程' : '今日学习'} <ArrowRight size={18}/></Link><button className="button secondary" onClick={restart}><RotateCcw size={17}/> 再练一轮</button></div></section>;

  const correctText = question.choices.find(choice => choice.exampleId === question.correctChoiceId)?.text ?? question.chinese;
  const selectedText = question.choices.find(choice => choice.exampleId === (activity?.responseExampleId ?? selectedId))?.text;
  const currentAudioState = audioExampleId === question.exampleId && audioState.request?.speed === speed && audioState.request?.voiceId === preference.voiceId
    ? audioState : undefined;
  const currentAudioLabel = currentAudioState?.status === 'error' ? currentAudioState.message
    : currentAudioState?.status === 'resolving' ? '正在准备语音…'
    : currentAudioState?.status === 'playing' ? `正在播放 · ${currentAudioState.source === 'browser-fallback' ? '系统备用语音' : 'Edge TTS'}`
    : currentAudioState?.status === 'completed' ? '播放完成。可以重听，也可以作答。'
    : currentAudioState?.status === 'stopped' ? '已停止。' : '';
  const challengeOptionsReady = playedExampleIds.includes(question.exampleId);
  const optionsRevealed = revealedExampleIds.includes(question.exampleId);
  const settingsReady = settingsLoadedFor === sessionId;
  const showOptions = settingsReady && shouldShowListeningOptions(mode, optionsRevealed, saved);
  const modeDescription = mode === 'basic' ? '选项始终可见，先慢速听懂句意。' : mode === 'standard' ? '保持熟悉的听音、选择和提交流程。' : '先听完一句，再主动显示中文选项；原句仍在提交后揭晓。';

  return <div className="listening-layout">
    <section className="listening-exercise" aria-labelledby="listening-prompt">
      <div className="listening-training-controls">
        <fieldset className="listening-mode-picker">
          <legend>练习模式 <span>训练条件，不代表 CEFR 等级</span></legend>
          <div className="listening-segmented" role="group" aria-label="练习模式">
          {LISTENING_MODES.map(value => <button key={value} type="button" disabled={!settingsReady} aria-pressed={mode === value} className={mode === value ? 'selected' : ''} onClick={() => changeMode(value)}>
              {value === 'basic' ? '基础' : value === 'standard' ? '标准' : '挑战'}
            </button>)}
          </div>
        </fieldset>
        <fieldset className="listening-speed-picker">
          <legend>语速 <span>独立于练习模式</span></legend>
          <div className="listening-segmented listening-speed-options" role="group" aria-label="听力语速">
            {LISTENING_SPEEDS.map(value => <button key={value} type="button" disabled={!settingsReady} aria-pressed={speed === value} className={speed === value ? 'selected' : ''} onClick={() => changeSpeed(value)}>{value.toFixed(2).replace(/0$/, '')}×</button>)}
          </div>
        </fieldset>
      </div>
      <div className="listening-meta"><span>听力理解 · {index + 1} / {questions.length}</span><span>{dailyFlow ? '每日听力环节' : '已审核例句'}</span></div>
      <div className="progress-bar" aria-label={`第 ${index + 1} 题，共 ${questions.length} 题`}><span style={{ width: `${(index + 1) / questions.length * 100}%` }}/></div>
      <div className="listening-content">
        <span className="listening-icon" aria-hidden="true"><Headphones size={25}/></span>
        <h2 id="listening-prompt">听这句话，选择它的中文意思。</h2>
        <p className="listening-instruction">{modeDescription} 英文原句和正确答案会在提交后显示。</p>
        <div className="listening-audio-controls">
          <button className="button" type="button" disabled={!ready || !settingsReady || saved} onClick={() => void playQuestion()}>
            <Volume2 size={18}/>{currentAudioState?.status === 'playing' ? '正在播放…' : currentAudioState?.status === 'resolving' ? '正在准备语音…' : '播放英文句子'}
          </button>
          {currentAudioState && ['resolving', 'playing'].includes(currentAudioState.status) && !saved && <button className="button secondary" type="button" onClick={stopListeningAudio}>停止</button>}
        </div>
        {currentAudioLabel && <p className={currentAudioState?.status === 'error' ? 'audio-notice audio-error' : 'audio-notice'} role="status">{currentAudioLabel}</p>}
        {showOptions ? <fieldset className="listening-options" disabled={saved || submitting}>
          <legend>这句话是什么意思？</legend>
          {question.choices.map((choice, choiceIndex) => <label className={`listening-option${selectedId === choice.exampleId ? ' chosen' : ''}`} key={choice.exampleId}>
            <input type="radio" name={`listening-${question.id}`} value={choice.exampleId} checked={selectedId === choice.exampleId} onChange={() => setSelectedId(choice.exampleId)}/>
            <span className="listening-option-letter" aria-hidden="true">{String.fromCharCode(65 + choiceIndex)}</span><span>{choice.text}</span>
          </label>)}
        </fieldset> : <div className="listening-challenge-gate" role="status">
          <p>{!settingsReady ? '正在恢复本次练习设置…' : currentAudioState?.status === 'error' ? '刚才没有播放成功。你可以重试，或切换到基础/标准模式继续。' : '挑战模式会在成功听完后开放中文选项。'}</p>
          {settingsReady && canRevealChallengeOptions(mode, challengeOptionsReady) && <button type="button" className="button secondary" onClick={() => setRevealedExampleIds(current => current.includes(question.exampleId) ? current : [...current, question.exampleId])}>显示中文选项</button>}
        </div>}
        {showOptions && mode === 'challenge' && challengeOptionsReady && !saved && <button className="button secondary listening-reveal-options" type="button" onClick={() => { setRevealedExampleIds(current => current.filter(id => id !== question.exampleId)); setSelectedId(''); }}>隐藏中文选项</button>}
        {!saved && showOptions && <button className="button listening-submit" type="button" disabled={!selectedId || submitting} onClick={submit}>{submitting ? '正在保存…' : '提交答案'} <ArrowRight size={17}/></button>}
        {saved && <div className={`feedback${correct ? '' : ' retry'}`} role="status" aria-live="polite">
          {correct ? <CheckCircle2 size={22}/> : <RotateCcw size={22}/>}<div>
            <strong>{correct ? '答对了，听懂了这句话。' : '这次没有选对，再听一次会更清楚。'}</strong>
            {!correct && <p>正确意思：{correctText}</p>}
            {selectedText && <p>你的选择：{selectedText}</p>}
            <div className="listening-transcript"><strong>英文原句</strong><p lang="en-GB">{question.english}</p><strong>中文意思</strong><p>{question.chinese}</p></div>
            <div className="listening-feedback-actions">
              <button className="button secondary" type="button" disabled={!ready} onClick={() => void speak({ text: question.english, type: 'sentence', speed })}><Volume2 size={17}/>{busy ? '语音处理中…' : '重听这句话'}</button>
              {busy && <button className="text-link" type="button" onClick={stopListeningAudio}>停止</button>}
              {index > 0 && <button className="text-link" type="button" onClick={() => moveTo(index - 1)}><ArrowLeft size={16}/> 上一题</button>}
              {index < questions.length - 1
                ? <button className="button" type="button" onClick={() => moveTo(index + 1)}>下一题 <ArrowRight size={17}/></button>
                : <button className="button" type="button" onClick={finishSet}>完成这组 <CheckCircle2 size={17}/></button>}
            </div>
          </div>
        </div>}
        {saveMessage && <p className="learning-save-status" role="status">{saveMessage}</p>}
      </div>
    </section>
    <aside className="listening-aside"><h3>这一组练什么</h3><p>听已审核的英式英语例句，再选择对应中文。当前是{mode === 'basic' ? '基础' : mode === 'standard' ? '标准' : '挑战'}模式，语速 {speed.toFixed(2).replace(/0$/, '')}×。提交后会显示原句和释义。</p><div className="aside-divider"/><h3>真实记录</h3><p>播放次数不计成绩；只有明确提交答案后，才记录一次听力作答。今日建议 10 分钟是目标时间，不是完成门槛。</p><Link href={dailyFlow ? '/today' : '/learn'} className="text-link">返回{dailyFlow ? '每日流程' : '学习路线'} <ArrowRight size={15}/></Link></aside>
  </div>;
}
