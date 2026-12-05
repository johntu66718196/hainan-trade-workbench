import fs from 'node:fs';
import path from 'node:path';

const nativeFetch = globalThis.fetch;
const calls = new Map();
const folder = process.env.HAINAN_TEAM_RUN;
const requestLimit = 115;
const outputLimit = 8192;
let remainingOutput = requestLimit * 650;
let totalCalls = 0;

// The isolated demo has a shared output allowance. Reserve before sending so
// parallel requests cannot overspend. Missing usage keeps the full reservation.
function reconcileUsage(response, reserved) {
  let output = null;
  let completed = false;
  const reconcile = () => {
    if (completed && Number.isSafeInteger(output) && output >= 0 && output <= reserved) {
      remainingOutput += reserved - output;
    }
  };
  if (!response.body || !response.ok) return response;
  const stream = response.headers.get('content-type')?.includes('text/event-stream');
  if (!stream) {
    void response.clone().json().then(data => {
      output = data.usage?.output_tokens;
      completed = true;
      reconcile();
    }).catch(() => {});
    return response;
  }
  const decoder = new TextDecoder();
  let pending = '';
  function line(value) {
    if (!value.startsWith('data:')) return;
    try {
      const data = JSON.parse(value.slice(5));
      if (data.type === 'message_delta' && Number.isSafeInteger(data.usage?.output_tokens)) {
        output = data.usage.output_tokens;
      }
      if (data.type === 'message_stop') completed = true;
    } catch {}
  }
  const received = new TransformStream({
    transform(chunk, controller) {
      const lines = (pending + decoder.decode(chunk, {stream:true})).split('\n');
      pending = lines.pop();
      for (const value of lines) line(value);
      controller.enqueue(chunk);
    },
    flush() {
      line(pending + decoder.decode());
      reconcile();
    }
  });
  return new Response(response.body.pipeThrough(received), {
    status:response.status, statusText:response.statusText, headers:response.headers
  });
}

globalThis.fetch = async (target, opts = {}) => {
  const url = new URL(typeof target === 'string' ? target : target?.url ?? target?.href);
  if (['localhost','127.0.0.1','[::1]'].includes(url.hostname)) return nativeFetch(target, opts);
  if (url.protocol !== 'https:' || url.hostname !== 'api.deepseek.com' ||
      !url.pathname.endsWith('/messages') || opts.method !== 'POST') {
    throw Error('DEMO_EXTERNAL_TOOL_DISABLED');
  }
  const body = JSON.parse(opts.body);
  if (body.model !== 'deepseek-v4-pro') throw Error('DEMO_REQUIRES_PRO');
  const session = new Headers(opts.headers).get('x-deepseek-harness-session-id') || 'auxiliary';
  const used = calls.get(session) ?? 0;
  if (totalCalls >= requestLimit || used >= (session === 'auxiliary' ? 3 : 4) || remainingOutput < 1) {
    throw Error('DEMO_REQUEST_BUDGET');
  }
  delete body.tools;
  delete body.tool_choice;
  body.thinking = {type:'enabled'};
  body.output_config = {effort:'max'};
  const requested = body.max_tokens ?? outputLimit;
  if (!Number.isSafeInteger(requested) || requested < 1) throw Error('DEMO_INVALID_OUTPUT_LIMIT');
  const reserved = Math.min(requested, outputLimit, remainingOutput);
  body.max_tokens = reserved;
  const serialized = JSON.stringify(body);
  const bytes = Buffer.byteLength(serialized);
  if (bytes > 110000) throw Error('DEMO_CONTEXT_TOO_LARGE');
  totalCalls++;
  calls.set(session, used + 1);
  remainingOutput -= reserved;
  fs.appendFileSync(path.join(folder, 'model-requests.jsonl'), JSON.stringify({
    at:new Date().toISOString(), session, bytes, model:body.model, reasoningEffort:'max', outputLimit:reserved
  }) + '\n');
  const response = await nativeFetch(target, {...opts, redirect:'error', body:serialized});
  return reconcileUsage(response, reserved);
};
