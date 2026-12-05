import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { watchRework, watchManagerNote } from './rework.mjs';

export const name = 'hainan-dsh-team-run';
export const inject = ['agents', 'subagents', 'sessionTitle', 'agentDefaultModel','workspaceRegistry','sessionQuery','tools'];
let out, workspace, stateFile, sealFile, llmScope, provider, model, evidencePath, releaseSha, requireAccount;
const assigned = new Set();
const now = () => new Date().toISOString();
const json = p => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const write = (p, value) => {
  const temp = p + '.tmp-' + process.pid;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(temp, p);
};
function event(state, type, fields = {}) {
  state.updatedAt = now();
  fs.appendFileSync(path.join(out, 'events.jsonl'), JSON.stringify({runId:state.runId, time:state.updatedAt, type, ...fields}) + '\n');
  write(stateFile, state);
}
function message(error) { return String(error?.message ?? error).replace(/(?:sk-[A-Za-z0-9_-]+|Bearer\s+\S+)/gi, '[redacted]').slice(0,420); }
async function run(ctx) {
  if (fs.existsSync(sealFile)) {
    const sealed=json(sealFile);
    assigned.add(sealed.rootSessionId);
    for(const row of json(stateFile).agents)assigned.add(row.sessionId);
    const registry=await ctx.workspaceRegistry.create(workspace,'海南工贸 · AI 团队');
    await registry.attachSession(sealed.rootSessionId);
    await ctx.workspaceRegistry.pinSession(sealed.rootSessionId);
    return;
  }
  if(requireAccount&&!/^[a-f0-9]{40}$/i.test(releaseSha??'')) throw Error('尚无本次 GitHub 发布回执');
  const packet = json(path.join(workspace,'任务包.json'));
  if (packet.jobs.length !== 50 || new Set(packet.jobs.map(j=>j.id)).size !== 50) throw Error('任务包不含 50 个独立岗位');
  const prev = fs.existsSync(stateFile) ? json(stateFile) : null;
  if (prev && prev.state === 'completed') return;
  const id = prev?.rootSessionId ?? 'session-' + crypto.randomUUID();
  assigned.add(id);
  const state = prev ?? {runId:'team50-' + crypto.randomUUID(), rootSessionId:id, workspace,port:requireAccount?19471:19478,provider,model,githubSha:releaseSha,state:'booting',agents:packet.jobs.map(j=>({id:j.id,name:j.name,manager:j.manager,depends_on:j.depends_on,state:'queued',sessionId:null,startedAt:null,endedAt:null,output:'',error:null,attempts:[]}))};
  const byId = new Map(packet.jobs.map(j=>[j.id,j]));
  const llm = await import(pathToFileURL(path.join(llmScope,'dsh-llm/lib/index.js')));
  const options={provider,model,maxTokens:650,reasoningEffort:'off'};
  const {agent:lead} = prev ? await ctx.agents.resume({resumeSessionId:id,agentOptions:options}) : await ctx.agents.create({sessionId:id,meta:{cwd:workspace},agentOptions:options});
  ctx.sessionTitle.rename(lead.session,requireAccount?'海南工贸 · 我的账号 · 50 岗评审':'海南工贸 · 50 人评审现场');
  const project=await ctx.workspaceRegistry.create(workspace,'海南工贸 · AI 团队');
  await project.attachSession(id);
  await ctx.workspaceRegistry.pinSession(id);
  const say = async (text) => {lead.followup(llm.createUserMessage({content:[{type:'text',text}],source:{kind:'user'}})); await lead.whenIdle();};
  if (!prev) await say('这是海南工贸五十岗位独立评审演示，使用模拟阀门订单。Codex 总负责人统筹，商业管理代理负责01–28，交付管理代理负责29–43，独立核验管理代理负责44–50。系统将由 DSH 原生子代理分别执行五十项工作。请简短宣布开场并提醒看标题处的子代理树，不要调用工具或代答。');
  state.state='running';
  event(state,'run_started',{rootSessionId:id});
  const sourceInputs = evidencePath ? json(evidencePath) : {};
  const sources = Object.entries(sourceInputs).map(([key,value])=>key+'\n'+value).join('\n').slice(0,6000);
  const pending=state.agents.filter(row=>row.state!=='completed');
  async function execute(row) {
    const job=byId.get(row.id);
    const current=row.attempts.at(-1);
    if(current&&!current.endedAt) { current.endedAt=now(); current.error='上一进程意外结束，本轮复查'; }
    for (let retry=0;retry<2;retry++) {
      const ctrl=new AbortController();
      const attempt={number:row.attempts.length+1,startedAt:now(),endedAt:null,sessionId:crypto.randomUUID()};
      assigned.add(attempt.sessionId);
      const agentName='r'+row.id+(attempt.number>1?'-a'+attempt.number:'');
      row.attempts.push(attempt);row.state='starting';row.startedAt??=attempt.startedAt;row.sessionId=attempt.sessionId;row.error=null;
      event(state,'dispatch',{id:row.id,name:agentName,sessionId:attempt.sessionId});
      let activation;
      const timer=setTimeout(()=>{ctrl.abort();if(activation)void activation.dispose().catch(()=>{});},100000);
      try {
        const prompt='[HT-RUN:'+state.runId+'] [HT-ROLE:'+row.id+']\n'+job.prompt+'\n\n随单提供的摘录（模拟与官方文本分别标示）\n'+sources+'\n本轮用中文仅提交约120至200字回件，禁止调用工具。未亲自核验的数据标明。';
        activation=await ctx.subagents.startActivation({provider:'spawn',parent:lead,childId:attempt.sessionId,name:agentName,label:row.id+' '+row.name,cwd:workspace,prompt:[{type:'text',text:prompt}],agentOptions:{provider,model,reasoningEffort:'off',maxTokens:650},maxDepth:1,signal:ctrl.signal,delivery:'caller'});
        row.sessionId=attempt.sessionId=activation.childId;row.state='running';event(state,'started',{id:row.id,sessionId:row.sessionId});
        const result=await activation.result;
        const body=result.output.filter(b=>b.type==='text').map(b=>b.text).join('\n').trim();
        if(result.stopReason!=='completed'||!body)throw Error(result.diagnostic??'native stop '+result.stopReason);
        attempt.endedAt=row.endedAt=now();row.state='completed';row.output=body;row.error=null;event(state,'completed',{id:row.id,sessionId:row.sessionId});return;
      }catch(err){attempt.error=row.error=message(err);attempt.endedAt=row.endedAt=now();row.state='failed';event(state,'failed',{id:row.id,error:row.error});}
      finally {clearTimeout(timer);if(activation)await activation.dispose().catch(()=>{});}
    }
  }
  await Promise.all(pending.map(execute));
  const done=state.agents.filter(j=>j.state==='completed').length;
  state.state=done===50?'completed':'partial';state.endedAt=now();
  if(done>0)await say('五十岗位评审已收件 '+done+' 份。样例回件：'+state.agents.filter(x=>x.output).filter(x=>['01','24','35','44','49'].includes(x.id)).map(x=>x.name+' '+x.output).join('\n').slice(0,3400)+'。请基于实际回件写四句话，分清模拟收益、证据缺口和下一步。');
  event(state,'run_finished',{completed:done,total:50});
  if(done===50)write(sealFile,{runId:state.runId,rootSessionId:id,completed:done,jobsHash:crypto.createHash('sha256').update(JSON.stringify(packet.jobs)).digest('hex'),closedAt:state.endedAt});
}
export function apply(ctx,config={}) {
  requireAccount=config.mode==='signed-in';
  out=requireAccount?config.output:process.env.HAINAN_TEAM_RUN;
  workspace=requireAccount?config.workspace:process.env.HAINAN_TEAM_WORKSPACE;
  llmScope=requireAccount?config.scope:process.env.HAINAN_DSH_SCOPE;
  evidencePath=requireAccount?config.evidence:process.env.HAINAN_EVIDENCE;
  releaseSha=config.githubSha;
  provider=requireAccount?'deepseek-account':'deepseek-official';
  model=requireAccount?'deepseek-v4-pro':'deepseek-flash';
  if(!out||!workspace||!llmScope)throw Error('缺少本地工作目录或 DSH 插件目录');
  fs.mkdirSync(out,{recursive:true});
  stateFile=path.join(out,'status.json'); sealFile=path.join(out,'seal.json');
  if(requireAccount){
    ctx.tools.guard(exec=>assigned.has(exec.agent?.id)?'本次企业模拟评审使用随单资料，工具操作已关闭。':undefined);
    const meter=path.join(out,'model-requests.jsonl');
    const counts=new Map();
    if(fs.existsSync(meter))for(const line of fs.readFileSync(meter,'utf8').trim().split('\n').filter(Boolean)){
      const record=JSON.parse(line);const key=record.session+'#'+(record.turn??'legacy');counts.set(key,(counts.get(key)??0)+1);
    }
    ctx.on('agent/request',async ({agent,turn},next)=>{
      const proposal=await next();
      if(!assigned.has(agent.id))return proposal;
      if(proposal.provider!==provider)throw Error('本次评审必须使用已登录账户通道');
      const key=agent.id+'#'+turn;
      const used=counts.get(key)??0;
      if(used>=6)throw Error('本岗位当前会话回合已达六次调用上限');
      counts.set(key,used+1);
      fs.appendFileSync(meter,JSON.stringify({at:now(),session:agent.id,turn,provider:proposal.provider,model:proposal.model,outputLimit:650})+'\n');
      return {...proposal,maxTokens:Math.min(proposal.maxTokens??650,650)};
    });
  }
  watchRework(ctx,out,workspace);
  if(requireAccount){
    watchManagerNote(ctx,out,llmScope);
    write(path.join(out,'runtime-protocol.json'),{revision:'signed-account-rework-v2',activatedAt:now(),provider});
  }
  const timer=setTimeout(()=>{void run(ctx).catch(e=>{fs.appendFileSync(path.join(out,'errors.txt'),now()+' '+message(e)+'\n');});},1800);
  ctx.on('dispose',()=>clearTimeout(timer));
}
