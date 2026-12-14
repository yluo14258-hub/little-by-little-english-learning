import { AudioError } from './errors';
import { getVoice } from './voices';
import type { AudioRequest, ResolvedAudioRequest, AudioAsset } from './types';

// Preserve case and punctuation (prosody/context); only normalize Unicode and spacing.
export function normalizeText(text: string): string { return text.normalize('NFC').trim().replace(/\s+/gu, ' '); }
export function resolveRequest(input: AudioRequest): ResolvedAudioRequest {
  const normalizedText = normalizeText(input.text);
  if (!normalizedText || normalizedText.length > 2000) throw new AudioError('invalid-request', '请输入 1–2000 个字符的朗读内容。');
  const voice = getVoice(input.voiceId);
  if (!['word', 'sentence'].includes(input.type)) throw new AudioError('invalid-request', '请选择单词或句子。');
  if ((input.locale && input.locale !== voice.locale) || (input.accent && input.accent !== voice.accent)) throw new AudioError('invalid-request', '语言或口音与声音配置不匹配，请重新选择声音。');
  const speed = input.speed ?? 1;
  if (!Number.isFinite(speed) || speed < 0.5 || speed > 1.5) throw new AudioError('invalid-request', '语速需要在 0.5 到 1.5 之间。');
  const sourcePreference = input.sourcePreference ?? 'auto';
  if (!['auto', 'no-browser-fallback', 'verified-only'].includes(sourcePreference)) throw new AudioError('invalid-request', '声音来源策略无效。');
  if (input.pronunciationOverride && (!['ipa', 'x-sampa'].includes(input.pronunciationOverride.alphabet) || !input.pronunciationOverride.phoneme.trim())) throw new AudioError('invalid-request', '发音覆盖需要有效的音标。');
  return { ...input, normalizedText, locale: voice.locale, accent: voice.accent, voiceId: voice.id, speed, sourcePreference, pronunciationVersion: input.pronunciationVersion ?? 'v1', provider: voice.provider, model: voice.model };
}

/** Versioned canonical identity. A future storage adapter may SHA-256 this string.
 * JSON tuple avoids delimiter collisions; source policy is not acoustic identity.
 * speed is generation speed; media plays at 1× to avoid double speed adjustment.
 */
export function createCacheKey(request: ResolvedAudioRequest): string {
  return JSON.stringify(['audio:v1', request.normalizedText, request.type, request.locale, request.accent,
    request.voiceId, request.provider, request.model, request.speed, request.pronunciationVersion,
    request.ipa ?? null, request.context ? normalizeText(request.context) : null,
    request.pronunciationOverride ? [request.pronunciationOverride.alphabet, request.pronunciationOverride.phoneme] : null]);
}

export function assetMatches(asset: AudioAsset, request: ResolvedAudioRequest, key: string): boolean {
  if (!asset.id || !asset.version || !asset.audioUrl || asset.cacheStatus === 'stale') return false;
  // Do not trust a stored key alone: validate metadata against the same identity.
  return asset.cacheKey === key && createCacheKey({ ...asset, sourcePreference: request.sourcePreference }) === key;
}
