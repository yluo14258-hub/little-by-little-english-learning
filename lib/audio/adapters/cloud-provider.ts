import { AudioError, throwIfAborted } from '../errors';
import { createCacheKey } from '../request';
import type { CloudTtsProvider } from '../types';

/** Browser adapter only calls our own backend; provider details stay server-side. */
export const cloudProvider: CloudTtsProvider = {
  configured:true,
  async generate(request,signal){
    if(request.provider!=='edge-tts')return null;
    throwIfAborted(signal);
    let response:Response;
    try{response=await fetch('/api/audio/edge',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request),signal,cache:'no-store'});}
    catch{throwIfAborted(signal);throw new AudioError('edge-network','Edge TTS unavailable：无法连接网站语音接口。');}
    if(!response.ok){
      const body=await response.json().catch(()=>null);
      throw new AudioError(body?.error?.code??'edge-unavailable',body?.error?.message??'Edge TTS unavailable：生成失败，请重试。');
    }
    if(response.headers.get('X-Audio-Source')!=='edge-tts'||response.headers.get('X-Audio-Voice')!==request.voiceId||!response.headers.get('content-type')?.startsWith('audio/mpeg'))throw new AudioError('edge-invalid-audio','Edge TTS unavailable：音频来源或声音身份不匹配。');
    const blob=await response.blob();throwIfAborted(signal);
    if(!blob.size||blob.size>5_000_000)throw new AudioError('edge-empty-audio','Edge TTS unavailable：返回音频无效。');
    const url=URL.createObjectURL(blob);let released=false;
    const release=()=>{if(!released){URL.revokeObjectURL(url);released=true;}};
    return {...request,id:crypto.randomUUID(),audioUrl:url,verified:false,generatedAt:new Date().toISOString(),lastUsedAt:null,cacheStatus:'generated',version:'1',cacheKey:createCacheKey(request),release};
  },
};
