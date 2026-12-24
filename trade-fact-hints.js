// 首页原话仅作逐项核对的建议，不读订单，也不写表单。
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.HainanTradeHints=factory();
})(typeof window==='object'?window:globalThis,function(){
  'use strict';
  const units='千克|公斤|公吨|立方米|平方米|件|只|个|套|台|箱|吨|米|卷|片|支|袋|瓶|条|张|块|双|包';
  const codes={USD:'美元|美金',EUR:'欧元',GBP:'英镑',CNY:'人民币|RMB',HKD:'港币|港元',JPY:'日元'};
  const currencyMap=new Map(Object.entries(codes).flatMap(([code,names])=>[code,...names.split('|')].map(name=>[name,code])));
  const currency='(?:'+[...currencyMap.keys()].join('|')+')';
  const number='(\\d+(?:\\.\\d+)?)';
  const amount=new RegExp('(?<![\\da-z.×+~～/−-])'+number+'\\s*('+units+')(?!装|自然日|工作日|月|小时|套|币)','gi');
  const money='(?:('+currency+')\\s*'+number+'|'+number+'\\s*('+currency+'))';
  const each=new RegExp('(?:每\\s*('+units+')|单价(?:为|是|[:：])?)\\s*'+money,'i');
  const per=new RegExp('(?<![\\da-z.×+~～/−-])'+money+'\\s*/\\s*('+units+')','i');
  const otherRate=new RegExp('(?:每|按)\\s*(?:'+units+')|(?:报价|单价|价格)\\s*\\d|\\d\\s*元');
  const vague=/[?？]|不能|准备要|大约|约莫|左右|预计|大概|可能|计划|考虑|待定|未定|尚未|大于|小于|至少|至多|以上|以下|以内|约\s*\d|[多余]\s*(?:件|只|套|台)|\d\s*(?:到|至|[-~～—])\s*\d+(?![\da-z])/i;
  const uncertain=/假如|假设|如果|要是|若|比如|例如|举例|上(?:一|个)?(?:单|批|次|月)|去年|过去|曾经|之前|原来|此前|历史|并非|不是|不要|取消|作废/;
  const ambiguous=/还是|或者|或|各|分别|多种|多款|两款|两种|[、及和与]/;
  const normalize=text=>text.replace(/[０-９％．]/g,c=>String.fromCharCode(c.charCodeAt(0)-65248))
    .replace(/(?<![\d.,，])\d{1,3}(?:[,，]\d{3})+(?!\d|[,，]\d)/g,n=>n.replace(/[,，]/g,''));
  const valid=(n,digits)=>/^\d{1,12}$/.test(n.split('.')[0])&&(n.split('.')[1]||'').length<=digits&&/[1-9]/.test(n);
  const safe=text=>text.length<=80&&/\p{L}/u.test(text)&&!/[<>@{}]|https?:|www\.|\d{7}|电话|联系人|账号|手机/i.test(text);

  // 入料、加工、销售有明确先后时只取本段，成品转运不改变数量单位。
  function scope(text,kind){
    const parts=text.split(/[,，。;；!！\r\n]/).map(p=>p.trim()).filter(Boolean);
    const cut=parts.findIndex(p=>/组装|加工成|制成|生产/.test(p));
    if(cut>0&&parts.slice(0,cut).some(p=>/进口|采购/.test(p))){
      return kind==='import'?parts.slice(0,cut):parts.slice(cut);
    }
    return parts;
  }

  function quantity(parts,kind){
    const hits=parts.flatMap(part=>Array.from(part.matchAll(amount),match=>({part,match})));
    if(hits.length!==1||parts.some(p=>/(?:进口|采购|订购|客户要)/.test(p)&&ambiguous.test(p)))return null;
    const {part,match}=hits[0];
    const [,qty,unit]=match;
    const before=part.slice(0,match.index).trim();
    const after=part.slice(match.index+match[0].length).trim();
    if(!valid(qty,kind==='import'?6:3)||vague.test(part)||ambiguous.test(part)||/^[/／]/.test(after)||
      /每(?:箱|包|袋|套)|单重|净重|毛重|样品|(?:型号|规格|编码|编号|尺寸|容量|重量|包装|[a-z]+)\s*[:：]?\s*$/i.test(before))return null;
    const prefix=before.match(/(?:进口|采购|购入|订购|品名|货物)[:：]?\s*(.*)$/);
    const name=prefix?.[1].replace(/(?:共计|一共|共|数量|合计)\s*[:：]?\s*$/,'').trim();
    const item=prefix&&!(name&&after)?name||after:'';
    return {qty,unit,item,token:match[0]};
  }

  function price(parts,text,unit){
    // 只取数量单位一致的明确单价。出现第二种货币或第二笔带币种的金额就不选价。
    if((text.match(new RegExp(currency,'gi'))||[]).length!==1||/[$¥￥€£]|其他币种|外币/.test(text))return null;
    for(const part of parts){
      const left=part.match(each),right=part.match(per);
      if(!left&&!right)continue;
      const match=left||right,token=match[0];
      const other=text.replace(token,'');
      if((left&&right)||otherRate.test(other)||/\b[a-z]{3}\s*\d|\d\s*[a-z]{3}\b/i.test(other))return null;
      if(vague.test(part)||ambiguous.test(part)||/成本|预算|供应商|采购(?:单)?价|出厂价|运费|我(?:方|们)(?:报|给)|起$|折扣/.test(part))return null;
      if(/^\s*[万千百亿/／]/.test(part.slice(match.index+token.length)))return null;
      const u=left?left[1]:right[5];
      const [c1,p1,p2,c2]=match.slice(left?2:1);
      const value=p1||p2;
      if((u&&u!==unit)||!valid(value,2))return null;
      return {fields:{currency:currencyMap.get((c1||c2).toUpperCase()),price:value},token};
    }
    return null;
  }

  function delivery(parts,text){
    // 运程、账期和报价有效期均不能代替交付期限。不从日历或多段时长推算。
    if((text.match(/\d+\s*(?:个)?(?:自然日|工作日|天)/g)||[]).length!==1||
      /\d+\s*(?:[年月号]|日(?!元))|\d{4}-\d{1,2}-\d|\d{1,2}\/\d{1,2}|工作日|(?:无法|还没|未|没|待|不)(?:确认|确定)/.test(text))return null;
    const part=parts.find(p=>/\d+\s*(?:个)?(?:自然日|天)/.test(p));
    if(!part||vague.test(part)||/提货后|起运后|到港|发货后|装运后|到达后|到厂\s*后?\s*\d|备货|运输|付款|尾款|有效期|逾期|延误|顺延|还是|或者/.test(part))return null;
    const days='(\\d{1,5})\\s*(?:个)?(?:自然日|天)';
    return part.match(new RegExp('交期\\s*(?:为|是|[:：])?\\s*'+days))||
      part.match(new RegExp('(?<![\\d.+~-])'+days+'内(?:完成)?(?:验收|交货|交付|交到|签收|送到|送至|送达|到厂|到仓)'));
  }

  function purchase(parts,q,add){
    const names=parts.filter(p=>/进口|采购|品名/.test(p));
    const item=q?.item||(q&&names.length===1&&parts.some(p=>/^数量/.test(p))?
      names[0].match(/(?:进口|采购|品名)[:：]?\s*(.+)$/)?.[1]:'');
    if(item&&safe(item)&&!/交货|报价|客户|出口|送到|送至|单价|还价|验收/.test(item))add({item},item);
    const targets=parts.filter(p=>/送到|送至|送达|交到|交至|收货点|验收点/.test(p));
    if(targets.length!==1)return;
    const part=targets[0];
    const place=part.match(/(?:送到|送至|送达|交到|交至|收货点|验收点)[为是:：]?\s*(.+)$/)?.[1].trim();
    if(place&&safe(place)&&!vague.test(part)&&!ambiguous.test(place)&&
      !/转运|转交|中转|再送|再运|然后|交货|验收|付款|签收|多少|哪里|待确认|未确定/.test(place))add({place},part);
  }

  function advance(parts,add){
    const terms=parts.filter(p=>/预付|预收/.test(p));
    if(terms.length!==1)return;
    const part=terms[0];
    if(vague.test(part)||(part.match(/%/g)||[]).length!==1||/供应商|我方预付|采购|工厂|谈到|能否|或|还是|%起/.test(part))return;
    const m=part.match(/(?:预付|预收)(?:款)?(?:比例)?\s*(?:为|是|[:：])?\s*(\d{1,3}(?:\.\d{1,2})?)\s*%/);
    if(m&&Number(m[1])<=100)add({deposit:m[1]},m[0]);
  }

  // 可选候选按字段提供 {value,evidence}。原文必须支持这组值，不能拿同数值的别栏作证。
  const own=(obj,key)=>obj&&typeof obj==='object'?Object.getOwnPropertyDescriptor(obj,key)?.value:undefined;
  function suggest(story,kind,candidates=undefined){
    if(typeof story!=='string'||story.length>1200||!['import','export'].includes(kind))return {};
    const original=normalize(story);
    if(!original.trim()||uncertain.test(original)||/\d[,，]\d/.test(original))return {};
    const parts=scope(original,kind);
    const text=parts.join('，');
    const result={};
    function add(fields,token){
      if(candidates!==undefined&&!Object.entries(fields).every(([key,value])=>{
        const row=own(candidates,key),evidence=own(row,'evidence');
        return own(row,'value')===value&&typeof evidence==='string'&&story.includes(evidence)&&normalize(evidence).includes(token);
      }))return;
      Object.assign(result,fields);
    }
    const q=quantity(parts,kind);
    // 同一句里可能同时有进口原料和出口成品，避免拿另一端的成品数量和交期填采购单。
    if(kind==='import'&&/出口/.test(text)&&!q?.item)return {};
    if(kind==='export'&&/进口|采购/.test(text)&&!/客户|买方|买家|出口/.test(text))return {};
    if(q)add({qty:q.qty,unit:q.unit},q.token);
    const due=delivery(parts,text);
    if(due)add({deadline:due[1]},due[0]);
    if(kind==='import')purchase(parts,q,add);
    else{
      const quote=q&&price(parts,text,q.unit);
      if(quote)add(quote.fields,quote.token);
      advance(parts,add);
    }
    return result;
  }
  return {suggest};
});
