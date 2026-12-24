// 自助试算和对话使用相同的已确认单据。假设只保存在这个比价窗口里。
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./import-offers.js'),require('./import-offers-brief.js'));
  else root.HainanSupplyTrial=factory(root.HainanImportOffers,root.HainanImportBrief);
})(typeof self!=='undefined'?self:this,function(calculator,brief){
  'use strict';
  const name=side=>side==='A'?'甲':'乙';
  const {money,when}=brief;
  const fail=error=>({ok:false,error});
  const kinds={expedite:['side','fee','days'],late:['daily'],cash:['funds']};
  function cents(value){
    if(typeof value!=='string'||!/^\d{1,12}(?:\.\d{1,2})?$/.test(value.trim()))return null;
    const [amount,part='']=value.trim().split('.');
    return Number(amount)*100+Number(part.padEnd(2,'0'));
  }
  function calculate(raw,request){
    if(!raw||typeof raw!=='object'||Array.isArray(raw)||!request||typeof request!=='object'||Array.isArray(request))return fail('请先核对本单报价与试算条件。');
    const {kind,side}=request;
    if(typeof kind!=='string'||!Object.hasOwn(kinds,kind)||Object.keys(request).some(k=>k!=='kind'&&!kinds[kind].includes(k)))return fail('请只选择一项试算。');
    const r=calculator.evaluate(raw);
    if(!r.same)return fail('请先确认同一批货、验收要求和到厂地点，口径一致后再比。');
    const cash=kind==='cash',rush=kind==='expedite';
    const field=cash?'funds':rush?'fee':'daily';
    const value=cents(request[field]);
    if(value===null)return fail('请填'+(cash?'可动用的现金':rush?'单独增加的整批加急费':'每天额外承担的逾期费用')+'，单位为人民币元，非负且最多两位小数。');
    if(!cash&&(r.A.total===null||r.B.total===null))return fail('到厂合计还缺费用，请核对运保、到厂费用和另列税款。');
    if(rush&&!['A','B'].includes(side))return fail('请确认要加急的是甲还是乙。');
    if(kind==='late'&&(r.A.slack===null||r.B.slack===null))return fail('请先核对交期要求和两家实际可验收的天数。');
    const hasDays=request.days!==undefined&&request.days!=='';
    if(hasDays&&(typeof request.days!=='string'||!/^\d{1,5}$/.test(request.days.trim())))return fail('请填加急后可验收的总天数，0 至 99999 的整数。');
    const deadline=typeof raw.deadline==='string'&&/^\d{1,5}$/.test(raw.deadline.trim())?Number(raw.deadline):null;
    function revise(key){
      const offer=r[key],changed=rush&&key===side;
      const days=changed?(hasDays?Number(request.days):null):offer.days;
      const slack=changed?(days===null||deadline===null?null:deadline-days):offer.slack;
      const extra=changed?value:kind==='late'?Math.max(0,-slack)*value:0;
      const total=offer.total===null?null:offer.total+extra;
      const remaining=cash&&offer.advance!==null?value-offer.advance:null;
      return {total,extra,days,slack,advance:offer.advance,remaining};
    }
    const A=revise('A'),B=revise('B');
    if([A,B].some(x=>!Number.isSafeInteger(x.extra)||x.total!==null&&!Number.isSafeInteger(x.total)))return fail('这笔费用超出可核对的金额范围，请确认单位和天数。');
    return {ok:true,A,B,delta:cash?null:B.total-A.total};
  }
  function difference(delta){
    return delta===0?'甲乙持平。':'乙比甲'+(delta>0?'贵 ':'便宜 ')+money(Math.abs(delta))+'。';
  }
  function describe(raw,request){
    return explain(request,calculate(raw,request));
  }
  function explain(request,r){
    if(!r.ok)return r.error;
    const {kind,side}=request;
    if(kind==='cash'){
      const balance=(row,label)=>row.remaining===null?label+'的首付比例或货款待补':
        label+'先付 '+money(row.advance)+'，'+(row.remaining===0?'刚好用完':(row.remaining>0?'还余 ':'还差 ')+money(Math.abs(row.remaining)));
      return '可用 '+money(cents(request.funds))+'，按首付比例核对首笔货款。'+balance(r.A,'甲')+'。'+balance(r.B,'乙')+
        '。其他费用和余款什么时候付，还需核对。';
    }
    if(kind==='late'){
      const penalty=key=>{
        const row=r[key];
        return name(key)+(row.slack<0?'晚 '+(-row.slack)+' 天，加 '+money(row.extra):'按期')+'，合计 '+money(row.total)+'。';
      };
      return '按原交期，假设每晚一天我方承担 '+money(cents(request.daily))+'，不计加急。'+penalty('A')+penalty('B')+
        difference(r.delta)+'若加急后按期验收，不再叠加这笔逾期费。请核对责任方和计费天数。';
    }
    const row=r[side],other=side==='A'?'B':'A';
    const at=row.days===null?'还要确认加急后第几天可验收。':'第 '+row.days+' 天验收，'+when(row.slack)+'。';
    const cap=r[other].total-(row.total-row.extra);
    const limit=cap>0?'加急费到 '+money(cap)+' 时两家持平。':'';
    const compare=r[other].slack===null?'另一家的交期还需核对。':
      r[other].slack<0?name(other)+'按原交期仍会'+when(r[other].slack)+'。':'';
    return '只作试算，'+name(side)+'另付 '+money(row.extra)+'，到厂合计 '+money(row.total)+'。'+
      difference(r.delta)+at+compare+limit+'原报价未改。';
  }
  // 从本地追问取一笔人民币假设。多个金额、外币或责任不清时不替用户选数。
  function assumption(text){
    const amounts=[...text.matchAll(/([+-]?\d+(?:\.\d+)?)(万)?(?:人民币|元|块)?/gu)];
    if(!amounts.length)return '';
    if(amounts.length!==1||/[％%]|[a-z$¥€]|美元|美金|欧元|日元|港元|英镑|外币|千|百|亿|－|负/iu.test(text))return null;
    const [,number,wan]=amounts[0];
    if(!wan)return cents(number.replace(/^\+/,''))===null?null:number.replace(/^\+/,'');
    const [whole,fraction='']=number.split('.');
    if(!/^\+?\d{1,8}$/.test(whole)||fraction.length>6)return null;
    const digits=fraction.padEnd(6,'0');
    return String(Number(whole)*10000+Number(digits.slice(0,4)))+'.'+digits.slice(4);
  }
  function turn(raw,question,previous=null){
    const q=String(question||'').normalize('NFKC').replace(/\s+/gu,'').replace(/(\d),(?=\d{3}(?:\D|$|,\d{3}))/gu,'$1');
    const reply=(answer,context=null)=>({answer,context});
    const asked=previous?.kind==='inquiry';
    const basis=asked?previous.trial:previous;
    if((asked&&/^(?:发给|给|选|就)?[甲乙](?:方|家)?[吧。.!！]*$/u.test(q))||
       (/补询|询价信|询价函|询价草稿|给[甲乙].{0,12}草稿/u.test(q)&&!/不用|不要|不必|先别|别写|不写/u.test(q))){
      const suppliers=[...new Set(q.match(/[甲乙]/gu))];
      if(suppliers.length!==1)return reply('这封补询草稿要发给甲还是乙？',{kind:'inquiry',trial:basis});
      const supplier=suppliers[0];
      return {answer:'可以先看给'+supplier+'的补询草稿。只带采购要求，试算金额留在这里，不会自动发送。',
        context:basis,next:supplier==='甲'?'letterA':'letterB'};
    }
    previous=basis;
    const r=calculator.evaluate(raw);
    const trial=request=>{
      const result=calculate(raw,request);
      return result.ok?reply(explain(request,result),request):reply(result.error);
    };
    if(/改价了吗|改过.{0,5}价|是否.{0,5}(?:保存|写入)|(?:原单|报价|原价).{0,5}(?:变|改|保存|动)/u.test(q))
      return reply('刚才只在这里试算，未改原报价。原录入的到厂合计为甲 '+money(r.A.total)+'、乙 '+money(r.B.total)+'。');
    if(/(?:合计|总价|费用|成本).{0,8}(?:含|包含|构成|明细|算的)|(?:包括|包含).{0,6}(?:费用|哪些)/u.test(q))
      return reply('到厂合计包括折成人民币的货款、国际运费、保险、港杂、到厂短驳、共同费用和另列税款。已含在货价中的费用不要重复填。'+
        (r.delta===null?brief.describe(raw).checks:'甲 '+money(r.A.total)+'，乙 '+money(r.B.total)+'。加急和逾期试算未计入。'));
    const late=/违约金|逾期费|晚到.{0,8}赔|延误.{0,8}赔/u.test(q);
    const cash=/现金|手头|手上|资金|周转|余额/u.test(q);
    const rush=/加急|赶工|提速|提前.{0,6}验收/u.test(q);
    const follow=previous&&/^(?:(?:如果|要是|那|改成|换成|加到|加|改为|改到|只有|一共|有|还剩|再加|提高到|降到|每天|人民币|第|我有))*\d[\d.]*(?:万|元|人民币|块|天|呢|如何|怎么样|能验收|行吗|够吗|[?。,])*$/.test(q);
    const kind=late?'late':cash?'cash':rush?'expedite':follow?previous.kind:'';
    const ambiguous='请只给一笔人民币金额，精确到分。外币需要先按约定汇率折算。';
    if(kind==='cash'){
      const funds=assumption(q);
      if(funds===null)return reply(ambiguous);
      if(!funds)return reply('可动用的现金有多少？甲的首笔货款 '+money(r.A.advance)+'，乙 '+money(r.B.advance)+'。其他付款时间还需确认。',{kind});
      return trial({kind,funds});
    }
    if(kind==='late'){
      if(/供应商|对方|向我|赔给|赔我|封顶|上限|免赔|阶梯/u.test(q))return reply('请先核对逾期责任和限额。这笔钱是你方承担，还是由供应商赔付？');
      const daily=assumption(q);
      if(daily===null)return reply(ambiguous);
      if(!daily||!follow&&!/每天|每日|一天|每晚一天|元\/天/u.test(q))
        return reply('按原交期试算，假如每晚一天由你方承担费用，每天是多少元？',{kind});
      return trial({kind,daily});
    }
    if(kind==='expedite'){
      const prior=previous?.kind===kind?previous:null;
      const named=q.match(/([甲乙])(?:方|家)?(?:要|得|再|如果|若|能|改|也要)?(?:加急|赶工|提速|提前)/u);
      const sides=[...new Set(q.match(/[甲乙]/gu))];
      const who=named?.[1]||(sides.length===1?sides[0]:'');
      const side=who?(who==='甲'?'A':'B'):!sides.length&&follow?prior?.side:'';
      if(!side||sides.length>1&&/都|两家一起/.test(q))return reply('想试哪家的加急方案，甲还是乙？');
      const times=[...q.matchAll(/(提前|第)?(\d+)天/gu)];
      if(times.length>1||/工作日|晚到|推迟|延后|[-.]\d+天/u.test(q))return reply('请给加急后从同一起点到验收的总天数。');
      const time=times[0];
      let days=time?.[2]||'';
      if(time?.[1]==='提前'){
        if(r[side].days===null||Number(days)>r[side].days)return reply('需要先确认原交期和提前的天数。');
        days=String(r[side].days-Number(days));
      }
      const fee=assumption(time?q.replace(time[0],''):q);
      if(fee===null||/再加|另加一笔/u.test(q))return reply(ambiguous);
      const last=side===prior?.side?prior:null;
      const request={kind,side,fee:fee||last?.fee||'',days:days||last?.days||''};
      if(!request.fee)return reply(name(side)+'整批加急费另付多少元？',request);
      return trial(request);
    }
    if(/首笔|首付|预付|定金/.test(q))return reply(brief.describe(raw).payment);
    if(/缺|待补|还需|还要问/.test(q))return reply(brief.describe(raw).checks);
    if(!/[0-9]/.test(q)&&/哪家|对比|比价|便宜|交期|到厂|按期|验收|划算|晚几天/.test(q))return reply(brief.answer(raw,question));
    return reply('这次要核对哪一项？可以试算一家加急后的到厂合计、原交期的逾期费用，或可用现金能否付首笔货款。');
  }
  return {calculate,describe,turn};
});
