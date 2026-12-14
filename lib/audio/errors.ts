export class AudioError extends Error {
  constructor(public readonly code: string, message: string) { super(message); this.name = 'AudioError'; }
}
export function cancelled(): AudioError { return new AudioError('cancelled', '播放已停止。'); }
export function throwIfAborted(signal: AbortSignal) { if (signal.aborted) throw cancelled(); }
export function toAudioError(error: unknown): AudioError {
  return error instanceof AudioError ? error : new AudioError('playback-failed', '暂时无法播放语音，请再试一次，或先阅读文本。');
}
