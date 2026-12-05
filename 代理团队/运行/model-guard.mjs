import fs from 'node:fs';
import path from 'node:path';
const fetchNative=globalThis.fetch;
const counts=new Map();
let total=0;
const folder=process.env.HAINAN_TEAM_RUN;
// Only this isolated demo host is metered. Browser assets and local plugin RPCs use the native path.
globalThis.fetch=async (target,opts={})=>{
  const raw=typeof target==='string'?target:target?.url??target?.href;
  const url=new URL(raw);
  if(url.hostname==='localhost'||url.hostname==='127.0.0.1'||url.hostname==='[::1]')return fetchNative(target,opts);
  if(url.protocol!=='https:'||url.hostname!=='api.deepseek.com'||!url.pathname.endsWith('/messages')||opts.method!=='POST')throw Error('DEMO_EXTERNAL_TOOL_DISABLED');
  const body=JSON.parse(opts.body);
  if(body.model!=='deepseek-flash'&&!String(body.model).includes('flash'))throw Error('DEMO_REQUIRES_FLASH');
  const session=String(opts.headers?.['x-deepseek-harness-session-id']??'auxiliary');
  const used=counts.get(session)??0;
  if(total>=115||used>=(session==='auxiliary'?3:4))throw Error('DEMO_REQUEST_BUDGET');
  delete body.tools;delete body.tool_choice;delete body.output_config;
  body.thinking={type:'disabled'};body.max_tokens=Math.min(650,body.max_tokens??650);
  const serialized=JSON.stringify(body);
  if(Buffer.byteLength(serialized)>110000)throw Error('DEMO_CONTEXT_TOO_LARGE');
  total++;counts.set(session,used+1);
  fs.appendFileSync(path.join(folder,'model-requests.jsonl'),JSON.stringify({at:new Date().toISOString(),session,bytes:Buffer.byteLength(serialized),outputLimit:body.max_tokens})+'\n');
  return fetchNative(target,{...opts,body:serialized});
};
