import { test } from 'node:test';
import assert from 'node:assert/strict';
import { britishLearningVoices, edgeRate, validateEdgeRequest } from '../lib/server/edge-core';
import { ProviderError } from '../lib/server/provider-error';
import { assertSameOrigin } from '../lib/server/request-guard';
import { VOICE_LAB_WORDS, VOICE_LAB_SENTENCES, VOICE_LAB_SPEEDS } from '../lib/audio/voice-lab-content';
import { VOICES } from '../lib/audio/voices';
import {DEFAULT_AUDIO_PREFERENCE,applyAudioPreference,parseAudioPreference,preferenceFor} from '../lib/audio/preference';
import { AudioService } from '../lib/audio/service';
import { cloudProvider } from '../lib/audio/adapters/cloud-provider';
import { resolveRequest, createCacheKey } from '../lib/audio/request';
import { AudioError } from '../lib/audio/errors';
import { generateSecMsGecV2Parts } from '../lib/server/edge-token';
import { createEdgeV2Connect } from '../lib/server/edge-connection';
import { EventEmitter } from 'node:events';
import type WebSocket from 'ws';

const request={text:'apple',type:'word' as const,voiceId:'en-GB-LibbyNeural',speed:1,sourcePreference:'no-browser-fallback' as const};
const raw=(id:string,gender='Female',tag:string[]=['General'])=>({ShortName:id,Locale:'en-GB',Gender:gender,VoiceType:'Neural',VoiceTag:{ContentCategories:tag}});

test('v2 handshake token matches the upstream fixed vector part by part',()=>{
  const token=generateSecMsGecV2Parts(1791888000);
  assert.equal(token.sha256,'56E821F95D4579C5B7C7E33DC7303FF379EC36D510213555BBBB9EB17EF15876');
  assert.equal(token.cs64,'492D7694A183A45E');
  assert.equal(token.token,'492D7694A183A45E-56E821F95D4579C5B7C7E33DC7303FF379EC36D510213555BBBB9EB17EF15876');
  assert.equal(token.version,'2-143.0.3650.75');
});
test('Edge v2 handshake rejection and timeout return promptly with safe provider errors',async()=>{
  for(const [status,code] of [[403,'edge-handshake-rejected'],[429,'edge-rate-limited']] as const){
    const socket=new EventEmitter() as EventEmitter&{terminate:()=>void};socket.terminate=()=>socket.emit('close',1006,Buffer.alloc(0));
    let requestedUrl:URL|undefined;
    const connect=createEdgeV2Connect(new AbortController().signal,()=>{},1500,(url)=>{requestedUrl=url;setImmediate(()=>socket.emit('unexpected-response',{}, {statusCode:status}));return socket as unknown as WebSocket});
    const started=Date.now();
    await assert.rejects(connect('ws://example.invalid/audio?Sec-MS-GEC=old&Sec-MS-GEC-Version=1-old'),error=>{
      assert.ok(error instanceof ProviderError);assert.equal(error.code,code);return true;
    });
    assert.ok(Date.now()-started<1000);
    assert.equal(requestedUrl?.searchParams.get('Sec-MS-GEC-Version'),'2-143.0.3650.75');
    assert.match(requestedUrl?.searchParams.get('Sec-MS-GEC')??'',/^[A-F0-9]{16}-[A-F0-9]{64}$/);
  }
  const socket=new EventEmitter() as EventEmitter&{terminated:boolean;terminate:()=>void};socket.terminated=false;socket.terminate=()=>{socket.terminated=true};
  await assert.rejects(createEdgeV2Connect(new AbortController().signal,()=>{},100,()=>socket as unknown as WebSocket)('ws://example.invalid/audio'),error=>{
    assert.ok(error instanceof ProviderError);assert.equal(error.code,'edge-connect-timeout');return true;
  });
  assert.equal(socket.terminated,true);
});
test('Edge connection errors and early closes fail explicitly, then a later attempt can retry',async()=>{
  for(const [event,code] of [['error','edge-connect-failed'],['close','edge-connect-closed']] as const){
    const socket=new EventEmitter() as EventEmitter&{terminate:()=>void};socket.terminate=()=>{};
    const connect=createEdgeV2Connect(new AbortController().signal,()=>{},1000,()=>{setImmediate(()=>socket.emit(event,event==='close'?1006:new Error('network')));return socket as unknown as WebSocket});
    await assert.rejects(connect('ws://example.invalid/audio'),error=>{
      assert.ok(error instanceof ProviderError);assert.equal(error.code,code);return true;
    });
  }
  const first=new EventEmitter() as EventEmitter&{terminate:()=>void};first.terminate=()=>{};
  const second=new EventEmitter() as EventEmitter&{terminate:()=>void};second.terminate=()=>{};
  let attempt=0;
  const connect=createEdgeV2Connect(new AbortController().signal,()=>{},1000,()=>{
    const socket=attempt++===0?first:second;
    setImmediate(()=>attempt===1?socket.emit('unexpected-response',{}, {statusCode:403}):socket.emit('open'));
    return socket as unknown as WebSocket;
  });
  await assert.rejects(connect('ws://example.invalid/audio'));
  assert.equal(await connect('ws://example.invalid/audio'),second as unknown as WebSocket);
});
test('cancelling a connecting WebSocket consumes its expected termination error',async()=>{
  const controller=new AbortController();
  const socket=new EventEmitter() as EventEmitter&{terminate:()=>void};
  socket.terminate=()=>socket.emit('error',new Error('WebSocket was closed before the connection was established'));
  const connect=createEdgeV2Connect(controller.signal,()=>{},1000,()=>socket as unknown as WebSocket);
  const pending=connect('ws://example.invalid/audio');
  controller.abort();
  await assert.rejects(pending,error=>error instanceof ProviderError&&error.code==='cancelled');
  assert.equal(socket.listenerCount('error'),0);
});

test('live voice filter keeps British adult neural voices, removes child and other locales',()=>{
  const list=britishLearningVoices([raw('en-GB-LibbyNeural'),raw('en-GB-SoniaNeural'),raw('en-GB-MaisieNeural'),raw('en-GB-RyanNeural','Male'),raw('en-GB-ThomasNeural','Male'),raw('en-US-JennyNeural'),raw('en-GB-AnaNeural','Female',['Cartoon'])]);
  assert.deepEqual(list.map(voice=>voice.id),['en-GB-LibbyNeural','en-GB-SoniaNeural','en-GB-RyanNeural','en-GB-ThomasNeural']);
  assert.ok(list.every(voice=>voice.source==='edge-tts'&&voice.locale==='en-GB'));
  assert.throws(()=>britishLearningVoices({}),ProviderError);
});
test('identical learning material and natural default rate are retained',()=>{
  assert.equal(VOICE_LAB_WORDS.length,14);assert.equal(VOICE_LAB_SENTENCES.length,7);
  assert.equal(VOICE_LAB_SENTENCES[5],'I read English every day.');assert.equal(VOICE_LAB_SENTENCES[6],'I read the report yesterday.');
  assert.deepEqual([...VOICE_LAB_SPEEDS],[.85,1,1.15]);
  assert.equal(edgeRate(.85),'-15%');assert.equal(edgeRate(1),'+0%');assert.equal(edgeRate(1.15),'+15%');
});
test('API accepts en-GB candidate metadata but rejects invalid or unsafe requests',()=>{
  const resolved=validateEdgeRequest({...request,ipa:'/red/',context:'I read the report yesterday.'});
  assert.equal(resolved.provider,'edge-tts');assert.equal(resolved.ipa,'/red/');assert.equal(resolved.context,'I read the report yesterday.');
  for(const patch of [{voiceId:'en-US-JennyNeural'},{voiceId:'en-GB-Sonia:DragonHDLatestNeural'},{speed:.5},{speed:'1'},{locale:'en-US'},{text:''},{type:'invalid'},{pronunciationOverride:{alphabet:'ipa',phoneme:'red'}}])assert.throws(()=>validateEdgeRequest({...request,...patch}),ProviderError);
});
test('all four learning voices are supported and Sonia is the first-use default',()=>{
  assert.deepEqual(VOICES.map(voice=>voice.displayName),['Sonia','Libby','Ryan','Thomas']);
  assert.equal(VOICES.filter(voice=>voice.isDefault).length,1);
  assert.equal(DEFAULT_AUDIO_PREFERENCE.voiceId,'en-GB-SoniaNeural');
  assert.equal(DEFAULT_AUDIO_PREFERENCE.rate,1);
  assert.equal(parseAudioPreference(null),DEFAULT_AUDIO_PREFERENCE);
  assert.equal(parseAudioPreference('{broken'),DEFAULT_AUDIO_PREFERENCE);
  assert.equal(parseAudioPreference(JSON.stringify({voiceId:'en-GB-MaisieNeural',rate:1})),DEFAULT_AUDIO_PREFERENCE);
  assert.deepEqual(parseAudioPreference(JSON.stringify({voiceId:'en-GB-ThomasNeural',rate:.85})),preferenceFor('en-GB-ThomasNeural',.85));
});
test('exercise voice and rate overrides take priority over global defaults',()=>{
  const chosen=preferenceFor('en-GB-RyanNeural',1.15);
  assert.deepEqual(applyAudioPreference({text:'think',type:'word'},chosen),{text:'think',type:'word',voiceId:'en-GB-RyanNeural',speed:1.15});
  assert.deepEqual(applyAudioPreference({text:'A coffee, please.',type:'sentence',speed:.7,voiceId:'en-GB-LibbyNeural'},chosen),{text:'A coffee, please.',type:'sentence',voiceId:'en-GB-LibbyNeural',speed:.7});
  assert.equal(validateEdgeRequest({...request,speed:.7}).speed,.7);
});
test('Edge Lab failure never plays browser fallback',async()=>{
  let fallback=0;const service=new AudioService({repository:{find:()=>null},cloud:{configured:true,generate:async()=>{throw new AudioError('edge-request-failed','Edge TTS unavailable：生成失败。')}},player:{play:async()=>{}},browser:{play:async()=>{fallback++}}});
  const result=await service.speak(request);assert.equal(result.errorCode,'edge-request-failed');assert.equal(fallback,0);assert.equal(result.source,undefined);
});
test('client provider uses only website endpoint and labels exact Edge voice',async()=>{
  const original=globalThis.fetch;let path='';
  globalThis.fetch=(async(url)=>{path=String(url);return new Response(new Uint8Array([255,243,100,196]),{headers:{'Content-Type':'audio/mpeg','X-Audio-Source':'edge-tts','X-Audio-Voice':request.voiceId}})}) as typeof fetch;
  try{const resolved=resolveRequest(request);const asset=await cloudProvider.generate(resolved,new AbortController().signal);assert.equal(path,'/api/audio/edge');assert.equal(asset?.cacheKey,createCacheKey(resolved));assert.ok(asset?.audioUrl.startsWith('blob:'));asset?.release?.()}
  finally{globalThis.fetch=original}
});
test('a failed Edge website response falls back once in lessons and surfaces final failure',async()=>{
  const original=globalThis.fetch;
  globalThis.fetch=(async()=>Response.json({error:{code:'edge-unavailable',message:'Edge TTS 暂时不可用。'}},{status:503})) as typeof fetch;
  let fallbackCalls=0;
  const browser={play:async()=>{fallbackCalls++}};
  const service=new AudioService({repository:{find:()=>null},cloud:cloudProvider,player:{play:async()=>{throw new Error('unexpected cloud playback')}},browser});
  try{
    const result=await service.speak({...request,sourcePreference:'auto'});
    assert.equal(result.status,'completed');assert.equal(result.source,'browser-fallback');assert.equal(fallbackCalls,1);
    const strict=await service.speak(request);
    assert.equal(strict.status,'error');assert.equal(strict.errorCode,'edge-unavailable');assert.equal(fallbackCalls,1);
    const failed=new AudioService({repository:{find:()=>null},cloud:cloudProvider,player:{play:async()=>{}},browser:{play:async()=>{throw new AudioError('browser-playback-failed','系统备用语音播放失败。')}}});
    const last=await failed.speak({...request,sourcePreference:'auto'});
    assert.equal(last.status,'error');assert.equal(last.message,'系统备用语音播放失败。');
  }finally{globalThis.fetch=original}
});
test('rapid switching cancels old provider request and allows only the latest audio',async()=>{
  const played:string[]=[];let firstSignal:AbortSignal|undefined;
  const service=new AudioService({repository:{find:()=>null},cloud:{configured:true,generate:(resolved,signal)=>{
    if(resolved.voiceId===request.voiceId){firstSignal=signal;return new Promise(()=>{})}
    return {...resolved,id:'second',audioUrl:'blob:http://localhost/second',verified:false,generatedAt:'now',lastUsedAt:null,cacheStatus:'generated' as const,version:'1',cacheKey:createCacheKey(resolved)};
  }},player:{play:async(asset)=>{played.push(asset.voiceId)}},browser:{play:async()=>{throw new Error('unexpected fallback')}}});
  void service.speak(request);const result=await service.speak({...request,voiceId:'en-GB-RyanNeural'});
  assert.equal(firstSignal?.aborted,true);assert.deepEqual(played,['en-GB-RyanNeural']);assert.equal(result.status,'completed');
});
test('origin guard accepts local host binding and blocks other sites',()=>{
  assert.doesNotThrow(()=>assertSameOrigin(new Request('http://0.0.0.0:3000/api/audio/edge',{headers:{host:'localhost:3000',origin:'http://localhost:3000','sec-fetch-site':'same-origin'}})));
  assert.throws(()=>assertSameOrigin(new Request('http://localhost:3000/api/audio/edge',{headers:{host:'localhost:3000',origin:'https://other.example'}})),ProviderError);
});
