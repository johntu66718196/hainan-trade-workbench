// 只在同一张出口订单的页面读取，不进入通用在线问答的上下文。
(function(root) {
  'use strict';
  let draft=null,previous=null;
  let sheet=null,exchange=null;
  function bindExchange(orderId,available,open,current){
    const linked={orderId,available,open,current};
    exchange=linked;
    return ()=>{if(exchange===linked)exchange=null;};
  }
  function bindReceivable(orderId,current,open){
    const bound={orderId,current,open};
    sheet=bound;
    return ()=>{if(sheet===bound)sheet=null;};
  }
  root.addEventListener('export-quote-change',({detail})=>{
    if(!detail?.orderId)return;
    previous=null;
    draft=detail.saved||!detail.result?null:{orderId:detail.orderId,raw:detail.raw};
  });
  function read(orderId) {
    if(!orderId||!root.HainanExportStore||!root.HainanExportQuote)return null;
    const snapshot=root.HainanExportStore.read(orderId);
    const local=draft?.orderId===orderId;
    if(!snapshot.ok&&!local)return null;
    const raw=local?draft.raw:snapshot.raw;
    return {raw,result:root.HainanExportQuote.evaluate(raw),local,
      started:['qty','price','goods','feeA','feeB','daysA','daysB','deadline'].some(key=>!!raw[key])};
  }
  function prompts(orderId) {
    const data=read(orderId);
    if(!data||!root.HainanExportAssistant)return [];
    const panel=exchange?.orderId===orderId&&exchange.current?.();
    if(panel)return panel.hints.map(([title])=>title);
    return root.HainanExportAssistant.prompts(data.raw,data.result);
  }
  function reply(question,context,prior=[],offer) {
    const last=previous;
    previous=null;
    if(context?.previewNote||context?.flow!=='export'||!root.HainanExportAssistant)return '';
    const hint=root.HainanExportHelp?.current();
    if(hint&&question===hint.title){
      const locate=root.HainanExportHelp.locate?.(context.orderId);
      if(locate&&offer)offer(locate);
      return hint.explanation;
    }
    // 首页可先判断出口方向，此时还没有编号，也没有可沿用的收汇试算。
    if(!context.orderId)return '';
    const data=read(context.orderId);
    const panel=exchange?.orderId===context.orderId?exchange.current?.():null;
    const localTip=panel?.hints.find(([title])=>title===question);
    if(localTip?.[1])return localTip[1];
    const fingerprint=(orderId,state,trial)=>JSON.stringify([orderId,state.raw,state.local,trial?.step,trial?.request]);
    const signature=data&&fingerprint(context.orderId,data,panel);
    const history=[];
    if(last&&last.signature===signature){
      for(const turn of prior.slice(-3).reverse()){
        if(turn.status!=='done'||turn.source!=='本单出口试算 · 本机'||turn.question!==last.questions.at(-history.length-1))break;
        history.unshift(turn.question);
      }
    }
    // 已到账与已换汇是两件事。涉及折算的问题先看本单报价，不读入实收快照。
    // 只有已算完的这一页可作为「那 7.66 呢」的起点，未完成的输入与返回后的原报价互不带入。
    const fxHelper=root.HainanExchangeAssistant;
    const trial=panel?.request&&data&&fxHelper?.fromTrial?.(data.raw,panel.request);
    const priorFx=history.length?last.fx:null;
    const fx=data&&fxHelper?.reply(question,data.raw,priorFx||trial||null);
    if(fx?.answer){
      const linked=exchange;
      if(fx.request&&!data.local&&linked?.orderId===context.orderId&&linked.available()&&offer&&root.HainanExportExchange?.basis(data.raw).ok&&data.result.options.some(row=>row.cost!==null)){
        offer({code:'exchange',label:'核对这笔收汇试算',open(){
          if(exchange!==linked||!linked.available())return false;
          const latest=read(linked.orderId);
          return !!latest&&!latest.local&&fingerprint(linked.orderId,latest,linked.current?.())===signature&&linked.open(fx.request);
        }});
      }
      previous={signature,questions:[...history,question].slice(-3),fx:fx.context};
      return (data.local?'按这页尚未保存的输入试算。':'')+fx.answer;
    }
    const bound=sheet?.orderId===context.orderId?sheet:null;
    let saved;
    const balance=root.HainanReceivable?.answer(question,()=>{
      const local=bound?.current();
      if(local)return local;
      saved=root.HainanReceivableStore?.read(context.orderId);
      return saved;
    });
    if(balance){
      if(saved?.ok&&bound?.open&&offer){
        const original=JSON.stringify(saved.record);
        offer({code:'receivable',label:'打开本单核对实收',open(){
          if(sheet!==bound||bound.current())return false;
          const latest=root.HainanReceivableStore.read(bound.orderId);
          return latest.ok&&JSON.stringify(latest.record)===original&&bound.open();
        }});
      }
      return balance;
    }
    if(!data)return '';
    if(last?.fx)history.length=0;
    // 仅把签名相同、紧挨本轮的试算条件交给当前问答。它们不写入工单或聊天记录。
    const thread={prior:history.length?last?.scenario:null,current:null};
    const answer=root.HainanExportAssistant.reply(question,data.raw,data.result,history,thread);
    if(!answer)return '';
    previous={signature,questions:[...history,question].slice(-3),scenario:thread.current};
    return (data.local?'按这页尚未保存的输入试算。':'')+answer;
  }
  function summary(orderId) {
    const data=read(orderId);
    if(!data)return '本单暂时无法读取，请重新打开本单核对。';
    return data.started?data.result.summary:'在出海路线里填数量、成本和运费，先看保本价。拿到客户还价后，再看能否按时交付并达到目标毛利。';
  }
  root.HainanExportDecision={read,prompts,reply,summary,bindReceivable,bindExchange};
})(globalThis);
