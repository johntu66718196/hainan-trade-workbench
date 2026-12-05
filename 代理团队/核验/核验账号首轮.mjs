import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { zstdDecompressSync } from 'node:zlib';
import { parseArgs } from 'node:util';
import assert from 'node:assert/strict';

const teamDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const {values: options} = parseArgs({options:{
  team:{type:'string'},status:{type:'string'},profile:{type:'string'},check:{type:'boolean'},write:{type:'boolean'}
}});
assert(!(options.check && options.write),'请选择 --write 或 --check');
const defaultStatus = path.join(teamDir, '运行', 'account','status.json');
const teamFile = path.resolve(options.team || path.join(teamDir,'team.json'));
const statusFile = path.resolve(options.status || defaultStatus);
const evidenceDir = path.dirname(statusFile);
const profile = options.profile || process.env.HAINAN_ACCOUNT_AUDIT_PROFILE ||
  (process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA,'HainanTrade','dsh-workbench-profile') : path.join(os.homedir(),'.dsh'));
const expectedProvider = 'deepseek-account';
const expectedModel = 'deepseek-v4-pro';
const load = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const meta = load(statusFile);
const seal = load(path.join(evidenceDir, 'seal.json'));
const roles = load(teamFile).groups.flatMap(group=>group.roles);
const requests = fs.readFileSync(path.join(evidenceDir, 'model-requests.jsonl'), 'utf8')
  .trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
const base = path.join(profile, 'sessions');
const logs = new Map();
const children = new Map();
for (const entry of fs.readdirSync(base,{recursive:true})) {
  if (path.basename(entry) !== 'session.v4.jsonl.zstd') continue;
  const file = path.join(base,entry);
  // Only inspect the header of unrelated sessions in the same local DSH profile.
  const fd = fs.openSync(file,'r');
  let header;
  try {
    const prefix = Buffer.alloc(65536);
    const n = fs.readSync(fd,prefix,0,prefix.length,0);
    const first = zstdDecompressSync(prefix.subarray(0,n)).toString('utf8').split('\n',1)[0];
    header = JSON.parse(first);
  } finally { fs.closeSync(fd); }
  assert.equal(header.type,'session');
  assert.equal(header.id,path.basename(path.dirname(file)));
  assert(!logs.has(header.id),'同一原生会话ID出现多次：'+header.id);
  logs.set(header.id,file);
  if (header.origin === 'subagent' && header.parentSession) {
    const owned = children.get(header.parentSession) || [];
    owned.push(header.id);
    children.set(header.parentSession,owned);
  }
}
const sha = text => createHash('sha256').update(text).digest('hex');
const beijing = ms => new Date(ms + 8 * 3600_000).toISOString().replace('T',' ').replace('Z','');

// Return at the first turn/end of turn 1. Later bytes can contain new turns, new requests,
// or an in-progress write and must never change the first-turn evidence hash.
function readEvents(file,stopAfterFirstTurn) {
  const bytes = fs.readFileSync(file);
  const rows = [];
  let carry = Buffer.alloc(0);
  let offset = 0;
  while (offset < bytes.length) {
    const frame = zstdDecompressSync(bytes.subarray(offset), { info:true });
    assert(frame.engine.bytesWritten > 0);
    offset += frame.engine.bytesWritten;
    const data = Buffer.concat([carry, frame.buffer]);
    let start = 0;
    for (let stop = data.indexOf(10); stop >= 0; stop = data.indexOf(10, start)) {
      const line = data.toString('utf8', start, stop).trim();
      start = stop + 1;
      if (!line) continue;
      const row = JSON.parse(line);
      rows.push(row);
      if (stopAfterFirstTurn && row.type === 'turn/end' && row.data.turn === 1) return rows;
    }
    carry = data.subarray(start);
  }
  assert(!carry.toString('utf8').trim(),'原生记录含未完行：'+file);
  if (stopAfterFirstTurn) throw Error('找不到首轮结束事件：' + file);
  return rows;
}

function checkRole(role) {
  const agent = meta.agents.find(item=>item.id === role.id);
  assert(agent && agent.state === 'completed', '缺少已结束的首轮岗位 ' + role.id);
  const file = logs.get(agent.sessionId);
  assert(file, '缺少原始文件 ' + role.id);
  const rows = readEvents(file,true);
  const head = rows[0];
  assert(head.id === agent.sessionId && head.origin === 'subagent' && head.parentSession === meta.rootSessionId);
  const entered = rows.filter(r=>r.type === 'user/message').map(r=>JSON.stringify(r.data)).join('\n');
  assert(entered.includes('[HT-ROLE:' + role.id + ']') && entered.includes('[HT-RUN:' + meta.runId + ']'));
  const start = rows.find(r=>r.type === 'turn/start' && r.data.turn === 1).time;
  const end = rows.at(-1);
  assert.equal(end.data.reason?.kind, 'completed');
  const config = rows.find(r=>r.type === 'request/header')?.data.header.config;
  assert(config?.provider === expectedProvider && config.model === expectedModel);
  const context = rows.filter(r=>r.type === 'request/context').at(-1)?.data;
  assert(context?.provider === expectedProvider && context.model === expectedModel);
  const replies = rows.filter(r=>r.type === 'assistant/message' && r.data.turn === 1 && r.data.usage?.outputTokens > 0);
  assert.equal(replies.length, 1, '本核验定义要求每岗首轮一份最终有用量的回件');
  const reply = replies[0];
  const source = reply.data.message.source;
  assert(source?.kind === 'model' && source.provider === expectedProvider && source.model === expectedModel);
  const body = reply.data.message.content.filter(b=>b.type==='text').map(b=>b.text).join('\n').trim();
  assert(body && body === agent.output?.trim(), '回件与适配器首轮不匹配 ' + role.id);
  const prepared = requests.filter(r=>r.session === agent.sessionId).map(r=>({...r, ts:Date.parse(r.at)}))
    .filter(r=>start <= r.ts && r.ts <= reply.time).sort((a,b)=>a.ts-b.ts);
  assert(prepared.length > 0 && prepared.every(r=>r.provider === expectedProvider && r.model === expectedModel));
  const retry = rows.filter(r=>r.type === 'llm/retry' && r.data.turn === 1);
  assert.equal(prepared.length, retry.length + 1);
  return { role, file, id:agent.sessionId, start, end:end.time, response:reply.time, model:source.model,
    provider:source.provider, firstRequest:prepared[0].ts, lastRequest:prepared.at(-1).ts, requests:prepared.length,
    retries:retry.map(r=>r.data.failure?.code || 'UNKNOWN'), endSeq:end.seq, inTokens:reply.data.usage.inputTokens,
    outTokens:reply.data.usage.outputTokens, hash:sha(rows.map(r=>JSON.stringify(r)).join('\n')+'\n') };
}

function overlap(data, from, to) {
  const changes = data.flatMap(r=>[[r[from], 1], [r[to], -1]])
    .sort((a,b)=>a[0]-b[0] || a[1]-b[1]);
  let active = 0, peak = 0, at;
  for (const [time, change] of changes) {
    active += change;
    if (active > peak) { peak = active; at = time; }
  }
  return { peak, at };
}

assert.equal(meta.port, 19471);
assert.equal(meta.state, 'completed');
assert.equal(meta.runId, seal.runId);
assert.equal(meta.rootSessionId, seal.rootSessionId);
assert.equal(meta.provider, expectedProvider);
assert(roles.length > 0);
assert.equal(meta.agents.length,roles.length,'回执岗位数与所选名单不符');
assert.equal(seal.completed,roles.length,'封存完成数与所选名单不符');
const declared = new Set(meta.agents.map(a=>a.sessionId));
assert.equal(declared.size,roles.length,'调度回执重用了原生会话');
const rootFile = logs.get(meta.rootSessionId);
assert(rootFile,'未找到所选批次的原生根会话');
const rootEvents = readEvents(rootFile,false);
const catalog = new Set(rootEvents.filter(e=>e.type==='subagent/catalog').map(e=>e.data.childId));
assert.deepEqual(catalog,declared,'原生根目录与调度回执的成员不同，不能选择性核验');
const descendants = new Set();
let remaining = [meta.rootSessionId];
while (remaining.length) {
  const parent = remaining.pop();
  for (const child of children.get(parent) || []) {
    assert(!descendants.has(child) && child!==meta.rootSessionId,'原生子树存在循环');
    descendants.add(child);
    remaining.push(child);
  }
}
assert.deepEqual(descendants,declared,'原生会话子树与回执范围不同');
const data = roles.map(checkRole);
assert.equal(new Set(data.map(r=>r.id)).size,roles.length);
assert.equal(new Set(data.map(r=>r.role.id)).size,roles.length);
const turns = overlap(data,'start','end');
const first = overlap(data,'firstRequest','response');
const last = overlap(data,'lastRequest','response');
const retried = data.filter(r=>r.retries.length);
const reasons = {};
for (const cause of retried.flatMap(r=>r.retries)) reasons[cause] = (reasons[cause] || 0) + 1;
const lotHash = sha(data.map(r=>r.role.id + ' ' + r.hash).join('\n')+'\n');
const historicalLayout = path.resolve(defaultStatus) === statusFile && roles.length === 50;
const cliPath = file => JSON.stringify(path.relative(teamDir,file).split(path.sep).join('/'));
const inputSwitches = historicalLayout ? '' : ' --team '+cliPath(teamFile)+' --status '+cliPath(statusFile);
const report = ['# 登录账户工作台 · 首轮核验', '',
  '工作台端口 **19471**。批次 `'+meta.runId+'`，根会话 `'+meta.rootSessionId+'`。首轮执行所用 GitHub 提交为 `'+meta.githubSha+'`。',
  '', '**'+data.length+' 个独立岗位全部完成。** 已逐一核实父会话、岗位与批次标记，以及请求头、请求上下文和模型实际回件中的来源。每份原生回件均有用量、可读正文和正常结束记录，正文与该岗位的首轮调度回执相同。',
  ...(!historicalLayout ? ['', 'DSH 标题栏使用的原生根目录有 '+catalog.size+' 个不同子会话。独立枚举同一配置目录的全部会话父子关系，此根下共有 '+descendants.size+' 个后代，编号与回执逐一相符。'] : []),
  '', '真实来源为 `'+expectedProvider+'`，模型为 `'+expectedModel+'`。输入 '+data.reduce((a,r)=>a+r.inTokens,0)+
    ' tokens，输出 '+data.reduce((a,r)=>a+r.outTokens,0)+' tokens，均取自 '+data.length+' 份首轮回件。首轮岗位最终失败 0 个。',
  '', '## 并发与重试', '', '| 按岗位统计的时间段 | 同时重叠的岗位峰值 | 首次达到峰值（北京时间） |',
  '|---|---:|---|', '| 原生 turn/start 到 turn/end | '+turns.peak+' | '+beijing(turns.at)+' |',
  '| 第一次模型请求准备到最终原生回件，含重试等待 | '+first.peak+' | '+beijing(first.at)+' |',
  '| 最后一次模型请求准备到最终原生回件 | '+last.peak+' | '+beijing(last.at)+' |',
  '', '模型请求准备事件来自本机 DSH 的 agent/request。共 '+data.reduce((a,r)=>a+r.requests,0)+' 条；'+retried.length+
  ' 个岗位触发过原生 llm/retry，按失败原因计为 '+Object.entries(reasons).map(([k,n])=>k+' '+n+' 次').join('、')+
  '。这些时间反映本机可观测的等待和收件，服务商内部计算并发度没有记录。',
  '', '## 逐岗原始记录', '', '每行的会话编号可打开本机原始压缩文件。首轮摘要覆盖原生会话头至第一个 turn=1 的 turn/end。按事件顺序对紧凑 JSON 行计算 SHA-256。后续追加的返工或经理留言不会进入计算。',
  '', '| 岗位 | 子会话 | 实际模型来源 | 首轮结束序号 | 传输重试次数 | 首轮 SHA-256 |',
  '|---|---|---|---:|---:|---|',
  ...data.map(r=>'| '+r.role.id+' '+r.role.name+' | ['+r.id+'](<'+pathToFileURL(r.file).href+'>) | '+r.provider+' / '+r.model+
    ' | '+r.endSeq+' | '+r.retries.length+' | `'+r.hash+'` |'),
  '', '## 重做核验', '', '岗位编号和首轮摘要组成的批次 SHA-256 为 `'+lotHash+'`。从团队目录执行以下命令只读核对所有原生记录，并比较本文件。',
  '', '```powershell', 'node .\\核验\\核验账号首轮.mjs'+inputSwitches+' --check', '```', ''].join('\n');
const output = path.join(evidenceDir, '账号首轮核验.md');
if (options.write) {
  if (fs.existsSync(output)) assert.equal(fs.readFileSync(output,'utf8'), report, '已有核验内容不同，已保留原件');
  else fs.writeFileSync(output, report, {encoding:'utf8', flag:'wx'});
} else if (options.check) {
  assert.equal(fs.readFileSync(output,'utf8'), report, '现有记录与冻结首轮不一致');
} else {
  process.stdout.write(report);
}
if (options.check || options.write) console.log(JSON.stringify({roles:data.length,catalog:catalog.size,descendants:descendants.size,
  run:meta.runId, turns:turns.peak, first:first.peak, last:last.peak, retried:retried.length, lotHash}));
