import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const folder = fs.mkdtempSync(path.join(os.tmpdir(),'hainan-demo-meter-'));
process.env.HAINAN_TEAM_RUN = folder;
const url = 'https://api.deepseek.com/anthropic/v1/messages';
const original = globalThis.fetch;
let mode = 'stream';
const seen = [];
globalThis.fetch = async (target, config={}) => {
  if (String(target).includes('127.0.0.1')) return new Response('local');
  seen.push(JSON.parse(config.body));
  if (mode === 'error') return new Response('', {status:502});
  if (mode === 'json') return Response.json({usage:{output_tokens:32}});
  return new Response('event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":17}}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n', {headers:{'Content-Type':'text/event-stream'}});
};
const request = (sid, body={}) => fetch(url, {
  method:'POST', headers: {'x-deepseek-harness-session-id':sid},
  body: JSON.stringify({model:'deepseek-v4-pro', thinking:{type:'disabled'}, tools:['test'], ...body})
});
try {
  await import('../代理团队/运行/model-guard.mjs');
  assert.equal(await (await fetch('http://127.0.0.1:19478')).text(),'local');
  await assert.rejects(fetch('https://example.org/data'),/EXTERNAL_TOOL_DISABLED/);
  await assert.rejects(request('bad',{model:'deepseek-flash'}),/REQUIRES_PRO/);
  await assert.rejects(request('bad',{max_tokens:0}),/INVALID_OUTPUT_LIMIT/);
  await assert.rejects(request('bad',{messages:['x'.repeat(120000)]}),/CONTEXT_TOO_LARGE/);
  for(let i=0;i<4;i++) await (await request('same')).text();
  await assert.rejects(request('same'),/REQUEST_BUDGET/);
  assert.equal(seen[0].thinking.type,'enabled');
  assert.equal(seen[0].output_config.effort,'max');
  assert.equal(seen[0].max_tokens,8192);
  assert.equal(seen[0].tools,undefined);
  mode='json';
  await (await request('json',{max_tokens:128})).text();
  assert.equal(seen.at(-1).max_tokens,128);
  await new Promise(setImmediate);
  mode='error';
  for (let i=0;i<10;i++) await request('offline-'+i);
  await assert.rejects(request('overflow'),/REQUEST_BUDGET/);
  assert.ok(seen.slice(5).reduce((sum,q)=>sum+q.max_tokens,0)<=115*650-4*17);
  console.log('Pro/max wire body, tools, host, size, request quotas and shared output allowance verified offline.');
} finally {
  globalThis.fetch=original;
  fs.rmSync(folder,{recursive:true,force:true});
}
