import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AudioService } from '../lib/audio/service';
import { AudioError } from '../lib/audio/errors';
import { createCacheKey, resolveRequest } from '../lib/audio/request';
import { bounded } from '../lib/audio/async';
import { BrowserTtsFallback, selectFallbackVoice } from '../lib/audio/adapters/browser-fallback';
import { getVoice } from '../lib/audio/voices';
import type { AudioAsset, AudioAssetRepository, AudioPlayer, BrowserFallback, CloudTtsProvider, ResolvedAudioRequest } from '../lib/audio/types';

const input = { text: 'read', type: 'word' as const };
function asset(request: ResolvedAudioRequest, overrides: Partial<AudioAsset> = {}): AudioAsset {
  return { ...request, id: 'fixture', audioUrl: '/fixtures/read.mp3', verified: true, generatedAt: '2026-09-25T00:00:00Z', lastUsedAt: null, cacheStatus: 'verified', version: '1', cacheKey: createCacheKey(request), ...overrides };
}
function setup(options: { repository?: AudioAssetRepository; cloud?: CloudTtsProvider; player?: AudioPlayer; browser?: BrowserFallback } = {}) {
  const calls: string[] = [];
  const service = new AudioService({
    repository: options.repository ?? { find: () => { calls.push('cache'); return null; } },
    cloud: options.cloud ?? { configured: false, generate: () => { throw new Error('unconfigured cloud must not run'); } },
    player: options.player ?? { play: async (_asset,_request,_signal,callbacks) => { calls.push('asset'); callbacks.onStart(); } },
    browser: options.browser ?? { play: async (_request,_voice,_signal,callbacks) => { calls.push('fallback'); callbacks.onStart(); } },
  });
  return {service,calls};
}

test('Phase 1 cache miss → cloud unavailable → fallback starts synchronously in tap', async () => {
  const {service,calls} = setup(); const pending = service.speak(input);
  assert.deepEqual(calls, ['cache','fallback']);
  const state = await pending;
  assert.equal(state.source,'browser-fallback'); assert.equal(state.verified,false); assert.equal(state.status,'completed');
  assert.deepEqual(state.trace.slice(0,4).map(item=>item.code),['request-resolved','cache-miss','cloud-unavailable','browser-fallback-used']);
});
test('verified cache wins; never generate or fall back', async () => {
  const {service,calls} = setup({ repository:{find:request=>asset(request)}, cloud:{configured:true,generate:()=>{throw new Error('should not be called')}} });
  assert.equal((await service.speak(input)).source,'verified-cache'); assert.deepEqual(calls,['asset']);
});
test('unverified, stale or wrong metadata is not formal cache even with matching stored key', async () => {
  for (const overrides of [{verified:false},{cacheStatus:'stale' as const},{voiceId:'other'},{speed:0.75}]) {
    const {service} = setup({repository:{find:request=>asset(request,overrides)}});
    const state = await service.speak(input); assert.equal(state.source,'browser-fallback'); assert.ok(state.trace.some(event=>event.code==='cache-rejected'));
  }
});
test('missing file continues to cloud, preserving generated-but-unverified status', async () => {
  const {service} = setup({repository:{find:request=>asset(request)}, cloud:{configured:true,generate:request=>asset(request,{verified:false,cacheStatus:'generated',id:'cloud'})},player:{play:async audio=>{if(audio.id==='fixture')throw new Error('404')}}});
  const state = await service.speak(input); assert.equal(state.source,'cloud'); assert.equal(state.verified,false); assert.equal(state.status,'completed');
});
test('cache and cloud errors recover to fallback; fallback errors stay friendly', async () => {
  const {service} = setup({repository:{find:()=>{throw new Error('cache unavailable')}},cloud:{configured:true,generate:async()=>{throw new Error('cloud unavailable')}},browser:{play:async()=>{throw new AudioError('browser-unsupported','此浏览器不支持备用朗读。')}}});
  const state = await service.speak(input); assert.equal(state.status,'error'); assert.equal(state.errorCode,'browser-unsupported'); assert.equal(state.message,'此浏览器不支持备用朗读。');
  assert.ok(state.trace.some(item=>item.code==='cache-failed')); assert.ok(state.trace.some(item=>item.code==='cloud-failed'));
});
test('formal-only and verified-only policies never silently use browser voices', async () => {
  for (const sourcePreference of ['no-browser-fallback','verified-only'] as const) {
    const {service,calls}=setup(); const state=await service.speak({...input,sourcePreference}); assert.equal(state.status,'error'); assert.deepEqual(calls,['cache']);
  }
});
test('autoplay denial requests another tap without trying another source', async () => {
  const {service,calls}=setup({repository:{find:request=>asset(request)},player:{play:async()=>{throw new AudioError('autoplay-blocked','请再次点击播放按钮。')}}});
  const state=await service.speak(input);assert.equal(state.errorCode,'autoplay-blocked');assert.deepEqual(calls,[]);
});
test('late cache result after cancellation never starts audio or overwrites a newer request', async () => {
  let resolveOld!:(value:AudioAsset|null)=>void;
  const {service,calls}=setup({repository:{find:request=>request.text==='old'?new Promise(resolve=>{resolveOld=resolve}):null}});
  const old=service.speak({...input,text:'old'},'old-page');const fresh=service.speak({...input,text:'new'},'new-page');
  service.stop('old-page');await fresh;resolveOld(asset(resolveRequest({...input,text:'old'})));await old;
  assert.deepEqual(calls,['fallback']);assert.equal(service.getSnapshot().request?.text,'new');assert.equal(service.getSnapshot().status,'completed');
});
test('stop aborts active playback and stale onStart cannot turn stopped into playing', async () => {
  let start!:()=>void;
  const {service}=setup({browser:{play:(_request,_voice,signal,callbacks)=>new Promise((_resolve,reject)=>{start=callbacks.onStart;signal.addEventListener('abort',()=>reject(new AudioError('cancelled','停止')));})}});
  const pending=service.speak(input,'owner');service.stop('other');assert.equal(service.getSnapshot().status,'resolving');service.stop('owner');start();await pending;assert.equal(service.getSnapshot().status,'stopped');
});
test('cache identities distinguish accent profiles, speed, context, IPA, override, model, provider and dictionary version', () => {
  const base=resolveRequest(input);const key=createCacheKey(base);
  const changes:Partial<ResolvedAudioRequest>[]=[{voiceId:'en-GB-RyanNeural'},{locale:'en-US',accent:'american'},{speed:.75},{context:'I read it yesterday.'},{ipa:'/red/'},{pronunciationOverride:{alphabet:'ipa',phoneme:'red'}},{provider:'future-provider'},{model:'model-2'},{pronunciationVersion:'v2'},{type:'sentence'},{normalizedText:'Read'}];
  for(const change of changes)assert.notEqual(createCacheKey({...base,...change}),key);
  assert.equal(createCacheKey(resolveRequest({...input,text:'  read\n '})),key);
  assert.equal(createCacheKey({...base,sourcePreference:'verified-only'}),key);
});
test('invalid requests fail before any source is consulted', async () => {
  const {service,calls}=setup();for(const request of [{...input,text:' '},{...input,speed:NaN},{...input,voiceId:'unknown'},{...input,locale:'en-US'},{...input,speed:3}])assert.equal((await service.speak(request)).status,'error');assert.deepEqual(calls,[]);
});
test('bounded source times out and cancellation releases pending work', async () => {
  const controller=new AbortController();await assert.rejects(Promise.resolve(bounded(new Promise(()=>{}),controller.signal,5)),/没有响应/);
  const pending=bounded(new Promise(()=>{}),controller.signal);controller.abort();await assert.rejects(Promise.resolve(pending),/停止/);
});
function voice(name:string,lang:string,isDefault=false):SpeechSynthesisVoice{return {name,lang,default:isDefault,voiceURI:name,localService:true};}
test('fallback prefers British locale, never guesses gender, supports late/empty voice list', () => {
  const list=[voice('US default','en-US',true),voice('UK available','en-GB')];
  assert.equal(selectFallbackVoice(list,getVoice())?.name,'UK available');
  assert.equal(selectFallbackVoice(list,getVoice('en-GB-RyanNeural'))?.name,'UK available');
  assert.equal(selectFallbackVoice([],getVoice()),undefined);
  assert.equal(selectFallbackVoice([voice('Chinese','zh-CN')],getVoice()),undefined);
});
test('real fallback adapter sets locale/rate, reports explicit voice and cleans up on stop', async () => {
  const utterance={} as SpeechSynthesisUtterance;let cancelCount=0;let chosen:SpeechSynthesisUtterance|undefined;let info='';
  const synthesis={getVoices:()=>[voice('UK available','en-GB')],cancel:()=>{cancelCount++},speak:(u:SpeechSynthesisUtterance)=>{chosen=u;u.onstart?.({} as SpeechSynthesisEvent)}} as unknown as SpeechSynthesis;
  const adapter=new BrowserTtsFallback(()=>({synthesis,createUtterance:()=>utterance}));const controller=new AbortController();
  const promise=adapter.play(resolveRequest({...input,speed:.75}),getVoice(),controller.signal,{onStart:()=>{},onVoice:value=>{info=value.name}});
  assert.equal(chosen?.lang,'en-GB');assert.equal(chosen?.rate,.75);assert.equal(info,'UK available');controller.abort();await assert.rejects(promise,/停止/);assert.equal(utterance.onend,null);assert.ok(cancelCount>=2);
});
test('empty initial voice list is reported honestly and does not delay first tap', async () => {
  const utterance={} as SpeechSynthesisUtterance;let selection='';let spoken=false;
  const adapter=new BrowserTtsFallback(()=>({createUtterance:()=>utterance,synthesis:{getVoices:()=>[],cancel:()=>{},speak:()=>{spoken=true;utterance.onend?.({} as SpeechSynthesisEvent)}} as unknown as SpeechSynthesis}));
  const promise=adapter.play(resolveRequest(input),getVoice(),new AbortController().signal,{onStart:()=>{},onVoice:info=>{selection=info.selection}});assert.ok(spoken);await promise;assert.equal(selection,'browser-default');
});
test('unsupported environment and browser not-allowed events reject safely', async () => {
  await assert.rejects(new BrowserTtsFallback(()=>null).play(resolveRequest(input),getVoice(),new AbortController().signal,{onStart:()=>{}}),/不支持/);
  const utterance={} as SpeechSynthesisUtterance;
  const adapter=new BrowserTtsFallback(()=>({createUtterance:()=>utterance,synthesis:{getVoices:()=>[],cancel:()=>{},speak:()=>utterance.onerror?.({error:'not-allowed'} as SpeechSynthesisErrorEvent)} as unknown as SpeechSynthesis}));
  await assert.rejects(adapter.play(resolveRequest(input),getVoice(),new AbortController().signal,{onStart:()=>{}}),/再次点击/);
});

import { HtmlAudioPlayer } from '../lib/audio/adapters/media-player';
function mediaFixture(play: (audio:HTMLAudioElement)=>Promise<void>) {
  let paused=0, released=0;
  const audio={pause:()=>{paused++},removeAttribute:()=>{released++},load:()=>{},play:()=>play(audio)} as unknown as HTMLAudioElement;
  return {audio,counts:()=>({paused,released}),player:new HtmlAudioPlayer(()=>({origin:'http://localhost:3000',createAudio:()=>audio}))};
}
test('media adapter distinguishes autoplay denial and releases the element', async () => {
  const {player,counts}=mediaFixture(async()=>{throw {name:'NotAllowedError'}});const request=resolveRequest(input);
  await assert.rejects(player.play(asset(request),request,new AbortController().signal,{onStart:()=>{}}),(error:unknown)=>error instanceof AudioError&&error.code==='autoplay-blocked');
  assert.deepEqual(counts(),{paused:1,released:1});
});
test('media adapter stop cleans event listeners/source; no double speed adjustment', async () => {
  const {player,audio,counts}=mediaFixture(async()=>{});const request=resolveRequest({...input,speed:.75});const controller=new AbortController();
  const pending=player.play(asset(request),request,controller.signal,{onStart:()=>{}});assert.equal(audio.playbackRate,1);controller.abort();await assert.rejects(pending,/停止/);assert.equal(audio.onended,null);assert.deepEqual(counts(),{paused:1,released:1});
});
test('media error rejects and clean completion resolves', async () => {
  const request=resolveRequest(input);
  const bad=mediaFixture(async audio=>{audio.onerror?.({} as Event)});
  await assert.rejects(bad.player.play(asset(request),request,new AbortController().signal,{onStart:()=>{}}),/无法播放/);
  const good=mediaFixture(async audio=>{audio.onplaying?.({} as Event);audio.onended?.({} as Event)});let started=false;
  await good.player.play(asset(request),request,new AbortController().signal,{onStart:()=>{started=true}});assert.ok(started);assert.deepEqual(good.counts(),{paused:1,released:1});
});

test('after async cache autoplay denial, the next tap plays the prepared media synchronously', async () => {
  let lookups=0,plays=0;
  const {service}=setup({repository:{find:async request=>{lookups++;return asset(request)}},player:{play:async()=>{plays++;if(plays===1)throw new AudioError('autoplay-blocked','请再次点击')}}});
  assert.equal((await service.speak(input)).errorCode,'autoplay-blocked');
  const retry=service.speak(input);assert.equal(plays,2);assert.equal(lookups,1);assert.equal((await retry).status,'completed');
});
test('prepared media does not cross requests or source policies', async () => {
  let lookups=0;
  const {service}=setup({repository:{find:async request=>{lookups++;return asset(request)}},player:{play:async()=>{throw new AudioError('autoplay-blocked','请再次点击')}}});
  await service.speak(input);await service.speak({...input,sourcePreference:'verified-only'});await service.speak({...input,text:'water'});assert.equal(lookups,3);
});
