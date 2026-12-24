// 出口报价只存本机订单根级。每次仅提交这一页实际编辑的栏。
(function (root) {
  'use strict';
  const key='hainan_trade_desk_v16', previous='hainan_trade_desk_v11';
  const quote=typeof module==='object' && module.exports ? require('./export-quote.js') : null;
  const fields=new Set(['currency','fx','qty','unit','price','goods','common','target','deadline',
    'labelA','feeA','daysA','scopeA','labelB','feeB','daysB','scopeB','deposit','funds']);
  const record=value=>value!==null && typeof value==='object' && !Array.isArray(value);
  const fail=error=>({ok:false,raw:{},error});
  const currencyOf=raw=>raw.currency?.trim()||'CNY';
  // 两参数调用只能依赖本页上次读回的币种，不能把重试时读到的新币种当作输入依据。
  const seenCurrency=new Map();
  function success(id,raw) {
    seenCurrency.set(id,currencyOf(raw));
    return {ok:true,raw,error:''};
  }
  const missing='本机找不到这笔测算。请回到原浏览器，在“我的测算”里重新选择。';
  const unreadable='无法读取本机测算记录。请先检查浏览器是否允许本站保存数据。';
  const damaged='本机测算记录格式异常，已保留原记录。请在专业台核对备份。';

  function inputError(raw) {
    for(const [name,value] of Object.entries(raw)){
      if(!fields.has(name)||typeof value!=='string')return '出口报价字段或格式不正确';
      // 下拉框需能原样选中已存值，计算器校验前会去掉首尾空格。
      if(['currency','scopeA','scopeB'].includes(name)&&value!==value.trim())return '请重新选择报价币种或交货范围';
      if(name==='unit'&&value.length>12)return '计量单位最多填 12 个字';
      if((name==='labelA'||name==='labelB')&&value.length>36)return '路线名最多填 36 个字';
    }
    const calculator=quote||root.HainanExportQuote;
    if(!calculator?.evaluate)return '报价计算工具未加载，请刷新页面后重试';
    // 人民币试算会跳过汇率，单独编辑的外币汇率也须按计算器的六位精度核对。
    const checkRate=raw.fx && ['','CNY'].includes((raw.currency||'').trim());
    const values=checkRate ? {...raw,currency:'USD'} : raw;
    return Object.values(calculator.evaluate(values).errors)[0]||'';
  }

  function snapshot(id) {
    if(typeof id!=='string'||!id.trim())return fail('请先在“我的测算”中选择有编号的出口单。');
    // 常规读取会回退到旧版。报价页不能拿旧簿覆盖缺失或损坏的当前簿。
    let text,book;
    try {
      text=root.localStorage.getItem(key);
      if(text===null)return fail(root.localStorage.getItem(previous)===null ? missing :
        '本机只有旧版测算记录。请先在专业台打开这笔测算，再回到报价页。');
    } catch { return fail(unreadable); }
    try { book=JSON.parse(text); } catch { return fail(damaged); }
    if(!Array.isArray(book?.orders)||!book.orders.every(o=>typeof o?.id==='string'&&o.id.trim()))return fail(damaged);
    const matches=book.orders.filter(o=>o.id===id);
    if(!matches.length)return fail(missing);
    if(matches.length!==1)return fail('本机有重复的测算编号，请先在专业台核对这笔业务。');
    const order=matches[0];
    // 旧单可能只在问卷留下去向，专业台已有记录时不可用旧问卷覆盖。
    const recorded=order.checks?.salesFlow;
    const flow=recorded===undefined||recorded==='' ? order.voyage?.flow : recorded;
    if(order.openingDraft||flow!=='export')return fail('这笔测算的销售去向未确认为出口，请回本单核对。');
    const saved=order.exportQuote===undefined ? {} : order.exportQuote;
    if(!record(saved))return fail('本单出口报价格式异常，请先核对原记录。');
    const raw=Object.fromEntries(Object.entries(saved).filter(([name])=>fields.has(name)));
    if(Object.values(raw).some(value=>typeof value!=='string'))return fail('本单出口报价字段格式异常，请先核对原记录。');
    return {ok:true,book,order,raw,text};
  }

  function read(id) {
    const current=snapshot(id);
    return current.ok ? success(id,current.raw) : current;
  }

  function write(id,patch,options) {
    let edits,expected;
    try {
      if(!record(patch)||!Object.keys(patch).length)return fail('请先填写要保存的出口报价字段。');
      edits={...patch};
      expected=options?.expectedCurrency;
      const issue=inputError(edits);
      if(issue)return fail(issue+'，本次修改未保存。');
    } catch { return fail('无法核对出口报价，请检查输入后重试。'); }

    // 保存前若别页已写入，重新定位同一编号并合并。写后如被改价，不自动重放旧值。
    const hasRate=edits.fx!==undefined;
    if(hasRate&&edits.currency===undefined)expected??=seenCurrency.get(id);
    for(let attempt=0;attempt<3;attempt++){
      const current=snapshot(id);
      if(!current.ok)return current;
      const {book,order,text,raw}=current;
      // 一次带入或撤销的是用户看过的一组值，不能与新描述、改过的计价单位或清空记录合并。
      if(options?.expectedStory!==undefined&&(!options.expectedStory||order.voyage?.story!==options.expectedStory||
        !record(options.expectedQuote)||Object.keys({...raw,...options.expectedQuote}).some(k=>raw[k]!==options.expectedQuote[k])))
        return fail('另一页已修改本单，请重新核对描述与报价后再带入。');
      const currency=currencyOf(raw);
      const target=edits.currency===undefined ? currency : currencyOf(edits);
      if(hasRate){
        expected??=currency;
        if(expected!==currency)return fail('本单报价币种已改变，请按当前币种重新核对汇率。');
        if(edits.fx&&target==='CNY')return fail('人民币报价无需填写外币汇率，请核对报价币种。');
        // 兼容首次整组录入。已有报价切币时需先清空旧汇率，再由新币种页面填写。
        if(target!==currency&&Object.keys(raw).length)return fail('请先单独切换报价币种，再核对新汇率。');
      }
      const changes=target!==currency&&!hasRate ? {...edits,fx:''} : edits;
      const matches=values=>Object.keys(changes).every(name=>values[name]===changes[name]);
      const unchanged=matches(raw);
      order.exportQuote={...order.exportQuote,...changes};
      try {
        const next=unchanged ? text : JSON.stringify(book);
        if(root.localStorage.getItem(key)!==text)continue;
        if(unchanged)return success(id,raw);
        root.localStorage.setItem(key,next);
      } catch { return fail('出口报价未能保存。请检查浏览器的存储权限和剩余空间。'); }
      const actual=snapshot(id);
      if(!actual.ok)return actual;
      if(hasRate&&currencyOf(actual.raw)!==target)return fail('保存后报价币种已改变，请重新核对汇率。');
      if(!matches(actual.raw))return fail('保存后本单报价与输入不一致，请核对其他页面的更新后重试。');
      return success(id,actual.raw);
    }
    return fail('其他页面正在更新测算记录，本次修改未保存。请核对最新报价后重试。');
  }

  root.HainanExportStore={read,write};
  if(typeof module==='object'&&module.exports)module.exports=root.HainanExportStore;
})(globalThis);
