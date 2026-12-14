import 'server-only';
import { Communicate, listVoices } from 'edge-tts.js';
import WebSocket from 'ws';
import { britishLearningVoices, edgeRate, validateEdgeRequest, type EdgeVoice } from './edge-core';
import { createEdgeV2Connect } from './edge-connection';
import { ProviderError } from './provider-error';

let cached:{voices:EdgeVoice[];expires:number}|undefined;
let pending:Promise<EdgeVoice[]>|undefined;
let recent:number[]=[];
let inFlight=0;

async function bounded<T>(work:Promise<T>,signal:AbortSignal,ms:number,onCancel?:()=>void):Promise<T>{
  if(signal.aborted)throw new ProviderError('cancelled','播放请求已取消。',499);
  let timer:ReturnType<typeof setTimeout>|undefined;
  let rejectAbort:((reason:unknown)=>void)|undefined;
  const interrupted=new Promise<never>((_,reject)=>{rejectAbort=reject});
  const abort=()=>{onCancel?.();rejectAbort?.(new ProviderError('cancelled','播放请求已取消。',499))};
  signal.addEventListener('abort',abort,{once:true});
  timer=setTimeout(()=>{onCancel?.();rejectAbort?.(new ProviderError('edge-timeout','Edge TTS unavailable：网络请求超时，请重试。',504))},ms);
  try{return await Promise.race([work,interrupted])}
  finally{clearTimeout(timer);signal.removeEventListener('abort',abort)}
}
export async function edgeVoices(signal:AbortSignal):Promise<EdgeVoice[]>{
  if(cached&&cached.expires>Date.now())return cached.voices;
  pending??=listVoices().then(rows=>{
    const voices=britishLearningVoices(rows);
    if(!voices.length)throw new ProviderError('edge-no-british-voices','Edge TTS unavailable：当前没有适合学习的英式声音。',502);
    cached={voices,expires:Date.now()+10*60*1000};return voices;
  }).finally(()=>{pending=undefined});
  try{return await bounded(pending,signal,12000)}
  catch(error){if(error instanceof ProviderError)throw error;throw new ProviderError('edge-voice-list-failed','Edge TTS unavailable：声音列表暂时不可用，请稍后重试。',502)}
}
export async function edgeSynthesize(input:unknown,signal:AbortSignal){
  const request=validateEdgeRequest(input);
  const voices=await edgeVoices(signal);
  if(!voices.some(voice=>voice.id===request.voiceId))throw new ProviderError('edge-voice-unavailable','Edge TTS unavailable：当前声音列表中没有这个英式声音。',422);
  const now=Date.now();recent=recent.filter(time=>now-time<60000);
  if(recent.length>=30||inFlight>=3)throw new ProviderError('edge-local-limit','Edge TTS unavailable：播放请求过快，请稍后再试。',429);
  recent.push(now);inFlight++;
  let socket:WebSocket|undefined;
  try{
    const communicate=new Communicate(request.text,request.voiceId,{
      rate:edgeRate(request.speed),
      // Keep natural pitch and volume; the library defaults both to zero.
      connect:createEdgeV2Connect(signal,created=>{socket=created}),
    });
    const work=(async()=>{
      const chunks:Uint8Array[]=[];let size=0;
      for await(const chunk of communicate.stream()){
        if(signal.aborted)throw new ProviderError('cancelled','播放请求已取消。',499);
        if(chunk.type==='audio'){
          size+=chunk.data.length;
          if(size>5_000_000){socket?.terminate();throw new ProviderError('edge-audio-too-large','Edge TTS unavailable：返回音频超出试听限制。',502)}
          chunks.push(chunk.data);
        }
      }
      if(size<128)throw new ProviderError('edge-empty-audio','Edge TTS unavailable：没有收到可播放音频。',502);
      const audio=Buffer.concat(chunks);
      if(!(audio[0]===73&&audio[1]===68&&audio[2]===51)&&!(audio[0]===255&&(audio[1]&224)===224))throw new ProviderError('edge-invalid-audio','Edge TTS unavailable：返回内容不是 MP3。',502);
      return audio;
    })();
    const audio=await bounded(work,signal,25000,()=>socket?.terminate());
    return {audio,voiceId:request.voiceId};
  }catch(error){
    if(error instanceof ProviderError)throw error;
    throw new ProviderError('edge-request-failed','Edge TTS unavailable：在线语音生成失败，请稍后重试。',502);
  }finally{inFlight--;socket?.close()}
}
export function edgeErrorResponse(error:unknown){
  const safe=error instanceof ProviderError?error:new ProviderError('edge-unavailable','Edge TTS unavailable：语音服务暂时不可用。');
  return Response.json({error:{code:safe.code,message:safe.message}},{status:safe.status,headers:{'Cache-Control':'no-store'}});
}
