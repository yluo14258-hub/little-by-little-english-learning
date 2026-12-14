import { DEFAULT_VOICE_ID, VOICES } from './voices';
import type { AudioRequest } from './types';

export const AUDIO_PREFERENCE_KEY='little-by-little:audio-preference:v1';
export const PREFERENCE_RATES=[0.85,1,1.15] as const;
export interface AudioPreference {
  voiceId:string;
  displayName:string;
  gender:'female'|'male';
  locale:'en-GB';
  provider:'edge-tts';
  rate:number;
}
export function preferenceFor(voiceId=DEFAULT_VOICE_ID,rate=1):AudioPreference{
  const voice=VOICES.find(item=>item.id===voiceId&&item.enabled);
  if(!voice)throw new Error('请选择支持的全站声音。');
  if(!PREFERENCE_RATES.some(value=>value===rate))throw new Error('不支持的默认语速。');
  return {voiceId:voice.id,displayName:voice.displayName,gender:voice.gender as 'female'|'male',locale:'en-GB',provider:'edge-tts',rate};
}
export const DEFAULT_AUDIO_PREFERENCE=preferenceFor();
export function applyAudioPreference(request:AudioRequest,preference:AudioPreference):AudioRequest{
  return {...request,voiceId:request.voiceId??preference.voiceId,speed:request.speed??preference.rate};
}
export function parseAudioPreference(value:string|null):AudioPreference{
  if(!value)return DEFAULT_AUDIO_PREFERENCE;
  try{
    const saved=JSON.parse(value) as {voiceId?:unknown;rate?:unknown};
    if(typeof saved.voiceId==='string'&&typeof saved.rate==='number')return preferenceFor(saved.voiceId,saved.rate);
  }catch{}
  return DEFAULT_AUDIO_PREFERENCE;
}
let current=DEFAULT_AUDIO_PREFERENCE;
let loaded=false;
const listeners=new Set<()=>void>();
function publish(next:AudioPreference){current=next;listeners.forEach(listener=>listener())}
export const audioPreferenceStore={
  subscribe(listener:()=>void){listeners.add(listener);return()=>{listeners.delete(listener)}},
  getSnapshot(){return current},
  getServerSnapshot(){return DEFAULT_AUDIO_PREFERENCE},
  hydrate(){
    if(loaded||typeof window==='undefined')return;
    loaded=true;
    try{publish(parseAudioPreference(window.localStorage.getItem(AUDIO_PREFERENCE_KEY)))}catch{publish(DEFAULT_AUDIO_PREFERENCE)}
    window.addEventListener('storage',event=>{
      if(event.key===AUDIO_PREFERENCE_KEY)publish(parseAudioPreference(event.newValue));
    });
  },
  update(changes:{voiceId?:string;rate?:number}){
    const next=preferenceFor(changes.voiceId??current.voiceId,changes.rate??current.rate);
    publish(next);
    try{window.localStorage.setItem(AUDIO_PREFERENCE_KEY,JSON.stringify(next))}catch{}
  },
};
