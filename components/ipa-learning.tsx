'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Volume2 } from 'lucide-react';
import { usePreferredAudio } from '@/hooks/use-audio-preference';
import { createBrowserLearningStateRepository, createLearningActivity } from '@/lib/learning-state/repository';
import type { LearningActivity } from '@/lib/learning-state/types';
import type { IpaLearningUnit } from '@/lib/pronunciation/ipa-learning-repository';

const makeId = () => globalThis.crypto?.randomUUID?.() ?? `ipa-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const label: Record<string, string> = { monophthong: '单元音', diphthong: '双元音', consonant: '辅音' };

export default function IpaLearning({ units }: { units: IpaLearningUnit[] }) {
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<'lesson' | 'quiz'>('lesson');
  const [quizResult, setQuizResult] = useState<{ correct: boolean; saved: boolean; selected: string }>();
  const [notice, setNotice] = useState('');
  const [saveFailed, setSaveFailed] = useState(false);
  const [completedIds, setCompletedIds] = useState<string[]>([]);
  const [attemptCounts, setAttemptCounts] = useState<Record<string, number>>({});
  const [loaded, setLoaded] = useState(false);
  const writeLock = useRef(false);
  const elapsed = useRef(0);
  const activeSince = useRef<number | undefined>(undefined);
  const { state: audioState, busy, ready, speak, stop } = usePreferredAudio();
  const unit = units[index];

  useEffect(() => {
    const result = createBrowserLearningStateRepository().load();
    if (result.status === 'available') {
      const ids = new Set(units.map(row => row.phonemeId));
      const activities = result.document.activities.filter(row => row.module === 'ipa' && row.phonemeId && ids.has(row.phonemeId));
      const completed = [...new Set(activities.filter(row => row.durationSeconds && !row.answer).map(row => row.phonemeId!))];
      const counts = Object.fromEntries(units.map(row => [row.phonemeId, activities.filter(activity => activity.phonemeId === row.phonemeId && activity.answer).length]));
      setCompletedIds(completed);
      setAttemptCounts(counts);
      const pendingLesson = activities.filter(row => row.durationSeconds && !row.answer &&
        !activities.some(answer => answer.phonemeId === row.phonemeId && answer.answer && answer.occurredAt >= row.occurredAt))
        .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0];
      const pendingIndex = pendingLesson ? units.findIndex(row => row.phonemeId === pendingLesson.phonemeId) : -1;
      const firstIncomplete = units.findIndex(row => !completed.includes(row.phonemeId));
      if (pendingIndex >= 0) { setIndex(pendingIndex); setPhase('quiz'); }
      else { setIndex(firstIncomplete < 0 ? 0 : firstIncomplete); setPhase('lesson'); }
      setNotice('');
    } else {
      setNotice('本机学习记录暂时无法读取；可继续预览，但进度不会显示为已保存。');
    }
    setLoaded(true);
  }, [units]);

  useEffect(() => {
    elapsed.current = 0;
    activeSince.current = document.visibilityState === 'visible' && document.hasFocus() ? performance.now() : undefined;
    const pause = () => {
      if (activeSince.current !== undefined) elapsed.current += (performance.now() - activeSince.current) / 1000;
      activeSince.current = undefined;
    };
    const resume = () => {
      if (document.visibilityState === 'visible' && document.hasFocus() && activeSince.current === undefined) activeSince.current = performance.now();
    };
    const visibility = () => document.visibilityState === 'hidden' ? pause() : resume();
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('blur', pause);
    window.addEventListener('focus', resume);
    return () => {
      pause();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('blur', pause);
      window.removeEventListener('focus', resume);
    };
  }, [index, phase]);

  useEffect(() => () => stop(), [index, phase, stop]);

  const options = useMemo(() => {
    if (!unit) return [];
    const unique: IpaLearningUnit[] = [];
    const seenWords = new Set([unit.example.word]);
    for (const candidate of units) {
      if (seenWords.has(candidate.example.word)) continue;
      seenWords.add(candidate.example.word);
      unique.push(candidate);
      if (unique.length === 3) break;
    }
    return [unit, ...unique].sort((a, b) => a.example.word.localeCompare(b.example.word));
  }, [unit, units]);

  const append = useCallback((activity: LearningActivity) => {
    const result = createBrowserLearningStateRepository().append(activity);
    if (result.status === 'saved') { setSaveFailed(false); return true; }
    setSaveFailed(true);
    setNotice('这次学习记录没有保存成功。请检查本机存储后重试。');
    return false;
  }, []);

  function finishLesson() {
    if (!unit || !loaded || writeLock.current) return;
    writeLock.current = true;
    const seconds = Math.max(1, Math.ceil(elapsed.current + (activeSince.current === undefined ? 0 : (performance.now() - activeSince.current) / 1000)));
    const activity = createLearningActivity({ module: 'ipa', phonemeId: unit.phonemeId, durationSeconds: seconds });
    if (append(activity)) {
      setCompletedIds(ids => ids.includes(unit.phonemeId) ? ids : [...ids, unit.phonemeId]);
      setNotice('本节学习活动已保存；这不代表发音已经掌握。');
      setPhase('quiz');
      setQuizResult(undefined);
      elapsed.current = 0;
      activeSince.current = document.visibilityState === 'visible' && document.hasFocus() ? performance.now() : undefined;
    }
    writeLock.current = false;
  }

  function answerQuiz(selected: IpaLearningUnit) {
    if (!unit || quizResult || writeLock.current) return;
    writeLock.current = true;
    const correct = selected.phonemeId === unit.phonemeId;
    const activity = createLearningActivity({ module: 'ipa', phonemeId: unit.phonemeId, answer: { correct } });
    if (append(activity)) {
      setAttemptCounts(counts => ({ ...counts, [unit.phonemeId]: (counts[unit.phonemeId] ?? 0) + 1 }));
      setQuizResult({ correct, saved: true, selected: selected.example.word });
      setNotice('');
    }
    writeLock.current = false;
  }

  function nextUnit() {
    stop();
    setIndex((index + 1) % units.length);
    setPhase('lesson');
    setQuizResult(undefined);
    setNotice('');
    setSaveFailed(false);
  }

  if (!units.length) return <section className="ipa-panel"><h2>目前没有可预览的已核实音标内容</h2><p>请稍后再试。</p></section>;
  if (!loaded) return <section className="ipa-panel ipa-loading" role="status">正在读取音标学习进度…</section>;
  if (!unit) return null;
  const moduleName = label[unit.category] ?? '音标';
  const audioStatus = audioState.status === 'error' ? audioState.message : audioState.status === 'resolving' ? '正在准备例词语音…' : audioState.status === 'playing' ? `正在播放完整单词 · ${audioState.source === 'browser-fallback' ? '系统备用语音' : 'Edge TTS'}` : audioState.status === 'completed' ? '例词播放完成' : '';

  return <div className="ipa-layout">
    <section className="ipa-panel" aria-label="IPA 音标课程">
      <div className="ipa-toolbar"><Link className="text-link" href="/pronunciation"><ArrowLeft size={16}/>返回发音练习</Link><span>受控预览 · 待人工审核</span></div>
      <div className="ipa-progress-meta"><span>音标认识 · {index + 1} / {units.length}</span><span>已完成 {completedIds.length} 节</span></div>
      <div className="progress-bar"><span style={{ width: `${((index + 1) / units.length) * 100}%` }} /></div>
      <div className="ipa-content">
        <span className="pill">{moduleName}</span>
        <h2 className="ipa-symbol">{unit.symbol}</h2>
        {phase === 'lesson' && <>
          <p className="ipa-explanation">{unit.explanationZh}</p>
          <div className="ipa-example">
            <div><span>已审核例词</span><strong>{unit.example.word}</strong><small>{unit.example.displayIpa} · {unit.example.meaningZh}</small></div>
            <button className="button secondary" type="button" disabled={!ready} onClick={() => void speak({ text: unit.example.word, type: 'word' })}>
              <Volume2 size={17}/>{busy && audioState.request?.normalizedText === unit.example.word ? '正在播放' : '听完整单词'}
            </button>
            {busy && <button className="text-link" type="button" onClick={stop}>停止</button>}
          </div>
          {audioStatus && <p className={audioState.status === 'error' ? 'audio-notice audio-error' : 'audio-notice'} role="status">{audioStatus}</p>}
          <div className="ipa-audio-honesty"><strong>音素独立录音：暂不可用</strong><span>这里播放的是整个单词，不是单独的 {unit.symbol} 音素。</span></div>
          <div className="ipa-source"><span>例词来源：<a href={unit.example.britfoneUrl} target="_blank" rel="noreferrer">Britfone</a> {unit.example.britfoneVersion} · 记录 {unit.example.britfoneRecordId} · MIT</span><span>{unit.example.britfoneAttribution}</span><span>音素说明与映射仍待人工审核</span></div>
        </>}
        {notice && <p className="learning-save-status" role="status">{notice}</p>}
        {phase === 'lesson' ? <div className="ipa-actions"><button className="button" type="button" onClick={finishLesson} disabled={!loaded || writeLock.current}><Check size={17}/>完成本节，进入辨认练习</button></div> : <section className="ipa-quiz" aria-labelledby="ipa-quiz-title">
          <div><span className="pill">基础辨认</span><h3 id="ipa-quiz-title">哪个已审核例词含有这个音？</h3><strong className="ipa-quiz-symbol">{unit.symbol}</strong></div>
          <div className="ipa-options" role="group" aria-label={`选择包含 ${unit.symbol} 的例词`}>
            {options.map(option => <button key={option.phonemeId} type="button" className="ipa-option" disabled={Boolean(quizResult)} onClick={() => answerQuiz(option)}>{option.example.word}<small>{option.example.meaningZh}</small></button>)}
          </div>
          {quizResult && <div className={quizResult.correct ? 'feedback' : 'feedback retry'} role="status"><div><strong>{quizResult.correct ? '答对了' : '这次选错了'}</strong><p>{quizResult.correct ? `${unit.example.word} 与 ${unit.symbol} 的例词关系来自标明的 Britfone 词条。` : `${quizResult.selected} 不是本题核实的目标例词。正确例词是 ${unit.example.word}。`}</p><small>记录的是音标辨认结果，不代表发音准确度。</small></div></div>}
          {!quizResult && saveFailed && <p className="honest-note">保存失败后，请重新选择一个答案；未保存的作答不会计入统计。</p>}
          {quizResult && <div className="ipa-actions"><button className="button" type="button" onClick={nextUnit}>继续下一个音标 <ArrowRight size={17}/></button></div>}
          <small className="ipa-attempts">本音标已记录 {attemptCounts[unit.phonemeId] ?? 0} 次辨认；不用于推断口腔发音能力。</small>
        </section>}
      </div>
    </section>
    <aside className="ipa-aside"><div><span className="pill">英式英语优先</span><h3>先认符号，再听例词</h3><p>按 <a href={unit.curriculumReference.url} target="_blank" rel="noreferrer">British Council Sounds Right</a> 的分类思路分组。英国不同地区和说话者仍可能有发音差异。</p></div><div className="ipa-aside-note"><strong>V1 内容范围</strong><p>目前开放 {units.length} 个音素课程预览。所有课程仍为草稿，逐条人工审核后才能进入正式教材。</p><small>仅参考分类；未复制其受版权保护的录音或页面素材。</small></div><Link className="text-link" href="/pronunciation">回到审核词条发音练习 <ArrowRight size={15}/></Link></aside>
  </div>;
}
