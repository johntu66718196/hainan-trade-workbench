// 只提取本单近几轮说清的时间条件。日期、全程范围和余量统一交给交期核算。
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./export-schedule.js'));
  else root.HainanScheduleQuestions=factory(root.HainanExportSchedule);
})(globalThis,function(schedule){
  'use strict';
  const normalize=value=>typeof value==='string'?value.normalize('NFKC').replace(/\s/g,''):'';
  const days='(\\d{1,5}|[零一二两三四五六七八九十]{1,3})(?:个)?(?:自然)?天';
  const late=new RegExp('(?:晚|延误|延迟|推迟|拖后)(?:了|改为|改成)?'+days);
  const more=new RegExp('(?:签收后|验收)(?:还|再|另|额外)?(?:需要|要|用|加|需|耗时|改成|改为)?'+days);
  const shift=new RegExp('顺延(?:了)?'+days);
  const transport=new RegExp('提货后'+days);
  const promise=new RegExp('(?:回|报|承诺)'+days);
  const remaining=new RegExp('(?:可用交期|交期可用|交期只剩)(?:只有|还有|为)?'+days);
  const onlyDays=new RegExp('^'+days+'[。?]?$');
  const unclear=/是否|可能|大概|还没|没同意|未确认|能否|能顺延|还是|可以顺延|吗|[?]$/;
  const askShift='客户的截止日保持不变，还是同意顺延同样的天数？';
  const askShip='请核实各方案实际装运日，不能用备妥日或全程天数反推。货代确认哪天装运？';
  const askStart='付款、图纸等条件全部齐备，可以起算的日期是哪年哪月哪日？';
  const askAccept='全程已含验收，还是签收后另需几天验收？当天完成可填 0 天。';

  function count(token){
    if(!token)return '';
    if(/^\d+$/.test(token))return String(Number(token));
    const value=token.replace('两','二');
    const digits='零一二三四五六七八九';
    if(value.length===1&&digits.includes(value))return String(digits.indexOf(value));
    const parts=value.match(/^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/);
    return parts?String(digits.indexOf(parts[1]||'一')*10+digits.indexOf(parts[2]||'零')):'';
  }

  function locationChanged(q){
    return /提货点|交货点|交货地|提货地|收货点|地址|换仓|改址/.test(q)&&/改|变更|换/.test(q);
  }
  function relevant(q,s){
    if(!q||/税|政策|海关|报关|询价|补询|发送|发给|尾款|垫资|还价|单价|毛利|只到港|仅到港|^(?:请)?(?:解释|什么是|打开)/.test(q))return false;
    if(locationChanged(q))return true;
    if(/顺延|只(?:看|要求)装运|验收(?:再|另|还|需|要|用|才|当天)|含验收/.test(q))return true;
    const event=/图纸|款图|起算|款到|到账|截止|交期|交付|签收|装运|验收|交货|提货/.test(q);
    if(event&&(late.test(q)||more.test(q)||/工作日|晚了|延误|延迟|推迟|按(?:装运|签收|验收)|改成|月\d|年\d|\d{4}[-/]|提货后|截止[^,。;]*不变/.test(q)))return true;
    return !!s&&(/^(?:不变|保持不变|按原期|签收|验收)|已确认|备妥|装运|再用|已含|工作日/.test(q)||onlyDays.test(q));
  }

  // 每个日期必须有独立依据。图纸签字不代表预付款等条件也已落实。
  function dates(clauses,s){
    for(const clause of clauses){
      const route=clause.match(/(?<![a-z])[ab](?![a-z])/i)?.[0].toUpperCase();
      if(s.point==='shipment'&&/取消|未确认|待定|改期/.test(clause)){
        if(route)delete s['ship'+route];
        else{delete s.shipA;delete s.shipB;}
        continue;
      }
      const marks=[...clause.matchAll(/(?:(\d{4})[年/-])?(\d{1,2})[月/-](\d{1,2})[日号]?/g)];
      if(!marks.length)continue;
      if(marks.length!==1)return '请分开说明起算日和截止日，分别是哪年哪月哪日？';
      const [,year,month,day]=marks[0];
      const date=year?[year,month.padStart(2,'0'),day.padStart(2,'0')].join('-'):'';
      if(route&&s.point==='shipment'&&!/截止|前装运|备妥|提货|起算|齐备/.test(clause)){
        s['ship'+route]=/确认|实际|已装运/.test(clause)&&!/预计/.test(clause)&&!unclear.test(clause)?date:'';
      }else if(/起算|齐备|均齐|全部满足/.test(clause)){
        s.ready=unclear.test(clause)||/未齐|没齐/.test(clause)?'':date;
      }else if(/截止|最晚|前|交付日|交货日|到期日|改成/.test(clause)){
        s.due=date;
      }else if(/图纸|款图|到账|付款/.test(clause)){
        s.ready='';
      }else if(!/备妥|装运/.test(clause))return askStart;
    }
    return '';
  }

  function read(q,prior){
    if(!relevant(q,prior))return null;
    const s={...prior};
    if(locationChanged(q))s.changed=true;
    if(/工作日|自然日/.test(q))s.working=/工作日/.test(q);
    const clauses=q.split(/[,。;!]/);
    const bare=count(q.match(onlyDays)?.[1]);
    if(bare&&!s.delay&&s.extension&&!unclear.test(q)){
      s.delay=bare;
      return s;
    }
    const cause=clauses.find(c=>/晚了|延误|延迟|推迟|拖后/.test(c)||late.test(c));
    if(cause){
      delete s.ready;
      delete s.due;
      delete s.remaining;
      if(s.extension==='move')delete s.extension;
      s.delay=unclear.test(cause)?'':count(cause.match(late)?.[1]);
    }
    const extension=clauses.find(c=>/顺延|不变|维持原|按原期|不延期/.test(c));
    if(extension){
      const moved=count(extension.match(shift)?.[1]);
      if(unclear.test(extension))s.extension='';
      else if(/不(?:同意)?顺延|不变|维持原|按原期|不延期/.test(extension))s.extension='fixed';
      else s.extension=(moved&&moved===s.delay)||/顺延(?:同样|相同)|顺延$/.test(extension)?'move':'';
      if(s.due&&s.extension!=='fixed')s.due='';
    }
    if(/装运/.test(q))s.point='shipment';
    else if(/(?:已|已经|本来|全程)(?:包)?含验收/.test(q))s.point='included';
    else if(/验收/.test(q)||more.test(q))s.point='acceptance';
    else if(/签收|交仓/.test(q))s.point='receipt';
    const acceptance=clauses.find(c=>/验收/.test(c)||more.test(c)||onlyDays.test(c));
    if(acceptance&&unclear.test(acceptance))s.point='acceptance';
    if(s.point==='acceptance'){
      const extra=count(q.match(more)?.[1])||bare;
      if(acceptance&&unclear.test(acceptance))delete s.acceptDays;
      else if(extra)s.acceptDays=extra;
      else if(/验收当天|当天验收/.test(q))s.acceptDays='0';
      else if(/验收/.test(q))delete s.acceptDays;
    }else delete s.acceptDays;
    s.ask=dates(clauses,s);
    if(s.point==='included'&&more.test(q))s.ask=askAccept;
    if(/(?:装运|签收|验收).*(?:还是|或).*(?:装运|签收|验收)/.test(q))s.ask='客户按装运、签收还是验收认定交付？';
    if(/提货后/.test(q))s.transport=count(q.match(transport)?.[1]);
    return s;
  }

  function plan(question,raw,history=[],prior=null){
    if(!raw||typeof raw!=='object'||Array.isArray(raw)||!schedule?.describe)return null;
    let s=prior?.state?{...prior.state}:null;
    if(!s&&Array.isArray(history))for(const turn of history.slice(-3)){
      const text=normalize(turn);
      // 上轮可用交期由原报价助手回答。只核对两个说法是否一致，不再扣一次延误。
      const budget=count(text.match(remaining)?.[1]);
      if(s&&budget)s.remaining=budget;
      else s=read(text,s);
    }
    s=read(normalize(question),s);
    if(!s)return null;
    // 保存本轮明确的条件。后面只变更报价时仍可直接读取交付节点与余量。
    const plan={state:s,terms:null,result:null};
    plan.answer=describe(question,raw,s,plan);
    return plan;
  }
  function describe(question,raw,s,plan){
    if(s.changed)return '若地点有变，原报价仅供对照。货代能否重新确认新起终点的全程天数和运费？';
    if(s.working)return '本单按自然日核对。扣除休息日和假期的影响后，实际可用多少个自然日？';
    if(s.ask)return s.ask;
    if(s.point==='shipment'&&!s.shipA&&!s.shipB)return askShip;
    const note=s.transport!==undefined?'提货后'+(s.transport?' '+s.transport+' 天':'')+'只算运输段，不能用它代替全程，也不能重复加备货。':'';
    const byDate=s.ready!==undefined||s.due!==undefined;
    if(byDate&&!s.ready){
      const offered=count(normalize(question).match(promise)?.[1]);
      return note+(s.point==='acceptance'?'先别把'+(offered?' '+offered+' 天':'到货天数')+'承诺为验收期。':'')+askStart;
    }
    if(byDate&&!s.due)return note+'请确认客户最晚要求哪年哪月哪日交付？';
    if(!byDate&&!s.delay)return note+'与原计划相比，实际起算晚了多少天？请按自然日计算。';
    if(!byDate&&!s.extension)return note+askShift;
    if(s.point==='acceptance'&&!s.acceptDays)return note+askAccept;
    const terms=byDate?{ready:s.ready,due:s.due}:{delay:s.delay,extension:s.extension};
    terms.point=s.point||'receipt';
    if(terms.point==='acceptance')terms.acceptDays=s.acceptDays;
    if(terms.point==='shipment')for(const key of ['shipA','shipB'])if(s[key])terms[key]=s[key];
    const result=schedule.assess(raw,terms);
    if(s.remaining&&result.ok&&String(result.available)!==s.remaining)return '按本单起算条件核算的天数与上轮不同，客户最终截止日是哪天？';
    plan.terms=terms;
    plan.result=result;
    const basis=!s.point?'假设全程算到签收。':s.point==='included'?'按全程已含验收，不重复加天数。':'';
    return note+basis+schedule.describe(raw,terms);
  }
  const reply=(question,raw,history)=>plan(question,raw,history)?.answer||null;
  return {reply,plan};
});
