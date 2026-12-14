import { AudioError, cancelled, throwIfAborted } from '../errors';
import type { BrowserFallback, BrowserVoiceInfo, VoiceConfig } from '../types';

export interface SpeechEnvironment {
  synthesis: SpeechSynthesis;
  createUtterance(text: string): SpeechSynthesisUtterance;
}
const browserEnvironment = (): SpeechEnvironment | null => {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) return null;
  return { synthesis: window.speechSynthesis, createUtterance: text => new window.SpeechSynthesisUtterance(text) };
};

export function selectFallbackVoice(voices: readonly SpeechSynthesisVoice[], config: VoiceConfig): SpeechSynthesisVoice | undefined {
  for (const locale of config.fallbackPriority) {
    const matches = voices.filter(voice => locale.includes('-') ? voice.lang.toLowerCase().replace('_', '-') === locale.toLowerCase() : voice.lang.toLowerCase().split(/[-_]/)[0] === locale);
    // Explicit locale > system default within that locale > stable name/URI order.
    // Web Speech exposes no gender/quality field; never infer those from names.
    matches.sort((a, b) => Number(b.default) - Number(a.default) || a.name.localeCompare(b.name) || a.voiceURI.localeCompare(b.voiceURI));
    if (matches[0]) return matches[0];
  }
}

export class BrowserTtsFallback implements BrowserFallback {
  constructor(private environment = browserEnvironment) {}
  play: BrowserFallback['play'] = (request, config, signal, callbacks) => new Promise<void>((resolve, reject) => {
    try { throwIfAborted(signal); } catch (error) { reject(error); return; }
    const environment = this.environment();
    if (!environment) { reject(new AudioError('browser-unsupported', '此浏览器不支持备用朗读，请先阅读文本或换用支持语音的浏览器。')); return; }
    const { synthesis } = environment;
    let utterance: SpeechSynthesisUtterance;
    try { utterance = environment.createUtterance(request.text); } catch { reject(new AudioError('browser-unavailable', '无法启动系统语音，请重试。')); return; }
    let done = false;
    let started = false;
    const finish = (error?: unknown) => {
      if (done) return; done = true;
      clearTimeout(startTimer); clearTimeout(endTimer);
      signal.removeEventListener('abort', abort);
      utterance.onstart = null; utterance.onend = null; utterance.onerror = null;
      if (error) { synthesis.cancel(); reject(error); } else resolve();
    };
    const abort = () => finish(cancelled());
    // Bounded states even on browsers that silently drop onstart/onend.
    const startTimer = setTimeout(() => { if (!started) finish(new AudioError('speech-start-timeout', '系统语音没有开始播放，请再次点击播放。')); }, 8000);
    const endTimer = setTimeout(() => finish(new AudioError('speech-timeout', '语音播放超时，请重试。')), Math.max(30000, request.text.length * 220 / request.speed));
    signal.addEventListener('abort', abort, { once: true });
    try {
      const voices = synthesis.getVoices();
      const voice = selectFallbackVoice(voices, config);
      utterance.lang = request.locale;
      utterance.rate = request.speed;
      if (voice) utterance.voice = voice;
      const info: BrowserVoiceInfo = {
        name: voice?.name ?? '浏览器默认（未提供可用英文 voice 列表）',
        voiceURI: voice?.voiceURI ?? '', lang: voice?.lang ?? request.locale,
        localService: voice?.localService ?? null, selection: voice ? 'explicit' : 'browser-default', genderGuaranteed: false,
      };
      callbacks.onVoice?.(info);
      utterance.onstart = () => { if (!done) { started = true; clearTimeout(startTimer); callbacks.onStart(); } };
      utterance.onend = () => finish();
      utterance.onerror = event => finish(new AudioError(event.error === 'not-allowed' ? 'autoplay-blocked' : 'browser-playback-failed', event.error === 'not-allowed' ? '浏览器阻止了播放，请再次点击播放按钮。' : '系统备用语音播放失败，请重试或先阅读文本。'));
      // No waiting for voiceschanged: preserve the user's iPhone tap. A later tap
      // reads the current list again. If empty, truthfully report default/unknown.
      synthesis.cancel();
      synthesis.speak(utterance);
    } catch { finish(new AudioError('browser-playback-failed', '系统备用语音播放失败，请再试一次。')); }
  });
}
