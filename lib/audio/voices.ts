import type { VoiceConfig } from './types';

/** The four supported learning voices. Voice Lab still lists the provider live. */
export const VOICES: readonly VoiceConfig[] = [
  { id:'en-GB-SoniaNeural', displayName:'Sonia', gender:'female', accent:'british', locale:'en-GB', provider:'edge-tts', model:'edge-neural-v1', enabled:true, isDefault:true, fallbackPriority:['en-GB','en'] },
  { id:'en-GB-LibbyNeural', displayName:'Libby', gender:'female', accent:'british', locale:'en-GB', provider:'edge-tts', model:'edge-neural-v1', enabled:true, isDefault:false, fallbackPriority:['en-GB','en'] },
  { id:'en-GB-RyanNeural', displayName:'Ryan', gender:'male', accent:'british', locale:'en-GB', provider:'edge-tts', model:'edge-neural-v1', enabled:true, isDefault:false, fallbackPriority:['en-GB','en'] },
  { id:'en-GB-ThomasNeural', displayName:'Thomas', gender:'male', accent:'british', locale:'en-GB', provider:'edge-tts', model:'edge-neural-v1', enabled:true, isDefault:false, fallbackPriority:['en-GB','en'] },
];
export const DEFAULT_VOICE_ID = 'en-GB-SoniaNeural';
export function getVoice(id=DEFAULT_VOICE_ID):VoiceConfig {
  const voice=VOICES.find(item=>item.id===id&&item.enabled);
  if(voice)return voice;
  // Voice Lab can inspect newly listed en-GB voices without changing the
  // four official learning preferences. The server checks live membership.
  if(/^en-GB-[A-Za-z]+Neural$/.test(id))return {id,displayName:id.slice(6,-6),gender:'neutral',accent:'british',locale:'en-GB',provider:'edge-tts',model:'edge-neural-v1',enabled:true,isDefault:false,fallbackPriority:['en-GB','en']};
  throw new Error('未知或尚未启用的声音，请重新选择。');
}
