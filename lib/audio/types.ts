export type AudioType = 'word' | 'sentence';
export type Accent = 'british' | 'american';
export type SourcePreference = 'auto' | 'no-browser-fallback' | 'verified-only';
export type MaybePromise<T> = T | Promise<T>;

export interface VoiceConfig {
  id: string;
  displayName: string;
  gender: 'female' | 'male' | 'neutral';
  accent: Accent;
  locale: string;
  /** Logical profile, not an installed system voice name. */
  provider: string;
  model: string;
  enabled: boolean;
  isDefault: boolean;
  fallbackPriority: readonly string[];
}

export interface PronunciationOverride {
  alphabet: 'ipa' | 'x-sampa';
  phoneme: string;
}

export interface AudioRequest {
  text: string;
  type: AudioType;
  locale?: string;
  accent?: Accent;
  voiceId?: string;
  ipa?: string;
  speed?: number;
  sourcePreference?: SourcePreference;
  context?: string;
  pronunciationOverride?: PronunciationOverride;
  pronunciationVersion?: string;
}

export interface ResolvedAudioRequest extends AudioRequest {
  normalizedText: string;
  locale: string;
  accent: Accent;
  voiceId: string;
  speed: number;
  sourcePreference: SourcePreference;
  pronunciationVersion: string;
  provider: string;
  model: string;
}

export interface AudioAsset {
  /** Optional client-only temporary resource cleanup; never serialized. */
  release?: () => void;
  id: string;
  text: string;
  normalizedText: string;
  type: AudioType;
  locale: string;
  accent: Accent;
  voiceId: string;
  provider: string;
  model: string;
  audioUrl: string;
  ipa?: string;
  context?: string;
  pronunciationOverride?: PronunciationOverride;
  speed: number;
  pronunciationVersion: string;
  verified: boolean;
  generatedAt: string;
  lastUsedAt: string | null;
  cacheStatus: 'verified' | 'cached' | 'generated' | 'stale';
  version: string;
  cacheKey: string;
}

export interface AudioAssetRepository {
  /** Exact identity lookup; return null on miss. No browser voice is stored here. */
  find(request: ResolvedAudioRequest, key: string, signal: AbortSignal): MaybePromise<AudioAsset | null>;
}
export interface CloudTtsProvider {
  readonly configured: boolean;
  generate(request: ResolvedAudioRequest, signal: AbortSignal): MaybePromise<AudioAsset | null>;
}
export type AudioSource = 'verified-cache' | 'cloud' | 'browser-fallback';
export interface BrowserVoiceInfo {
  name: string;
  voiceURI: string;
  lang: string;
  localService: boolean | null;
  selection: 'explicit' | 'browser-default';
  genderGuaranteed: false;
}
export interface PlaybackCallbacks {
  onStart(): void;
  onVoice?(voice: BrowserVoiceInfo): void;
}
export interface AudioPlayer {
  play(asset: AudioAsset, request: ResolvedAudioRequest, signal: AbortSignal, callbacks: PlaybackCallbacks): Promise<void>;
}
export interface BrowserFallback {
  play(request: ResolvedAudioRequest, voice: VoiceConfig, signal: AbortSignal, callbacks: PlaybackCallbacks): Promise<void>;
}
export interface AudioTrace {
  stage: 'request' | 'cache' | 'cloud' | 'fallback' | 'playback';
  code: string;
  message: string;
}
export type AudioStatus = 'idle' | 'resolving' | 'playing' | 'completed' | 'stopped' | 'error';
export interface AudioState {
  status: AudioStatus;
  owner?: string;
  request?: ResolvedAudioRequest;
  source?: AudioSource;
  verified?: boolean;
  actualVoice?: BrowserVoiceInfo;
  trace: readonly AudioTrace[];
  message?: string;
  errorCode?: string;
}
