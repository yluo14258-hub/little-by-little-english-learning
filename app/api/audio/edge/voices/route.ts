import { edgeVoices, edgeErrorResponse } from '@/lib/server/edge';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:Request){
  try{return Response.json({source:'edge-tts',voices:await edgeVoices(request.signal)},{headers:{'Cache-Control':'no-store'}})}
  catch(error){return edgeErrorResponse(error)}
}
