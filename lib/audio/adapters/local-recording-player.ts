/** Local microphone playback only. This does not enter the TTS Audio Service or persist media. */
export class LocalRecordingPlayer {
  private audio: HTMLAudioElement | undefined;
  private timeout: ReturnType<typeof setTimeout> | undefined;

  play(sourceUrl: string, onEnded: () => void, onError: () => void): void {
    this.stop();
    const audio = new Audio();
    this.audio = audio;
    audio.preload = 'auto';
    audio.onended = () => { this.finish(audio); onEnded(); };
    audio.onerror = () => { this.finish(audio); onError(); };
    audio.src = sourceUrl;
    this.timeout = setTimeout(() => { this.finish(audio); onError(); }, 120_000);
    try {
      const result = audio.play();
      result?.catch(() => { if (this.audio !== audio) return; this.finish(audio); onError(); });
    } catch { this.finish(audio); onError(); }
  }

  stop(): void {
    if (this.audio) this.finish(this.audio);
  }

  private finish(audio: HTMLAudioElement): void {
    if (this.audio !== audio) return;
    this.audio = undefined;
    if (this.timeout) clearTimeout(this.timeout);
    this.timeout = undefined;
    audio.onended = null; audio.onerror = null;
    audio.pause(); audio.removeAttribute('src'); audio.load();
  }
}
