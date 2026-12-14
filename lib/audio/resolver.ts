import { bounded, isPromise } from './async';
import { AudioError, throwIfAborted } from './errors';
import { assetMatches, createCacheKey } from './request';
import type { AudioAsset, AudioAssetRepository, AudioSource, AudioTrace, CloudTtsProvider, MaybePromise, ResolvedAudioRequest } from './types';

interface ResolutionContext {
  signal: AbortSignal;
  report(event: AudioTrace): void;
  play(asset: AudioAsset, source: AudioSource): Promise<void>;
  fallback(): Promise<void>;
}

export class AudioSourceResolver {
  constructor(private repository: AudioAssetRepository, private cloud: CloudTtsProvider) {}

  resolve(request: ResolvedAudioRequest, context: ResolutionContext): MaybePromise<void> {
    const { signal, report } = context;
    const key = createCacheKey(request);
    // A failed/cancelled media gesture must not silently start another source.
    const recover = (error: unknown, stage: 'cache' | 'cloud', next: () => MaybePromise<void>): MaybePromise<void> => {
      throwIfAborted(signal);
      if (error instanceof AudioError && ['autoplay-blocked', 'cancelled'].includes(error.code)) throw error;
      report({ stage, code: `${stage}-failed`, message: `${stage === 'cache' ? '缓存音频' : '云端语音'}不可用，尝试下一个来源。` });
      if (stage === 'cloud' && request.sourcePreference !== 'auto' && error instanceof AudioError) throw error;
      return next();
    };
    const attempt = (stage: 'cache' | 'cloud', operation: () => MaybePromise<AudioAsset | null>, next: () => MaybePromise<void>): MaybePromise<void> => {
      throwIfAborted(signal);
      const accept = (asset: AudioAsset | null): MaybePromise<void> => {
        if (signal.aborted) asset?.release?.();
        throwIfAborted(signal);
        if (!asset || !assetMatches(asset, request, key) || (stage === 'cache' && !asset.verified)) {
          asset?.release?.();
          report({ stage, code: asset ? `${stage}-rejected` : `${stage}-miss`, message: asset ? '音频身份不匹配、已过期或尚未审核，不作为正式缓存播放。' : `${stage === 'cache' ? 'Cache miss：没有已确认音频。' : '云端没有返回音频。'}` });
          return next();
        }
        report({ stage, code: `${stage}-hit`, message: stage === 'cache' ? 'Cache hit：找到已确认音频。' : '收到云端音频；审核状态单独保留。' });
        return context.play(asset, stage === 'cache' ? 'verified-cache' : 'cloud').catch(error => recover(error, stage, next));
      };
      let candidate: MaybePromise<AudioAsset | null>;
      try { candidate = bounded(operation(), signal, stage === 'cloud' ? 30000 : 8000); } catch (error) { return recover(error, stage, next); }
      return isPromise(candidate) ? candidate.then(accept, error => recover(error, stage, next)) : accept(candidate);
    };
    const fallback = (): MaybePromise<void> => {
      throwIfAborted(signal);
      if (request.sourcePreference !== 'auto') throw new AudioError('formal-audio-unavailable', '目前没有可用的正式音频。你可在测试页选择允许系统备用语音。');
      report({ stage: 'fallback', code: 'browser-fallback-used', message: 'Browser fallback used：临时系统语音，不是正式教材音频。' });
      return context.fallback();
    };
    const cloud = (): MaybePromise<void> => {
      throwIfAborted(signal);
      if (request.sourcePreference === 'verified-only') throw new AudioError('verified-audio-unavailable', '目前没有已确认的教材音频。');
      if (!this.cloud.configured) {
        report({ stage: 'cloud', code: 'cloud-unavailable', message: 'Cloud unavailable：尚未配置云端 TTS。' });
        return fallback();
      }
      return attempt('cloud', () => this.cloud.generate(request, signal), fallback);
    };
    return attempt('cache', () => this.repository.find(request, key, signal), cloud);
  }
}
