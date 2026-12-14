import type { SpeakingPracticeItem } from './repository';

export type SpeakingMode = 'shadowing' | 'recall';
export interface SpeakingSessionState {
  sessionId: string;
  mode: SpeakingMode;
  index: number;
  referenceViewed: boolean;
  recordingReady: boolean;
}

export function speakingSessionKey(sessionId: string) {
  return `little-by-little:speaking-session:v1:${sessionId}`;
}

export function parseSpeakingSessionState(value: string | null, sessionId: string, itemCount: number): SpeakingSessionState | undefined {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(value) as Partial<SpeakingSessionState>;
    if (parsed.sessionId !== sessionId || !['shadowing', 'recall'].includes(parsed.mode as string) ||
        !Number.isInteger(parsed.index) || (parsed.index as number) < 0 || (parsed.index as number) >= itemCount ||
        typeof parsed.referenceViewed !== 'boolean' || typeof parsed.recordingReady !== 'boolean') return undefined;
    return parsed as SpeakingSessionState;
  } catch {
    return undefined;
  }
}

export function speakingActivityId(sessionId: string, item: Pick<SpeakingPracticeItem, 'id'>) {
  return `speaking:${sessionId}:${item.id}:complete`;
}
