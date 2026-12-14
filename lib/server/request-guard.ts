import { ProviderError } from './provider-error';
export function assertSameOrigin(request:Request){
  const origin=request.headers.get('origin');
  // Next's local request URL can use 0.0.0.0 while the browser uses localhost.
  // Host is the browser-addressed authority; do not trust arbitrary forwarded hosts.
  const host=request.headers.get('host')??new URL(request.url).host;
  let matches=true;
  try{if(origin)matches=new URL(origin).host===host&&['http:','https:'].includes(new URL(origin).protocol);}catch{matches=false;}
  if(!matches||request.headers.get('sec-fetch-site')==='cross-site')throw new ProviderError('origin-rejected','仅允许本站发起试听。',403);
}
