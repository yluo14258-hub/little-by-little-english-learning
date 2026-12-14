import { AudioSourceResolver } from './resolver';
import { createCacheKey, resolveRequest } from './request';
import { getVoice } from './voices';
import { AudioError, toAudioError, throwIfAborted } from './errors';
import type { AudioAssetRepository, AudioPlayer, AudioRequest, AudioState, BrowserFallback, CloudTtsProvider, AudioTrace, AudioAsset, AudioSource } from './types';

export const IDLE_AUDIO_STATE: AudioState = { status: 'idle', trace: [] };
interface Dependencies { repository: AudioAssetRepository; cloud: CloudTtsProvider; player: AudioPlayer; browser: BrowserFallback }

/** One playback channel across all routes. New requests stop old ones. */
export class AudioService {
  private state: AudioState = IDLE_AUDIO_STATE;
  private listeners = new Set<() => void>();
  private active?: { owner: string; controller: AbortController };
  private preparedTimer?: ReturnType<typeof setTimeout>;
  private prepared?: { key: string; policy: string; asset: AudioAsset; source: AudioSource; expiresAt: number };
  private resolver: AudioSourceResolver;
  constructor(private dependencies: Dependencies) { this.resolver = new AudioSourceResolver(dependencies.repository, dependencies.cloud); }
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private setState(state: AudioState) { this.state = state; this.listeners.forEach(listener => listener()); }

  stop = (owner?: string) => {
    if (!owner || this.state.owner === owner) { this.prepared?.asset.release?.(); this.prepared = undefined; clearTimeout(this.preparedTimer); }
    if (!this.active || (owner && this.active.owner !== owner)) return;
    const session = this.active;
    this.active = undefined;
    session.controller.abort();
    this.setState({ ...this.state, status: 'stopped', message: '播放已停止。' });
  };

  speak = (input: AudioRequest, owner = 'default'): Promise<AudioState> => {
    const prepared = this.prepared;
    this.prepared = undefined; clearTimeout(this.preparedTimer);
    this.stop();
    const session = { owner, controller: new AbortController() };
    this.active = session;
    const { signal } = session.controller;
    const current = () => this.active === session && !signal.aborted;
    const update = (patch: Partial<AudioState>) => { if (current()) this.setState({ ...this.state, ...patch }); };
    const report = (event: AudioTrace) => { if (current()) update({ trace: [...this.state.trace, event] }); };
    this.setState({ status: 'resolving', owner, trace: [] });
    const fail = (error: unknown): AudioState => {
      if (!current()) return { status: 'stopped', owner, trace: [] };
      const audioError = toAudioError(error);
      update({ status: 'error', errorCode: audioError.code, message: audioError.message });
      if (prepared && this.prepared?.asset !== prepared.asset) prepared.asset.release?.();
      this.active = undefined;
      session.controller.abort();
      return this.state;
    };
    try {
      const request = resolveRequest(input);
      update({ request });
      report({ stage: 'request', code: 'request-resolved', message: `使用统一声音配置：${request.voiceId}` });
      const play = (asset: AudioAsset, source: AudioSource): Promise<void> => {
        throwIfAborted(signal);
        update({ source, verified: asset.verified });
        return this.dependencies.player.play(asset, request, signal, { onStart: () => update({ status: 'playing' }) }).catch(error => {
          // Keep only a short-lived prepared media reference after autoplay denial.
          // The next explicit tap plays it synchronously instead of losing gesture
          // activation to a second asynchronous cloud/cache lookup on iPhone.
          if (current() && error instanceof AudioError && error.code === 'autoplay-blocked') {
            this.preparedTimer = setTimeout(() => { this.prepared?.asset.release?.(); this.prepared = undefined; }, 60000);
            this.preparedTimer.unref?.();
            this.prepared = { key: createCacheKey(request), policy: request.sourcePreference, asset, source, expiresAt: Date.now() + 60000 };
          }
          throw error;
        }).finally(() => { if (this.prepared?.asset !== asset) asset.release?.(); });
      };
      const canRetry = prepared && prepared.expiresAt > Date.now() && prepared.key === createCacheKey(request) && prepared.policy === request.sourcePreference;
      if (prepared && !canRetry) prepared.asset.release?.();
      if (canRetry) report({ stage: 'playback', code: 'prepared-audio-retry', message: '从上次准备好的音频重试播放，不重新等待网络。' });
      const result = canRetry ? play(prepared.asset, prepared.source) : this.resolver.resolve(request, {
        signal, report, play,
        fallback: () => {
          throwIfAborted(signal);
          update({ source: 'browser-fallback', verified: false });
          report({ stage: 'fallback', code: 'fallback-limitations', message: '系统备用语音不保证男女音色或跨设备一致，不支持 IPA/语境发音覆盖。' });
          return this.dependencies.browser.play(request, getVoice(request.voiceId), signal, {
            onStart: () => update({ status: 'playing' }), onVoice: actualVoice => update({ actualVoice }),
          });
        },
      });
      return Promise.resolve(result).then(() => {
        if (!current()) return { status: 'stopped', owner, trace: [] } as AudioState;
        update({ status: 'completed', message: '播放完成。' });
        this.active = undefined;
        session.controller.abort();
        return this.state;
      }, fail);
    } catch (error) { return Promise.resolve(fail(error)); }
  };
}
