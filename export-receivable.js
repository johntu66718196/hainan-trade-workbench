// 仅按明确填写的同币种合同额、到账和约定日期对账。报价和承诺比例不是收款凭据。
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./export-schedule.js'));
  else root.HainanReceivable=factory(root.HainanExportSchedule);
})(globalThis,function(schedule){
  'use strict';
  const basisNames={fixed:'指定日期',receipt:'签收',acceptance:'验收',shipment:'装运'};
  const currencies=['CNY','USD','EUR','HKD','JPY','GBP'];
  const amountNames={total:'已确认成交总额',advance:'已收到的预付款',later:'不含预付的其他实收款'};
  const fields=['currency','total','ref','basis','date','days','asOf','advance','later'];
  const need=(key,error)=>({ok:false,need:key,error});
  const unitOf=currency=>currency==='JPY'?0:2;
  function minor(value,precision){
    if(typeof value!=='string'||value.length>22||
        !/^(?:\d{1,12}|\d{1,3}(?:[,，]\d{3}){1,3})(?:\.\d{1,2})?$/.test(value.trim()))return null;
    const [whole,part='']=value.trim().replace(/[,，]/g,'').split('.');
    return part.length>precision?null:BigInt(whole+part.padEnd(precision,'0'));
  }
  function decimal(n,precision){
    if(!precision)return String(n);
    const text=(n<0n?-n:n).toString().padStart(precision+1,'0');
    return (n<0n?'-':'')+text.slice(0,-precision)+'.'+text.slice(-precision);
  }
  function assess(record){
    if(!record||typeof record!=='object'||Array.isArray(record))return need('total','请先核对一笔已成交的订单。');
    for(const key of Object.keys(record)){
      if(!fields.includes(key)||typeof record[key]!=='string')return need(fields.includes(key)?key:'total','请检查对账内容与输入格式。');
    }
    const {currency,basis,ref='',days='',asOf,date}=record;
    if(!currencies.includes(currency))return need('currency','请确认成交和实际到账使用同一种币种。');
    const precision=unitOf(currency);
    const total=minor(record.total,precision);
    const rule=precision?'最多两位小数':'请用整日元';
    if(total===null||total<=0n)return need('total','请填写大于零的已确认成交总额，'+rule+'。');
    const reference=ref.normalize('NFKC');
    if(ref.length>60||!/^[\p{L}\p{N} ._/#()\-]*$/u.test(reference)||/www\.|(?:^|[ /])[\w-]+\.[a-z]{2,}(?:\/|$)/iu.test(reference))
      return need('ref','只填可以对外展示的订单参考号，限单行 60 字。请去掉网址或联系方式。');
    const compact=reference.replace(/[\s()._-]/gu,'');
    if(/电话|手机|联系|银行|账[户号]|帐[户号]|卡号|收款|汇款|微信|^(?:tel(?:ephone)?|phone|mobile|fax|account|iban|swift|bank|cell|whatsapp)\d/iu.test(compact)||
        /(?:account|iban|swift|bank|phone|tel|mobile|fax)[^0-9]{0,6}\d{6}/iu.test(compact)||
        /^\d{9,}$/u.test(compact)||/^\p{L}{2}\d{2}[a-z0-9]{11,30}$/iu.test(compact)&&/\s/u.test(reference))
      return need('ref','参考号将写入对外正文。请去掉电话或收款账号，或留空。');
    if(!Object.hasOwn(basisNames,basis))return need('basis','请核对客户约定按哪一天起算。');
    const stamp=schedule.dayNumber(date),fixed=basis==='fixed';
    if(stamp===null)return need('date',fixed?'请核对双方约定的结清日期。':'还没有确认'+basisNames[basis]+'日，暂不能确定到期时间。');
    if(fixed?days!=='':!/^\d{1,5}$/.test(days))return need('days',fixed?'指定到期日无需再加天数。':'请填约定经过几个自然日结清，当天结清填 0。');
    const when=stamp+(fixed?0:Number(days));
    if(when>schedule.dayNumber('9999-12-31'))return need('days','结清日期超出范围，请核对约定天数。');
    const cutoff=schedule.dayNumber(asOf);
    if(cutoff===null)return need('asOf','实收金额核对到哪一天？');
    if(!fixed&&stamp>cutoff)return need('date','截至核对日尚未发生所填的'+basisNames[basis]+'，请核对日期。');
    let received=0n;
    for(const key of ['advance','later']){
      const amount=minor(record[key],precision);
      if(amount===null)return need(key,'请核对'+amountNames[key]+'，没有收到填 0，'+rule+'。');
      received+=amount;
    }
    const balance=total-received;
    const late=cutoff-when;
    const status=balance<0n?'overpaid':balance===0n?'settled':late<0?'pending':late===0?'today':'late';
    return {ok:true,currency,received:decimal(received,precision),balance:decimal(balance,precision),
      due:new Date(when*86400000).toISOString().slice(0,10),late,status};
  }
  const display=(currency,value)=>currency+' '+value.replace(/\B(?=(\d{3})+(?!\d))/g,',');
  function summary(record){
    const result=assess(record);
    if(!result.ok)return result.error;
    const {currency,balance,received,status,late,due}=result;
    const intro='截至 '+record.asOf+'，按本单所填到账金额，已收 '+display(currency,received)+'。';
    if(status==='settled')return intro+'本批已结清。';
    if(status==='overpaid')return intro+'多收 '+display(currency,balance.slice(1))+'，请核对款项归属。';
    const timing=late===0?'核对日当天到期':late>0?'按约定已逾期 '+late+' 天':'距到期还有 '+(-late)+' 天';
    return intro+'尚未收到 '+display(currency,balance)+'。约定 '+due+' 结清，'+timing+'。';
  }
  function letter(record,lang){
    const result=assess(record);
    if(!result.ok||!['zh','en'].includes(lang)||['settled','overpaid'].includes(result.status))return '';
    const {currency,balance,received,due,status}=result;
    const ref=(record.ref||'').trim();
    const unpaid=display(currency,balance),paid=display(currency,received);
    const total=display(currency,decimal(minor(record.total,unitOf(currency)),unitOf(currency)));
    const en=lang==='en';
    const intro=(en?'Payment reconciliation':'货款核对')+(ref?' · '+ref:'');
    const lines=en?[
      intro,
      'As of '+record.asOf+', our records show a total of '+total+', payments received of '+paid+' and a balance of '+unpaid+'.',
      'The agreed due date is '+due+'. '+(status==='late'?'Please confirm the expected payment date.':'Please check these amounts against your records.'),
      'If payment has already been made, please let us know the payment date and reference. Thank you.'
    ]:[
      intro,
      '截至 '+record.asOf+'，我方记录的合同总额为 '+total+'，已收到 '+paid+'，尚有 '+unpaid+' 待收。',
      '双方约定的结清日为 '+due+'。'+(status==='late'?'请协助确认预计付款日期。':'请协助核对上述金额。'),
      '如已安排付款，烦请告知付款日期及参考号，方便我们核销。谢谢。'
    ];
    return lines.join('\n\n');
  }
  const moneyNames={人民币:'CNY',人民币元:'CNY',美元:'USD',美金:'USD',欧元:'EUR','€':'EUR',
    港币:'HKD',港元:'HKD',英镑:'GBP','£':'GBP',日元:'JPY',日圆:'JPY'};
  const posted=/(还没(?:有)?|尚未|还未|未|没(?:有)?|已(?:经)?)(?:计入|记入|算入|算进|包含在)了?(?:累计实收|其他实收累计|实收累计|累计收款|其他实收)(?:里|中|内)?/gu;

  function postingStatus(q){
    const flags=[...q.matchAll(posted)];
    if(flags.length!==1)return null;
    const [flag]=flags;
    const before=q.slice(0,flag.index),after=q.slice(flag.index+flag[0].length);
    // “有没有计入”里的“没有”及“还没计入吗”都不能当作肯定陈述。
    if((before.endsWith('有')&&flag[1].startsWith('没'))||/^了?(?:吗|么|吧|\?)/u.test(after)||
        /(?:是否|可能|不确定|不清楚|不知道|如果|假如|不是)[^,。;]{0,10}$/u.test(before))return null;
    return {included:flag[1].startsWith('已'),clause:flag[0]};
  }

  function paymentAmount(body,code){
    const amounts=body.match(/\d+(?:,\d{3})*(?:\.\d+)?/gu)||[];
    const amountIssue=need('amount','请只核对一笔实际到账，准确金额是多少？');
    if(amounts.length!==1||/[+\-.]\d|\d(?:万|千|亿|%)/u.test(body.replace(amounts[0],'0')))return amountIssue;
    const value=minor(amounts[0],unitOf(code));
    if(value===null||value<=0n)return amountIssue;
    const units=body.match(/[A-Z]{3}|人民币元?|美元|美金|欧元|港币|港元|英镑|日元|日圆|€|£/gu)||[];
    const currency=need('currency','本单按 '+code+' 对账。这笔实际到账的币种也是 '+code+' 吗？');
    if(units.length!==1||(moneyNames[units[0]]||units[0])!==code)return currency;
    const token=[units[0]+amounts[0],amounts[0]+units[0]].find(v=>body.includes(v));
    return token?{token,value}:currency;
  }

  // 一次只接受本句能独立说明的一笔实收，不能沿用前一轮试算或拿付款承诺抵扣。
  function receiptFacts(q,record){
    const status=postingStatus(q);
    const text=status?q.replace(status.clause,'。'):q;
    const actual=need('arrival','请确认我方这笔款已经实际到账了吗？');
    if(/(?:如果|假如|假设|预计|承诺|可能|没|未)[^,。;?]{0,8}(?:到账|收到)/u.test(text))return actual;
    if(!status)return need('included','这笔新款是否已经包含在累计实收里？');
    if(status.included)return status;
    const stamps=text.match(/\d{4}(?:年\d{1,2}月\d{1,2}日|-\d{1,2}-\d{1,2}|\/\d{1,2}\/\d{1,2})/gu)||[];
    const asOf=stamps.length===1?stamps[0].match(/\d+/gu).map(v=>v.padStart(2,'0')).join('-'):'';
    if(schedule.dayNumber(asOf)===null||asOf<record.asOf)
      return need('date','上次核对截至 '+record.asOf+'。这次核对到哪一天？请填不早于上次的完整日期。');
    const body=text.replace(stamps[0],'。').toUpperCase();
    const amount=paymentAmount(body,record.currency);
    if(amount.error)return amount;
    // 金额须直接对应到账事实。不能解释的修饰、第二个事件或假设都留给用户确认。
    // “客户还欠多少”可以问余额，但“客户收到”不能算我方收款。
    const [before,after]=body.replace(/客户(?=(?:现在|目前)?还(?:欠|差))/gu,'').split(amount.token);
    const arrival=/(?:到账|收到|实收)(?:了|金额为|为)?$/u;
    const paid=/^(?:已经|已|刚刚|刚|又)?(?:到账|收到)/u;
    if(!arrival.test(before)&&!paid.test(after))return actual;
    const rest=(arrival.test(before)?before.replace(arrival,'')+after:before+after.replace(paid,''))
      .replace(/(?:这笔|本笔)(?:新款|款项|款|钱)?|本单|我方|尾款|货款|余款|新款|核对日|截至|截止|当天|实际|确认|已经|刚刚|又|刚|新|已|于|[,。;:!]/gu,'');
    if(rest&&!/^(?:请问|帮我算算)?(?:(?:现在|目前)的?)?(?:余额)?(?:还|尚)?(?:欠|差|剩|需付|有|应收|未收|待收|是|为)?(?:多少钱?(?:没收|未收|待收)?|结清了吗)\??$/u.test(rest))
      return actual;
    return {asOf,value:amount.value};
  }

  function trialReceipt(q,record,current){
    const facts=receiptFacts(q,record);
    if(facts.error)return (facts.need==='included'?summary(record):'')+facts.error;
    if(facts.included)return summary(record)+'按你的说明，这笔已计入累计实收，不再重复扣减。核对日之后的实际到账请另行确认。';
    const {currency}=current,precision=unitOf(currency);
    const later=decimal(minor(record.later,precision)+facts.value,precision);
    const trial=assess({...record,asOf:facts.asOf,later});
    if(!trial.ok)return '其他实收累计超出可核对的范围，请核对这笔实际到账金额是多少？';
    const amount=v=>display(currency,v);
    const balance=trial.status==='overpaid'?'多收 '+amount(trial.balance.slice(1)):'新余额 '+amount(trial.balance);
    return '截至 '+record.asOf+' 原余额 '+amount(current.balance)+'。按你说明的新到账 '+amount(decimal(facts.value,precision))+
      ' 试算，截至 '+facts.asOf+' '+balance+'。原单未改。请到“与客户核对尾款”复核其他实收累计 '+
      amount(later)+'（不含预付），并核对后续实际到账。';
  }
  // 只有核对真实到账的提问才读这份快照，避免把议价阶段的预付假设当作现款。
  function answer(question,read){
    // 保留数字间的分隔，避免全角标点或空白被规范化成千分位。
    const text=String(question||'').replace(/，/gu,';').normalize('NFKC');
    const q=text.replace(/(\d)(?:\s+(?:,\s*)?|,\s+)(?=\d)/gu,'$1;').replace(/\s+/gu,'');
    const hasReceipt=/(?:又|新|刚|再)到账了?.{0,3}\d/u.test(q)||
      (/(?:累计实收|实收累计|其他实收|累计收款)/u.test(q)&&/(?:计入|记入|算入|算进|包含在)/u.test(q));
    if(!hasReceipt&&!/(?:尾款|余款|货款|收款|回款|欠款|应收|款项).{0,14}(?:到期|逾期|到账|收齐|已收|没收|未收|收了|结清|还差|还欠|晚了|催)|催(?:款|收|多少|尾款)|还(?:欠|有多少.{0,5}(?:没收|未收|待收))|实收多少|对账金额|(?:尚未|实际)(?:到账|收到)/u.test(q))return '';
    let state;
    try{state=read();}catch{return '请先重新读取本单回款记录。';}
    if(state?.ok!==true)return state?.error||'请先重新读取本单回款记录。';
    if(!state.record)return '还没有本单的实收记录。请在“准备对外回复”里选“与客户核对尾款”，先确认合同总额和币种。客户报价与预付比例不能代替到账金额。';
    const record=state.record;
    const result=assess(record);
    if(!result.ok)return result.error;
    const hint=state.local?'按本页尚未保存的核对值。':'按本单最近保存的记录。';
    const source='合同 '+display(result.currency,decimal(minor(record.total,unitOf(result.currency)),unitOf(result.currency)))+
      '，扣除预付实收 '+record.advance+' 和其他实收 '+record.later+'（同币种）。';
    if(hasReceipt||/又收|新收|再到账|又到账|(?:到账|收到).{0,4}\d/u.test(q))
      return hint+trialReceipt(q,record,result);
    const timing=record.basis==='fixed'?'以约定的结清日为准。':
      '从 '+record.date+' '+basisNames[record.basis]+'起算 '+record.days+' 个自然日。';
    return hint+summary(record)+(/怎么|怎么算|对账金额|依据/.test(q)?source+timing:'')+'核对日之后的到账需另行确认。';
  }
  return {assess,summary,letter,answer};
});
