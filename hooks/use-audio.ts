'use client';
import { useCallback, useEffect, useId, useSyncExternalStore } from 'react';
import { audioService } from '@/lib/audio';
import { IDLE_AUDIO_STATE } from '@/lib/audio/service';
import type { AudioRequest } from '@/lib/audio';

export function useAudio() {
  const owner = useId();
  const globalState = useSyncExternalStore(audioService.subscribe, audioService.getSnapshot, () => IDLE_AUDIO_STATE);
  const state = globalState.owner === owner ? globalState : IDLE_AUDIO_STATE;
  useEffect(() => () => audioService.stop(owner), [owner]);
  const speak = useCallback((request: AudioRequest) => audioService.speak(request, owner), [owner]);
  const stop = useCallback(() => audioService.stop(owner), [owner]);
  return {
    state,
    busy: state.status === 'resolving' || state.status === 'playing',
    speak, stop,
  };
}
