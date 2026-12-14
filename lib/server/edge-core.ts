import { resolveRequest } from '../audio/request';
import type { AudioRequest, ResolvedAudioRequest } from '../audio/types';
import { ProviderError } from './provider-error';

export interface EdgeVoice {
  id:string;
  displayName:string;
  gender:'female'|'male';
  locale:'en-GB';
  source:'edge-tts';
}
interface RawVoice {
  ShortName?:unknown; Locale?:unknown; Gender?:unknown; VoiceType?:unknown;
  VoiceTag?:{TailoredScenarios?:unknown;ContentCategories?:unknown;VoicePersonalities?:unknown};
}
/** Filter current service results, rather than treating an old fixed list as truth. */
export function britishLearningVoices(rows:unknown):EdgeVoice[]{
  if(!Array.isArray(rows))throw new ProviderError('edge-invalid-voices','Edge TTS unavailable：无法读取声音列表。',502);
  const blocked=/maisie|child|kid|cartoon|character|roleplay|drama/i;
  return rows.flatMap((row:RawVoice)=>{
    const id=row?.ShortName;
    if(typeof id!=='string'||!/^en-GB-[A-Za-z]+Neural$/.test(id)||row.Locale!=='en-GB')return [];
    if(row.Gender!=='Female'&&row.Gender!=='Male')return [];
    if(row.VoiceType&&row.VoiceType!=='Neural')return [];
    const tags=[...(Array.isArray(row.VoiceTag?.TailoredScenarios)?row.VoiceTag.TailoredScenarios:[]),...(Array.isArray(row.VoiceTag?.ContentCategories)?row.VoiceTag.ContentCategories:[]),...(Array.isArray(row.VoiceTag?.VoicePersonalities)?row.VoiceTag.VoicePersonalities:[])].filter((part):part is string=>typeof part==='string').join(' ');
    if(blocked.test(`${id} ${tags}`))return [];
    return [{id,displayName:id.slice(6,-6),gender:row.Gender.toLowerCase() as 'female'|'male',locale:'en-GB' as const,source:'edge-tts' as const}];
  }).sort((a,b)=>a.gender.localeCompare(b.gender)||a.displayName.localeCompare(b.displayName));
}
export function validateEdgeRequest(input:unknown):ResolvedAudioRequest{
  if(!input||typeof input!=='object')throw new ProviderError('invalid-request','请输入有效的语音请求。',400);
  const data=input as Record<string,unknown>;
  if(typeof data.voiceId!=='string'||!/^en-GB-[A-Za-z]+Neural$/.test(data.voiceId))throw new ProviderError('invalid-voice','请选择当前可用的英式声音。',400);
  if(typeof data.text!=='string'||!data.text.trim()||data.text.length>2000)throw new ProviderError('invalid-text','朗读文本必须为 1–2000 个字符。',400);
  if(data.type!=='word'&&data.type!=='sentence')throw new ProviderError('invalid-type','请选择单词或句子。',400);
  if(typeof data.speed!=='number'||![0.7,0.75,0.85,1,1.15,1.25].includes(data.speed))throw new ProviderError('invalid-speed','试听语速不受支持。',400);
  if((data.locale!==undefined&&data.locale!=='en-GB')||(data.accent!==undefined&&data.accent!=='british'))throw new ProviderError('invalid-locale','当前只支持 British English。',400);
  if(data.pronunciationOverride!==undefined)throw new ProviderError('override-not-enabled','当前 Edge TTS 不支持发音覆盖；已保留未来接口。',400);
  for(const field of ['ipa','context','pronunciationVersion'])if(data[field]!==undefined&&(typeof data[field]!=='string'||(data[field] as string).length>2000))throw new ProviderError('invalid-request','发音上下文格式无效。',400);
  try{return resolveRequest({text:data.text,type:data.type,voiceId:data.voiceId,speed:data.speed,locale:'en-GB',accent:'british',sourcePreference:'no-browser-fallback',ipa:data.ipa as string|undefined,context:data.context as string|undefined,pronunciationVersion:data.pronunciationVersion as string|undefined} satisfies AudioRequest)}
  catch{throw new ProviderError('invalid-request','语音请求无效。',400)}
}
export function edgeRate(speed:number){const difference=Math.round((speed-1)*100);return `${difference>=0?'+':''}${difference}%`}
