import { edgeSynthesize, edgeErrorResponse } from '@/lib/server/edge';
import { assertSameOrigin } from '@/lib/server/request-guard';
import { ProviderError } from '@/lib/server/provider-error';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(request:Request){
  try{
    assertSameOrigin(request);
    if(!request.headers.get('content-type')?.startsWith('application/json'))throw new ProviderError('invalid-content-type','请求必须使用 JSON。',415);
    const body=await request.text();
    if(body.length>12000)throw new ProviderError('request-too-large','播放请求过长。',413);
    let input:unknown;try{input=JSON.parse(body)}catch{throw new ProviderError('invalid-json','请求内容不是有效 JSON。',400)}
    const {audio,voiceId}=await edgeSynthesize(input,request.signal);
    return new Response(new Uint8Array(audio),{headers:{'Content-Type':'audio/mpeg','Cache-Control':'no-store','X-Audio-Source':'edge-tts','X-Audio-Voice':voiceId,'X-Content-Type-Options':'nosniff'}});
  }catch(error){return edgeErrorResponse(error)}
}
