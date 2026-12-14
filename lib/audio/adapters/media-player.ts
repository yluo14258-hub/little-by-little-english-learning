import { AudioError, cancelled, throwIfAborted } from '../errors';
import type { AudioPlayer } from '../types';

export interface MediaEnvironment { origin: string; createAudio(): HTMLAudioElement }
const browserEnvironment = (): MediaEnvironment | null => typeof window === 'undefined' ? null : { origin: window.location.origin, createAudio: () => new Audio() };

export class HtmlAudioPlayer implements AudioPlayer {
  constructor(private environment = browserEnvironment) {}
  play: AudioPlayer['play'] = (asset, _request, signal, callbacks) => new Promise<void>((resolve, reject) => {
    try { throwIfAborted(signal); } catch (error) { reject(error); return; }
    const environment = this.environment();
    if (!environment) { reject(new AudioError('browser-unsupported', '请在浏览器中播放音频。')); return; }
    const url = new URL(asset.audioUrl, environment.origin);
    if (!['https:', 'http:', 'blob:'].includes(url.protocol) || (['http:', 'blob:'].includes(url.protocol) && url.origin !== environment.origin)) {
      reject(new AudioError('invalid-audio-url', '音频地址不可用。')); return;
    }
    const audio = environment.createAudio();
    let done = false;
    const finish = (error?: unknown) => {
      if (done) return; done = true;
      clearTimeout(timer); clearTimeout(endTimer); signal.removeEventListener('abort', abort);
      audio.onplaying = null; audio.onended = null; audio.onerror = null;
      audio.pause(); audio.removeAttribute('src'); audio.load();
      if (error) reject(error); else resolve();
    };
    const abort = () => finish(cancelled());
    const timer = setTimeout(() => finish(new AudioError('media-load-timeout', '音频加载超时。')), 12000);
    const endTimer = setTimeout(() => finish(new AudioError('media-timeout', '音频播放超时。')), 300000);
    signal.addEventListener('abort', abort, { once: true });
    audio.onplaying = () => { clearTimeout(timer); if (!done) callbacks.onStart(); };
    audio.onended = () => finish();
    audio.onerror = () => finish(new AudioError('asset-playback-failed', '保存的音频无法播放。'));
    audio.preload = 'auto';
    audio.playbackRate = 1; // Asset identity already includes synthesis speed.
    audio.src = asset.audioUrl;
    try {
      const result = audio.play();
      result?.catch(error => finish(new AudioError(error?.name === 'NotAllowedError' ? 'autoplay-blocked' : 'asset-playback-failed', error?.name === 'NotAllowedError' ? '浏览器阻止了播放，请再次点击播放按钮。' : '保存的音频无法播放。')));
    } catch { finish(new AudioError('asset-playback-failed', '保存的音频无法播放。')); }
  });
}
