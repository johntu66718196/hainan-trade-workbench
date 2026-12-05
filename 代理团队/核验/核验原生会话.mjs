import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { zstdDecompressSync } from 'node:zlib';

const teamDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const options = Object.fromEntries(process.argv.slice(2).map(arg => {
  const equals = arg.indexOf('=');
  if (equals < 0 || !arg.startsWith('--')) throw new Error('用法：node 核验原生会话.mjs [--status=路径] [--profile=路径] [--out=路径]');
  return [arg.slice(2, equals), arg.slice(equals + 1)];
}));
const receipt = path.resolve(options.status || path.join(teamDir, '运行', 'status.json'));
const profile = path.resolve(options.profile || path.join(process.env.LOCALAPPDATA, 'HainanTrade', 'dsh-team50-profile'));
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const team = readJson(path.join(teamDir, 'team.json')).groups.flatMap(g => g.roles);
const status = readJson(receipt);
const records = new Map();
for (const subpath of fs.readdirSync(path.join(profile, 'sessions'), { recursive: true })) {
  if (path.basename(subpath) !== 'session.v4.jsonl.zstd') continue;
  const id = path.basename(path.dirname(subpath));
  if (records.has(id)) throw new Error('原始记录出现重复会话标识：' + id);
  records.set(id, path.join(profile, 'sessions', subpath));
}

function journal(id) {
  const filename = records.get(id);
  if (!filename) throw new Error('原生会话文件尚未落盘');
  const raw = fs.readFileSync(filename);
  const frames = [];
  for (let offset = 0; offset < raw.length;) {
    const { buffer, engine } = zstdDecompressSync(raw.subarray(offset), { info: true });
    if (engine.bytesWritten <= 0) throw new Error('原生会话帧损坏');
    frames.push(buffer);
    offset += engine.bytesWritten;
  }
  const rows = Buffer.concat(frames).toString('utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  if (rows[0]?.type !== 'session' || rows[0].id !== id) throw new Error('原生会话头与路径不符');
  return { raw, rows, filename };
}

const root = journal(status.rootSessionId);
const seen = new Set();
const intervals = [];
const warnings = [];
const agentMap = new Map();
for (const agent of status.agents) {
  const id = String(agent.id).padStart(2, '0');
  if (agentMap.has(id)) throw new Error('回执中岗位重复：' + id);
  agentMap.set(id, agent);
}
if (new Set(team.map(role => role.id)).size !== team.length) throw new Error('岗位定义重复');
const unknown = [...agentMap.keys()].filter(id => !team.some(role => role.id === id));
if (unknown.length) warnings.push('包含未定义岗位：' + unknown.join(', '));

function checkAttempt(id, role, childId) {
  const base = { sessionId: childId };
  if (seen.has(childId)) return { ...base, state: 'unverified', issue: '多个回执重用子会话' };
  seen.add(childId);
  try {
    const { raw, rows, filename } = journal(childId);
    if (rows[0].parentSession !== status.rootSessionId || rows[0].origin !== 'subagent')
      throw new Error('原生子会话类型或父会话不匹配');
    const inputs = rows.filter(r => r.type === 'user/message' || r.type === 'agent/inbox/spliced')
      .map(r => JSON.stringify(r.data)).join('\n');
    if (!inputs.includes('[HT-ROLE:' + id + ']') || !inputs.includes('[HT-RUN:' + status.runId + ']'))
      throw new Error('原生任务委托缺少本批次与岗位标记');
    const turns = new Map();
    let tokens = 0;
    let textCount = 0;
    let textDigest;
    const responseTimes = [];
    for (const row of rows.slice(1)) {
      const data = row.data || {};
      if (row.type === 'turn/start') {
        if (!Number.isFinite(row.time) || turns.has(data.turn)) throw new Error('原生日志中的轮次起点无效');
        turns.set(data.turn, { start: row.time, calls: 0, text: false });
      }
      const turn = turns.get(data.turn);
      if (!turn) continue;
      if (row.type === 'assistant/message') {
        const usage = data.usage || {};
        if (Number(usage.outputTokens) > 0) {
          turn.calls++;
          tokens += Number(usage.totalTokens || usage.outputTokens);
          responseTimes.push(row.time);
        }
        const content = data.message?.content;
        const body = (Array.isArray(content) ? content.filter(p => p.type === 'text').map(p => p.text).join('\n') : typeof content === 'string' ? content : '').trim();
        if (body) { turn.text = true; textCount++; textDigest = sha(body); }
      }
      if (row.type === 'turn/end') {
        if (!Number.isFinite(row.time) || row.time < turn.start) throw new Error('原生日志中的轮次终点无效');
        turn.end = row.time;
        turn.reason = data.reason?.kind;
      }
    }
    for (const turn of turns.values()) intervals.push({ role: role.id, sessionId: childId, start: turn.start, end: turn.end });
    const lastTurn = [...turns.values()].at(-1);
    let state = 'created';
    if (lastTurn) {
      if (lastTurn.end == null) state = 'running';
      else if (lastTurn.reason !== 'completed') state = 'failed';
      else if (lastTurn.calls && lastTurn.text) state = 'completed';
      else state = 'unverified';
    }
    return { ...base, state, source: pathToFileURL(filename).href, sha256: sha(raw),
      turns: turns.size, providerResponsesWithUsage: [...turns.values()].reduce((n,t) => n+t.calls, 0),
      recordedTokens: tokens, responseTimes, textMessages: textCount, deliveredTextSha256: textDigest,
      nativeEndReason: lastTurn?.reason };
  } catch (error) { return { ...base, state: 'unverified', issue: error.message }; }
}

const roles = team.map(role => {
  const agent = agentMap.get(role.id);
  const ids = [...new Set([...(agent?.attempts || []).map(a => a.sessionId), agent?.sessionId].filter(Boolean))];
  const attempts = ids.map(child => checkAttempt(role.id, role, child));
  const last = attempts.at(-1);
  if (last?.state === 'completed' && agent?.state === 'completed' && sha(String(agent.output || '').trim()) !== last.deliveredTextSha256)
    warnings.push('岗位 ' + role.id + ' 的适配器交付文本与原生模型回件摘要不同');
  return { id: role.id, name: role.name, adapterState: agent?.state, state: last?.state || 'pending', attempts };
});

// Half-open time intervals. Ends sort first on ties. Count distinct roles even on overlapping retries.
const points = intervals.filter(t => t.end == null || t.end > t.start).flatMap(t => [
  { ms: t.start, delta: 1, role: t.role },
  ...(t.end == null ? [] : [{ ms: t.end, delta: -1, role: t.role }]),
]).sort((a,b) => a.ms - b.ms || a.delta - b.delta);
const active = new Map();
const timeline = [];
let peak = 0;
let peakAt;
let peakRoles;
for (let k = 0; k < points.length;) {
  const ms = points[k].ms;
  while (k < points.length && points[k].ms === ms) {
    const { role, delta } = points[k++];
    const n = (active.get(role) || 0) + delta;
    if (n) active.set(role, n); else active.delete(role);
  }
  timeline.push({ time: new Date(ms).toISOString(), roles: active.size });
  if (active.size > peak) { peak = active.size; peakAt = new Date(ms).toISOString(); peakRoles = [...active.keys()].sort(); }
}
const counts = Object.fromEntries(['completed','failed','running','created','unverified','pending'].map(
  state => [state, roles.filter(role => role.state === state).length]));
const attempts = roles.flatMap(role => role.attempts);
const outboundFile = path.join(path.dirname(receipt), 'model-requests.jsonl');
let providerRequests;
if (fs.existsSync(outboundFile)) {
  const outbound = fs.readFileSync(outboundFile, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
  const spans = [];
  for (const r of roles) for (const a of r.attempts.filter(a=>a.source)) {
    const sends = outbound.filter(event=>event.session === a.sessionId).map(event=>Date.parse(event.at));
    if (sends.length !== a.responseTimes.length) {
      warnings.push('岗位 ' + r.id + ' 的请求和模型响应数不一，跳过请求时段配对');
      continue;
    }
    sends.forEach((ms,i) => {
      const end = a.responseTimes[i];
      if (Number.isFinite(ms) && Number.isFinite(end) && ms < end) spans.push({ role:r.id, session:a.sessionId, start:ms, end });
    });
  }
  const ticks = [...new Set(spans.flatMap(s=>[s.start,s.end]))].sort((a,b)=>a-b);
  let openPeak = 0;
  let when;
  for (const ms of ticks) {
    const count = new Set(spans.filter(s=>s.start<=ms && ms<s.end).map(s=>s.role)).size;
    if (count > openPeak) { openPeak = count; when = new Date(ms).toISOString(); }
  }
  providerRequests = { scope:'本机请求发起至原生模型回件落盘', matchedRequests:spans.length,
    matchedSessions:new Set(spans.map(s=>s.session)).size, peakOpenRoles:openPeak, peakAt:when,
    source:pathToFileURL(outboundFile).href, sha256:sha(fs.readFileSync(outboundFile)) };
}
const results = { verifiedAt: new Date().toISOString(), runId: status.runId, rootSessionId: status.rootSessionId,
  profile, receipt, rootSource: pathToFileURL(root.filename).href, rootSha256: sha(root.raw),
  expectedRoles: team.length, counts, receiptRoles: agentMap.size,
  verifiedNativeSessions: attempts.filter(a => a.source).length,
  verifiedRoles: roles.filter(r => r.attempts.some(a => a.source)).length,
  retrySessions: roles.reduce((n,r) => n + Math.max(0,r.attempts.filter(a => a.source).length - 1), 0),
  activeTurnPeak: peak, peakAt, peakRoles, timeline, providerRequests, warnings, roles };
const json = JSON.stringify(results, null, 2) + '\n';
if (options.out) fs.writeFileSync(options.out, json, { encoding: 'utf8' }); else process.stdout.write(json);
if (options.markdown) {
  const lines = ['# DSH 原生子会话核验', '', '核验时间 ' + results.verifiedAt, '',
    '根会话 `' + results.rootSessionId + '`。在 DSH 打开「海南工贸 · 50 人评审现场」，点对话标题栏的子智能体图标，可打开各岗位的原生对话。', '',
    '已核验岗位 ' + results.verifiedRoles + ' 个，已交付 ' + counts.completed + ' 个，失败 ' + counts.failed +
    ' 个，进行中 ' + counts.running + ' 个。原生子会话 ' + results.verifiedNativeSessions + ' 个，核实重试 ' + results.retrySessions +
    ' 个。以原生 turn/start 至 turn/end 的时间段计，重叠岗位峰值为 ' + peak + '。', '',
    ...(providerRequests ? ['已配对 ' + providerRequests.matchedRequests + ' 次本机模型请求与原生回件，从发起到回件的同时在途岗位峰值为 ' +
      providerRequests.peakOpenRoles + '。[查看本机请求回执](<' + providerRequests.source + '>)。', ''] : []),
    '| 岗位 | 核验结果 | 原生日志 |', '|---|---|---|'];
  const labels = {pending:'待派发',created:'已创建',running:'进行中',completed:'有模型用量和回件',failed:'失败',unverified:'证据不足'};
  for (const r of roles) {
    const links = r.attempts.map((a,i) => a.source ? '[' + (i + 1) + ' · ' + a.sessionId + '](<' + a.source +
      '>)' : '待核对').join(' / ');
    lines.push('| ' + r.id + ' ' + r.name + ' | ' + labels[r.state] + ' | ' + (links || '—') + ' |');
  }
  if (warnings.length) lines.push('', ...warnings.map(w => '- ' + w));
  fs.writeFileSync(options.markdown, lines.join('\n') + '\n', 'utf8');
}
if (counts.completed !== team.length || warnings.length) process.exitCode = 2;
