// Capture the installed provider adapter's outbound JSON without making an HTTP request.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
process.env.HAINAN_HARNESS_HOME ||= execFileSync('python', ['-c',
  'from harness_runtime import _runtime; print(_runtime()[0])'], {cwd:root, encoding:'utf8'}).trim();
process.env.DEEPSEEK_API_KEY = 'offline-adapter-test';
delete process.env.HAINAN_REQUEST_METER;
const requests = [];
globalThis.fetch = async (target, options) => {
  const body = options?.body ? JSON.parse(options.body) : await target.clone().json();
  requests.push(body);
  return Response.json({type:'error', error:{type:'invalid_request_error', message:'offline test'}}, {status:400});
};
const {readWithAgent} = await import('../harness/agent.mjs');
await assert.rejects(readWithAgent({
  toolName:'resolve_tariff_subject', description:'读取问题', bindEvidence:true,
  message:'解释来料。', instructions:'解释问题。', evidence:()=>'{}',
}));
assert.ok(requests.length, 'the official adapter must construct a provider request');
for (const request of requests) {
  assert.equal(request.thinking?.type, 'enabled');
  assert.equal(request.output_config?.effort, 'max');
  assert.ok(request.max_tokens >= 6144);
}
console.log('PASS native DSH adapter sent enabled thinking and max effort');
