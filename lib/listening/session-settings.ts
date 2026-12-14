export const LISTENING_MODES = ['basic', 'standard', 'challenge'] as const;
export type ListeningMode = typeof LISTENING_MODES[number];
export const LISTENING_SPEEDS = [0.85, 1, 1.15] as const;
export type ListeningSpeed = typeof LISTENING_SPEEDS[number];

export const DEFAULT_LISTENING_SPEED: Record<ListeningMode, ListeningSpeed> = {
  basic: 0.85,
  standard: 1,
  challenge: 1.15,
};

export interface ListeningSessionSettings {
  mode: ListeningMode;
  speed: ListeningSpeed;
  playedExampleIds: string[];
  revealedExampleIds: string[];
}

export function isListeningMode(value: unknown): value is ListeningMode {
  return typeof value === 'string' && LISTENING_MODES.includes(value as ListeningMode);
}

export function isListeningSpeed(value: unknown): value is ListeningSpeed {
  return typeof value === 'number' && LISTENING_SPEEDS.includes(value as ListeningSpeed);
}

export function canRevealChallengeOptions(mode: ListeningMode, hasSuccessfulPlayback: boolean) {
  return mode === 'challenge' && hasSuccessfulPlayback;
}

export function shouldShowListeningOptions(mode: ListeningMode, revealed: boolean, submitted: boolean) {
  return mode !== 'challenge' || revealed || submitted;
}

export function parseListeningSessionSettings(value: string | null): ListeningSessionSettings | undefined {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(value) as Partial<ListeningSessionSettings>;
    if (!isListeningMode(parsed.mode) || !isListeningSpeed(parsed.speed) || !Array.isArray(parsed.playedExampleIds) ||
        !parsed.playedExampleIds.every(id => typeof id === 'string' && id.length > 0) || !Array.isArray(parsed.revealedExampleIds) ||
        !parsed.revealedExampleIds.every(id => typeof id === 'string' && id.length > 0)) return undefined;
    return {
      mode: parsed.mode,
      speed: parsed.speed,
      playedExampleIds: [...new Set(parsed.playedExampleIds)],
      revealedExampleIds: [...new Set(parsed.revealedExampleIds)],
    };
  } catch {
    return undefined;
  }
}

export function listeningSessionSettingsKey(sessionId: string) {
  return `little-by-little:listening-session:v1:${sessionId}`;
}
