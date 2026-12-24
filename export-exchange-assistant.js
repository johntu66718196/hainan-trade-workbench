// Quote-only scenarios. No receipt, cash or form data is written by this module.
(function(root,factory){
  if(typeof module==='object'&&module.exports)
    module.exports=factory(()=>root.HainanExportExchange||require('./export-exchange.js'));
  else root.HainanExchangeAssistant=factory(()=>root.HainanExportExchange);
})(globalThis,function(engine){
  'use strict';
  const symbols={欧元:'EUR','€':'EUR',美元:'USD',美金:'USD',港币:'HKD',港元:'HKD',日元:'JPY',日圆:'JPY',
    英镑:'GBP','£':'GBP',人民币元:'CNY',元人民币:'CNY',人民币:'CNY',元:'CNY'};
  function normalize(text) {
    return text.replace(/，/g,';').normalize('NFKC').toUpperCase().replace(/\s+/g,'')
      .replace(/(\d),(?=\d{3}(?!\d))/g,'$1').replace(/欧元|€|美元|美金|港币|港元|日元|日圆|英镑|£|人民币元|元人民币|人民币|元/g,m=>symbols[m]);
  }
  const forex=/汇率|折算率|结汇|收汇|换汇|锁汇|已锁|换成[\d.]*CNY|没换|未换|按[\d.]+(?:换|锁|折)|[A-Z]{3}折CNY|手续费.*扣过/;
  const settled=/先换|换成|换了|换的|已换|锁定|锁汇|已结汇|结汇了|已(?:经)?按[\d.]+(?:结汇|换)/;
  const open=/没换|未换|未锁|没锁|未结汇|还没结汇|未折算/;
  const balance=/余款|尾款|剩下|其余|剩余/;
  const whole=/整批|整笔|整单|全部|全额/;
  const costs=/手续费|额外费|另付费/;
  const noCost=/(?:没有?|无|不另计|不收|免)(?:额外|其他)?(?:手续费|费用)/;
  const threshold=/保本|最低|跌到多少|至少多少/;
  const number=/(?:([A-Z]{3}))?(\d+(?:\.\d+)?)([A-Z]{3}|%)?/g;
  const amount=value=>value.replace(/\B(?=(\d{3})+(?:\.|$))/g,',');
  const compact=value=>String(value).replace(/(?:\.0+|(\.\d*?)0+)$/,'$1');
  const same=(a,b)=>compact(a)===compact(String(b??'').replace(/[,，]/g,''));
  const quoteKey=raw=>JSON.stringify(['orderId','currency','price','unit','qty','goods','common','fx','target',
    'feeA','feeB','scopeA','scopeB','daysA','daysB','deadline'].map(k=>raw[k]));
  function fromTrial(raw,request) {
    if(!raw||raw.flow&&raw.flow!=='export'||!engine()?.evaluate(raw,request)?.ok)return null;
    const prior={key:quoteKey(raw)};
    for(const field of ['fixed','cny','rate','fee'])prior[field]=request[field].trim().replace(/[,，]/g,'');
    prior.fixed=compact(prior.fixed).replace(/^0+(?=\d)/,'');
    return prior;
  }
  const clarify={
    fixed:'这批已有多少原币金额换成人民币或锁定汇率？整批都未定也可以直接说明。',
    cny:'这部分折合多少人民币（扣费前），或实际按什么汇率折算？',
    rate:'未确定的部分，每 1 单位外币按多少人民币试算？',
    fee:'还要另扣多少人民币手续费？没有另付请说明。',
    price:'请先核对本单的原币单价和计价单位，再按这张报价试算。',
    receipt:'已收款不等于已换汇。这笔钱已换成人民币或锁定折算率了吗？'
  };

  // No rounding an observed conversion to cents. If it falls between cents the
  // business user must supply the gross amount rather than a guessed receipt.
  function product(value,rate) {
    if(!/^\d{1,24}(?:\.\d{1,2})?$/.test(value)||!/^\d{1,20}(?:\.\d{1,6})?$/.test(rate))return '';
    const [a,b='']=value.split('.'),[c,d='']=rate.split('.');
    const n=BigInt(a+b.padEnd(2,'0'))*BigInt(c+d.padEnd(6,'0'));
    if(n%1000000n)return '';
    const cents=n/1000000n;
    return cents/100n+'.'+String(cents%100n).padStart(2,'0');
  }

  // Treat a directional change as a delta only when its entire clause is unambiguous.
  // The amount after "跌到" or "涨至" is already the final rate.
  const movement=/^(?:那|如果|若)?(?:整批|整笔|余款|尾款|剩余|其余)?(?:汇率|折算率|结汇率)?(?:(?:比|从)([\d.]+|原?报价(?:汇率)?|上次))?(?:再|又)?(低|高|下跌|上涨|涨|跌|下调|上调|下降|上升|降低|提高|降|升)了?([到至]?)(.*?)(?:呢|的话)?$/;
  function shifted(match,reference,raw,prior) {
    const [,given,direction,absolute,delta]=match;
    const from=given==='上次'?prior?.rate:/报价/.test(given)?raw.fx:given||reference;
    if(![from,delta].every(s=>typeof s==='string'&&/^\d{1,20}(?:\.\d{1,6})?$/.test(s)))return null;
    const places=Math.max(2,...[from,delta].map(s=>s.split('.')[1]?.length||0));
    const units=s=>{const [a,b='']=s.split('.');return BigInt(a+b.padEnd(places,'0'));};
    const sign=/低|跌|下|降/.test(direction)?-1n:1n;
    const next=absolute?units(delta):units(from)+sign*units(delta);
    if(!units(from)||next<=0n||(next-units(from))*sign<0n)return null;
    const digits=String(next).padStart(places+1,'0');
    return {from,rate:digits.slice(0,-places)+'.'+digits.slice(-places)};
  }

  function relevant(q,prior) {
    if(!q||/税|政策|海关|报关|申报|进口|询价|发送|发给|给客户发|查询|行情|走势|实时|(?:今天|当前|最新)的?汇率|什么是|解释/.test(q))return false;
    if(forex.test(q)||balance.test(q)&&/(?:按|折)\d+\.\d+/.test(q)||/^比[\d.]+[低高]/.test(q))return true;
    if(!prior)return false;
    if(/还价|每(?:只|件|箱)|预付|还有多少.*没收|交期|垫资|应收|催款|到期|逾期|到账|欠款|还欠/.test(q))return false;
    return costs.test(q)||noCost.test(q)||movement.test(q)||settled.test(q)||threshold.test(q)||whole.test(q)&&/按\d/.test(q)||
      /(?:余款|尾款|剩下|其余|剩余)(?:按|改为|改成)?\d+\.\d+(?![\dA-Z])/.test(q)||
      /扣费前|未扣费|换了|折合|原报价|^那?(?:按|改成|改为)?(?:[A-Z]{3})?\d+(?:\.\d+)?(?:[A-Z]{3})?呢?[?。]?$/.test(q);
  }

  // Bind monetary units and rate roles to their own clauses before using a number.
  // A unit price, a received amount and a margin percentage are never rates.
  function facts(q,raw,base,prior) {
    const f={};
    const issue=(field,error=clarify[field])=>({field,error});
    if(/[-+−~≈]\d|\d\.\D|\d\.\d+\./.test(q))return issue('rate');
    if(/净额|净收|扣费后|已(?:经)?扣/.test(q))
      return issue('cny','为避免重复扣费，请先核对这笔款扣费前折合多少人民币。');
    if(noCost.test(q))f.fee='0';
    const parts=q.replace(/(剩下|其余|剩余|尾款|余款)/g,';$1').split(/[,;。?!]/).filter(Boolean);
    for(const part of parts) {
      const move=part.match(movement);
      if(move&&(move[1]||!move[3])) {
        const change=shifted(move,f.rate||(prior?prior.rate:raw.fx),raw,prior);
        if(!change||f.from||whole.test(part)&&prior?.fixed&&prior.fixed!=='0')
          return issue('rate','请确认变动后的汇率，每 1 '+base.currency+' 折多少人民币？');
        Object.assign(f,change);
        continue;
      }
      const rest=balance.test(part);
      const unlocked=open.test(part);
      const converted=!unlocked&&!rest&&(settled.test(part)||prior?.need==='cny'&&/折合|换|按|扣费前/.test(part));
      const received=/已收|收到/.test(part)&&!/没收|未收/.test(part);
      const original=/报价时|报价日|原报价按/.test(part);
      const old=/按(?:原|旧)(?:来|报价)?(?:的)?汇率|按(?:原|旧)报价折算/.test(part);
      const fee=costs.test(part)||/另扣|另付/.test(part);
      if((converted||fee)&&/是否|是不是|有没|吗$|么$|吧$/.test(part))
        return issue(fee?'fee':'receipt',fee?clarify.fee:'请确认这笔外币是否已换成人民币或已锁定汇率。');
      if(unlocked)f.open=true;
      if(converted) {
        f.conversion=true;
        if(/锁定|锁汇/.test(part))f.locked=true;
      }
      if(received&&!converted&&!unlocked)f.receipt=true;
      if(rest)f.split=true;
      if(old) {
        if(!raw.fx)return issue('rate','原报价没有折算汇率，请确认这笔实际按多少折算。');
        f[converted?'lockedRate':'rate']=String(raw.fx);
      }
      for(const m of part.matchAll(number)) {
        const [,prefix,value,suffix]=m;
        const unit=prefix||suffix;
        const left=part.slice(0,m.index);
        if(prefix&&suffix&&prefix!==suffix)return issue('fixed','请核对同一笔金额的币种。');
        if(unit==='%') {
          if(converted&&whole.test(part)&&!/(预付|毛利|目标)/.test(part)&&/^\d{1,3}(?:\.\d{1,2})?$/.test(value)) {
            // Only a stated share of the entire FX amount has a known denominator.
            const [a,b='']=value.split('.');
            const fraction=(a+b.padEnd(2,'0')).padStart(5,'0');
            const fixed=product(base.total,fraction.slice(0,-4)+'.'+fraction.slice(-4));
            if(!fixed||f.fixed)return issue('fixed');
            f.fixed=compact(fixed);
            continue;
          }
          if(!/毛利|目标/.test(part)||!same(value,raw.target))return issue('rate','请确认 '+value+'% 是已确定折算的比例，还是本单的其他条件？');
          continue;
        }
        if(unit&&unit!=='CNY'&&unit!==base.currency)return issue('fixed','本单按 '+base.currency+' 报价，请核对这笔金额的币种。');
        let key;
        if(/单价|每[^,;]{1,5}$/.test(left)) {
          if(!same(value,raw.price)||unit!==base.currency||left.includes('每')&&!left.endsWith('每'+raw.unit))return issue('price');
          continue;
        }
        if(fee) {
          if(unit!=='CNY')return issue('fee');
          key='fee';
        } else if(unit===base.currency) {
          key=rest?'remaining':unlocked||received&&!converted?'received':'fixed';
        } else if(unit==='CNY')key='cny';
        else if(original) {
          if(!same(value,raw.fx))return issue('rate','这与本单原报价汇率不一致，请先核对原报价。');
          continue;
        } else if(converted)key='lockedRate';
        else if(/(?:按|汇率|折算率|结汇|折|到|至|改成|改为|余款|尾款|剩余|剩下|其余)(?:是|为|:)?$/.test(left)||
          /^那?$/.test(left)&&(prior?.need==='rate'||prior?.rate)) {
          if(/^(?:[A-Z]|个|万|千|点|基点|左右|上下)/.test(part.slice(m.index+m[0].length)))return issue('rate');
          key='rate';
        }
        else return issue('rate');
        if(f[key]!=null)return issue(key,'请一次核对一组折算条件，避免把不同金额或汇率混用。');
        f[key]=value;
      }
      if(fee&&f.fee==null)f.needsFee=true;
    }
    if(f.open&&f.conversion)return issue('fixed');
    if(f.conversion&&whole.test(q)&&!f.fixed&&!f.split)f.fixed=base.total;
    return f;
  }

  function describe(state,result,rows,onlyThreshold,from) {
    const notes=[];
    const fee=state.fee===''?'暂不另计手续费':state.fee==='0'?'无额外手续费':'另计手续费 '+amount(state.fee)+' 元';
    if(!onlyThreshold) {
      const remaining=Number(result.remaining)>0;
      const fixed=state.locked?'锁定折算额 '+amount(state.cny)+' 元，不代表实收':'已确定折算额 '+amount(state.cny)+' 元';
      const scope=state.fixed==='0'?'整批':remaining?fixed+'，剩余 '+result.currency+' '+amount(result.remaining)+' ':fixed;
      const basis=from?'汇率从 '+from+' 调至 '+state.rate:'按 '+state.rate+' 折算';
      notes.push(scope+(remaining?basis:'')+'，'+fee+'。');
    } else notes.push((state.fixed==='0'?'若整批汇率未定':'按余款')+'，'+fee+'。');
    for(const row of rows) {
      const parts=[];
      if(!onlyThreshold) {
        const loss=row.profit.startsWith('-');
        parts.push((loss?'亏损 ':'毛利 ')+amount(row.profit.replace('-',''))+' 元（'+row.margin+'%）');
        if(row.difference!=null)parts.push(Number(row.difference)===0?'与原报价持平':
          '比原报价'+(row.difference.startsWith('-')?'少 ':'多 ')+amount(row.difference.replace('-',''))+' 元');
        if(row.meetsTarget!=null)parts.push((row.meetsTarget?'达到 ':'未达到 ')+compact(result.target)+'% 目标');
      }
      if(state.threshold&&row.breakEvenRate!=null) {
        parts.push('保本汇率 '+row.breakEvenRate);
        if(row.targetRate!=null)parts.push('达到目标至少 '+row.targetRate);
      }
      notes.push('方案 '+row.id+' '+parts.join('，')+'。');
    }
    return notes.join('\n');
  }

  function reply(question,raw,previous=null) {
    if(typeof question!=='string'||!raw||raw.flow&&raw.flow!=='export')return null;
    const q=normalize(question);
    const key=quoteKey(raw);
    const prior=previous?.key===key?previous:null;
    if(!relevant(q,prior))return null;
    const api=engine();
    const state={key,fixed:'',cny:'',rate:'',fee:'',...prior};
    const ask=(need,error=clarify[need])=>({answer:error,context:{...state,need},request:null});
    if(!api?.basis||!api.evaluate)return ask('','本页收汇试算工具未加载，请先核对本单出口报价。');
    const base=api.basis(raw);
    if(!base.ok)return ask(base.field,base.error);
    if(prior&&same(prior.fixed,base.total)&&!open.test(q)&&!settled.test(q)&&
        (forex.test(q)||balance.test(q)||movement.test(q)||!costs.test(q)&&!noCost.test(q)))
      return ask('','整批折算金额已确定，没有待折算的余款。更改汇率不会改变这笔已定金额。');
    const side=q.match(/(?:方案|走)([AB])(?![A-Z])|(?<![A-Z])([AB])(?:方案|还|能|有|会)/);
    if(side)state.side=side[1]||side[2];
    state.threshold=threshold.test(q)||Boolean(prior?.threshold);
    const f=facts(q,raw,base,prior);
    if(f.error)return ask(f.field,f.error);
    if(f.rate!=null)state.rate=f.rate;
    if(f.fee!=null){state.fee=f.fee;delete state.needsFee;}
    if(f.needsFee){state.fee='';state.needsFee=true;}
    if(f.remaining)state.remaining=f.remaining;
    if(f.receipt&&!f.conversion&&!f.open) {
      state.received=f.received;
      return ask('receipt');
    }
    if(prior?.need==='receipt'&&!f.conversion&&!f.open)return ask('receipt');
    if(prior?.need==='receipt'&&f.conversion&&!f.fixed)f.fixed=state.received;
    if(f.open||whole.test(q)&&f.rate&&!f.conversion) {
      state.fixed=state.cny='0';state.split=false;
      delete state.lockedRate;delete state.locked;
      if(!f.remaining)delete state.remaining;
      if(f.open&&f.split&&!whole.test(q)) {
        state.rate='';
        return ask('rate','首笔尚未折算。请核对整批外币应按多少汇率试算？');
      }
    } else if(f.conversion||f.split&&state.fixed!=='0'||f.fixed!=null||f.cny!=null) {
      state.split=true;
      if(state.fixed==='0'||f.fixed&&state.fixed&&!same(state.fixed,f.fixed)) {
        state.cny='';
        delete state.lockedRate;
      }
      if(state.fixed==='0')state.fixed='';
      if(f.fixed)state.fixed=f.fixed;
      if(f.cny){state.cny=f.cny;delete state.lockedRate;}
      if(f.lockedRate)state.lockedRate=f.lockedRate;
      if(f.locked)state.locked=true;
    }
    if(!state.fixed) {
      if(state.split||!state.rate&&!state.threshold)return ask('fixed');
      state.fixed=state.cny='0';
    }
    if(state.lockedRate&&state.fixed!=='0') {
      const gross=product(state.fixed,state.lockedRate);
      if(!gross||f.cny&&!same(gross,f.cny))return ask('cny');
      state.cny=gross;
    }
    if(!state.cny)return ask('cny');
    const all=same(state.fixed,base.total);
    if(all&&f.split)return ask('fixed','已确定折算的金额等于本单总额，请核对是否还有余款。');
    if(all)state.rate='';
    if(!all&&!state.rate&&!state.threshold)return ask('rate');
    if(state.needsFee)return ask('fee');
    const request={fixed:state.fixed,cny:state.cny,rate:state.rate,fee:state.fee};
    // Thresholds do not depend on the trial rate. A private positive probe is used
    // solely to read the engine's limits; its revenue and rate must never escape.
    const onlyThreshold=!all&&!state.rate&&state.threshold;
    const result=api.evaluate(raw,{...request,fee:state.fee||'0',rate:onlyThreshold?'1':state.rate});
    if(!result.ok)return ask(result.field,result.error);
    if(state.remaining&&!same(state.remaining,result.remaining))return ask('fixed','首笔和余款合计与本单原币总额不符，请核对首笔金额。');
    const rows=result.options.filter(row=>!state.side||row.id===state.side);
    if(!rows.length)return ask('','请先核对所选方案到约定交货点的全程费用。');
    return {answer:describe(state,result,rows,onlyThreshold,f.from),context:{...state,need:''},
      request:onlyThreshold||state.fee===''?null:request};
  }
  return {reply,fromTrial};
});
