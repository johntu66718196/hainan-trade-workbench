import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const readJSON = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const sha256 = content => crypto.createHash('sha256').update(content).digest('hex');
function save(file, value) {
  const pending = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(pending, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(pending, file);
}
function textOf(blocks) {
  return (blocks ?? []).filter(block => block.type === 'text').map(block => block.text).join('\n').trim();
}
function safeError(error) {
  return String(error?.message ?? error).replace(/https?:\/\/[^\s]+|sk-[A-Za-z0-9_-]+|Bearer\s+\S+/gi, '[redacted]').slice(0,420);
}
async function priorReply(ctx, child, marker, afterSeq) {
  const observation = await ctx.sessionQuery.observeSession(child);
  try {
    let admitted = false, output = '', usage=null;
    for (const event of observation.events) {
      if (event.seq <= afterSeq) continue;
      if (event.type === 'user/message' && textOf(event.data.content??event.data.message?.content).includes(marker)) admitted = true;
      if (!admitted) continue;
      if (event.type === 'assistant/message' && textOf(event.data.message?.content)) {
        output = textOf(event.data.message.content);
        usage=event.data.usage??event.data.message?.usage??null;
      }
      if (event.type === 'turn/end') return {admitted,output,usage,seq:event.seq,reason:event.data.reason?.kind,detail:event.data.reason?.error?.message};
    }
    return {admitted,output:'',seq:observation.events.at(-1)?.seq??0};
  } finally {observation[Symbol.dispose]();}
}

export function watchRework(ctx, out) {
  const profile = process.env.DSH_HOME;
  const requestPath = path.join(profile, 'rework-request.json');
  let busy = false;
  async function watch() {
    if (busy || !fs.existsSync(requestPath)) return;
    busy=true;
    const receiptPath=path.join(profile,'rework-command-result.json');
    let request;
    try {
      request=readJSON(requestPath);
      const priorCommand=fs.existsSync(receiptPath)?readJSON(receiptPath):null;
      if(priorCommand?.commandId===request.commandId) return;
      if (!/^[a-f0-9]{40}$/i.test(request.githubSha) || !/^[a-f0-9]{64}$/i.test(request.packetHash)) throw Error('发布回执或返工包指纹缺失');
      const sourcePath=path.join(profile,'hainan-team50-rework-'+request.packetHash+'.json');
      const source=fs.readFileSync(sourcePath);
      const seal=readJSON(path.join(out,'seal.json'));
      const baseline=readJSON(path.join(out,'status.json'));
      const packet=JSON.parse(source.toString('utf8').replace(/^\uFEFF/,''));
      if (sha256(source)!==request.packetHash || seal.runId!==request.runId || baseline.runId!==request.runId || packet.runId!==request.runId) throw Error('返工包或首轮演示编号与指令不符');
      const revision=request.packetHash.slice(0,14);
      const file=path.join(out,'corrections-'+revision+'.json');
      const feedback=new Map(packet.entries.map(e=>[e.id,e]));
      if(feedback.size!==packet.entries.length || ![...feedback.keys()].every(id=>baseline.agents.some(agent=>agent.id===id&&agent.sessionId&&agent.output)))throw Error('返工项须唯一且均有原生初稿');
      const previous=fs.existsSync(file)?readJSON(file):null;
      if(!ctx.agents.get(baseline.rootSessionId)){
        await ctx.agents.resume({resumeSessionId:baseline.rootSessionId,agentOptions:{provider:baseline.provider,model:baseline.model,reasoningEffort:'max',maxTokens:8192}});
      }
      ctx.agents.get(baseline.rootSessionId)?.model.select({provider:baseline.provider,model:'deepseek-v4-pro',reasoningEffort:'max'});
      const rows=previous?.agents??baseline.agents.filter(row=>feedback.has(row.id)).map(row=>({
        id:row.id,name:row.name,sessionId:row.sessionId,initialOutput:row.output,issue:feedback.get(row.id).issue,accept:feedback.get(row.id).accept,
        state:'queued',verification:'pending',messageId:null,baselineSeq:null,output:'',error:null,
      }));
      const state={runId:request.runId,githubSha:request.githubSha,packetHash:request.packetHash,commandId:request.commandId,state:'running',agents:rows};
      const persist=()=>save(file,state);
      persist();
      let next=0;
      async function worker() {
        while(next<rows.length) {
          const row=rows[next++];
          if(row.state==='completed')continue;
          const entry=feedback.get(row.id);
          let marker=row.retryMarker??('[HT-REWORK:'+revision+':'+row.id+']');
          row.error=null;row.state='running';row.startedAt??=new Date().toISOString();
          try {
            if(row.baselineSeq===null) {
              const existing=await ctx.sessionQuery.observeSession(row.sessionId);
              try {row.baselineSeq=existing.events.at(-1)?.seq??0;} finally{existing[Symbol.dispose]();}
            }
            persist();
            let before=await priorReply(ctx,row.sessionId,marker,row.baselineSeq);
            if(before.reason && before.reason!=='completed' && !row.retryMarker) {
              row.previousAttempt={messageId:row.messageId,marker,endSeq:before.seq,reason:before.reason,detail:before.detail};
              row.retryMarker=marker.slice(0,-1)+':r1]';marker=row.retryMarker;row.baselineSeq=before.seq;row.messageId=null;
              persist();before=await priorReply(ctx,row.sessionId,marker,row.baselineSeq);
            }
            const prompt=marker+' [HT-RUN:'+state.runId+'] [HT-ROLE:'+row.id+']\n继续你在本岗位的原会话。此条是经理对第一稿的复核，第一稿永久保留。\n原稿问题：'+entry.issue+'\n应核口径：'+entry.correct+'\n本轮验收：'+entry.accept+'\n请只交中文修订稿，明确修正了哪一个结论及其可复算的证据，缺真实客户凭据标待核。不操作外部系统。';
            if(!before.admitted && !row.messageId) {
              const receipt=await ctx.subagents.prompt({requestId:'rev-'+revision+'-'+row.id+(row.retryMarker?'-r1':''),childSessionId:row.sessionId,delivery:'queue',clientTimeZone:'Asia/Shanghai',content:[{type:'text',text:prompt}]},AbortSignal.timeout(20000));
              row.messageId=receipt.messageId;persist();
            }
            let reply=before;
            for(let probe=0;!reply.reason&&probe<65;probe++) {
              await sleep(1200);
              reply=await priorReply(ctx,row.sessionId,marker,row.baselineSeq);
            }
            if (reply.reason!=='completed'||!reply.output)throw Error(reply.reason?'原生回合结束状态 '+reply.reason+' '+(reply.detail??''):'原生回件尚未到达，请保留原请求重查');
            row.state='completed';row.endedAt=new Date().toISOString();row.endSeq=reply.seq;row.output=reply.output;row.usage=reply.usage;
          } catch(err) {row.state='needs_review';row.error=safeError(err);if(err?.cause)row.error+=' ('+safeError(err.cause)+')';}
          persist();
        }
      }
      await Promise.all(Array.from({length:Math.min(rows.length,5)},worker));
      state.state=rows.every(row=>row.state==='completed')?'returned_for_independent_review':'partial';
      state.endedAt=new Date().toISOString();persist();
      save(receiptPath,{commandId:request.commandId,state:state.state,file:path.basename(file),received:rows.filter(row=>row.state==='completed').length});
    } catch(error) {
      save(receiptPath,{commandId:request?.commandId??null,state:'failed',error:safeError(error)});
    } finally {busy=false;}
  }
  const timer=setInterval(()=>{void watch();},2000);
  ctx.on('dispose',()=>clearInterval(timer));
}

// Delivery of one reviewed manager note to the existing, signed-in root chat.
export function watchManagerNote(ctx,out,scope) {
  const requested=path.join(process.env.DSH_HOME,'hainan-team50-manager-note.json');
  const delivered=path.join(out,'manager-note-receipt.json');
  let busy=false;
  const timer=setInterval(async()=>{
    if(busy || !fs.existsSync(requested) || !fs.existsSync(path.join(out,'seal.json')))return;
    busy=true;
    let note;
    try{
      note=readJSON(requested);
      const state=readJSON(path.join(out,'status.json'));
      if(note.runId!==state.runId||state.provider!=='deepseek-account'||note.githubSha!==state.githubSha)return;
      if(fs.existsSync(delivered)&&readJSON(delivered).hash===note.hash)return;
      if(typeof note.text!=='string'||note.text.length>4200||sha256(note.text)!==note.hash)throw Error('交接稿校验失败');
      const id=state.rootSessionId;
      const agent=ctx.agents.get(id)??(await ctx.agents.resume({resumeSessionId:id,agentOptions:{provider:'deepseek-account',model:'deepseek-v4-pro',reasoningEffort:'max',maxTokens:8192}})).agent;
      await agent.model.select({provider:'deepseek-account',model:'deepseek-v4-pro',reasoningEffort:'max'});
      const {createUserMessage}=await import(pathToFileURL(path.join(scope,'dsh-llm/lib/index.js')));
      const marker='[经理交接 '+note.hash.slice(0,12)+']';
      const previous=await ctx.sessionQuery.observeSession(id);
      let exists=false;
      try{exists=previous.events.some(event=>event.type==='user/message'&&textOf(event.data.content??event.data.message?.content).includes(marker));}finally{previous[Symbol.dispose]();}
      if(!exists){
        agent.followup(createUserMessage({content:[{type:'text',text:marker+'\nCodex 总负责人转交本轮复核意见。\n'+note.text+'\n请回一句收到；这是复核记录，请保留上面的证据口径。'}],source:{kind:'user'}}));
        await agent.whenIdle();
      }
      const confirmed=await ctx.sessionQuery.observeSession(id);
      let present;
      try{present=confirmed.events.find(event=>event.type==='user/message'&&textOf(event.data.content??event.data.message?.content).includes(marker));}finally{confirmed[Symbol.dispose]();}
      if(!present)throw Error('根会话尚未出现交接原文');
      save(delivered,{hash:note.hash,runId:state.runId,sessionId:id,seq:present.seq,state:'delivered',at:new Date().toISOString()});
    }catch(error){
      if(note?.hash)save(delivered,{hash:note.hash,state:'failed',error:safeError(error)});
    }finally{busy=false;}
  },2000);
  ctx.on('dispose',()=>clearInterval(timer));
}
