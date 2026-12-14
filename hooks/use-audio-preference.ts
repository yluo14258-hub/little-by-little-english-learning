'use client';
import {useCallback,useEffect,useState,useSyncExternalStore} from 'react';
import {audioService} from '@/lib/audio';
import {applyAudioPreference,audioPreferenceStore} from '@/lib/audio/preference';
import {useAudio} from './use-audio';
import type {AudioRequest} from '@/lib/audio/types';

export function useAudioPreference(){
  const preference=useSyncExternalStore(audioPreferenceStore.subscribe,audioPreferenceStore.getSnapshot,audioPreferenceStore.getServerSnapshot);
  const [ready,setReady]=useState(false);
  useEffect(()=>{audioPreferenceStore.hydrate();setReady(true)},[]);
  const setVoice=useCallback((voiceId:string)=>{audioService.stop();audioPreferenceStore.update({voiceId})},[]);
  const setRate=useCallback((rate:number)=>{audioService.stop();audioPreferenceStore.update({rate})},[]);
  return {preference,setVoice,setRate,ready};
}
export function usePreferredAudio(){
  const audio=useAudio();
  const {preference,ready}=useAudioPreference();
  const speak=useCallback((request:AudioRequest)=>audio.speak(applyAudioPreference(request,preference)),[audio.speak,preference]);
  return {...audio,speak,preference,ready};
}
