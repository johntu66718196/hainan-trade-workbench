'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
globalThis.window=globalThis;
globalThis.document={addEventListener(){}};
globalThis.localStorage={getItem:()=>null,setItem(){assert.fail('生成报告不得写订单');}};
require('./engine.js');require('./guide.js');require('./order-draft.js');require('./draft-ui.js');
const docs=require('./document-quote.js');
require('./voyage-data.js');require('./voyage-insight.js');require('./voyage-report.js');

const base={story:'在海南组装仪表后卖到内地。',flow:'mainland',process:'make',compareMode:'mainland',
  saleBasis:'agreed',sale:'120000',imported:'69600',domestic:'20000',rate:'10',baseline:'100000',extra:'1000',
  quoteCommonCost:'96000',quoteOrdinaryDuty:'6960',quoteReliefCost:'1000'};
const item={...docs.empty('unit'),unitPrice:'120'};
const priced={...item,quantity:'1000',taxBasis:'net'};
const draft=(rows,mode='pending',sale='')=>({sale,quoteModes:JSON.stringify({sale:mode}),lineDrafts:JSON.stringify({sale:rows})});
const yuan=n=>n.toLocaleString('zh-CN')+' 元';
const plain=html=>html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
function context(changes={}){
  const state={...base,...changes},calc=VoyageData.view(state).calc,missing=[];
  for(const key of ['quoteCommonCost','quoteOrdinaryDuty','quoteReliefCost']){
    if(!state[key])missing.push([7,'补成本或税费',key]);
  }
  for(const [page,key] of [[2,'imported'],[3,'domestic'],[4,'sale']]){
    if(!state[key]||calc.quoteIssues.some(issue=>issue.key===key))missing.push([page,'补整批金额',key]);
  }
  return {state,calc,missing,costPage:7,yuan,rate:'33.93%',verdict:'条件待核对'};
}
function render(ctx){
  const before=JSON.stringify(ctx);
  const html=HainanVoyageReport.brief(ctx);
  assert.equal(JSON.stringify(ctx),before,'不得回写单据、金额、判断或待办');
  assert.doesNotMatch(html,/NaN|undefined/);
  return html;
}
function edit(html,page,key){
  const tags=html.match(/<button\b[^>]*>/g)||[];
  assert.deepEqual(tags,['<button type="button" class="next" data-brief-edit="'+page+'" data-target="'+key+'">']);
  return plain(html.match(/<button\b[^>]*>(.*?)<\/button>/s)[1]);
}
const noFeeHint=html=>assert.doesNotMatch(plain(html),/费用请填|填\s*0/);
test('单价已填，首屏点明本批销售数量，沿用内销单据的唯一纠正入口',()=>{
  const ctx=context(draft([item]));
  assert.equal(ctx.calc.quoteIssues[0].key,'sale');
  const html=render(ctx);
  assert.match(plain(html).split('→')[0],/数量与范围/);
  assert.ok(html.indexOf('本批销售数量')<html.indexOf('已成交价'),'缺数量时先指明要补的字段');
  assert.ok(html.indexOf('本批销售数量')>=0&&html.indexOf('本批销售数量')<html.indexOf('<button'));
  assert.equal(edit(html,4,'sale'),'补本批数量 →');
  assert.match(html,/<button [^>]*><strong>补本批数量/);
  noFeeHint(html);
  assert.doesNotMatch(html,/brief-rate|brief-change|report-metrics|17,040|23,000/);
});
test('不依赖报错文案、样单价格、币种或待办排列，数量空白先于汇率和费用',()=>{
  const ctx=context({...draft([{...item,unitPrice:'93.052032',quantity:' ',currency:'EUR'}]),quoteCommonCost:'',saleBasis:'target'});
  ctx.calc.quoteIssues[0].message='明细暂缺一项';
  ctx.missing.unshift([2,'待核','imported']);
  const html=render(ctx);
  assert.match(html,/客户目标价/);
  assert.equal(edit(html,4,'sale'),'补本批数量 →');
  noFeeHint(html);
});
test('多行取首个待核原因，后行空数量不能盖掉前行的汇率或价格',()=>{
  const first=render(context(draft([priced,item])));
  assert.match(plain(first),/第\s*2\s*行/);
  assert.equal(edit(first,4,'sale'),'补本批数量 →');
  for(const [row,reason] of [[{...priced,currency:'USD'},/美元.*汇率/],[{...item,unitPrice:'未定'},/核对单价/]]){
    const html=render(context(draft([row,item])));
    assert.match(plain(html),reason);
    assert.doesNotMatch(edit(html,4,'sale'),/补本批数量/);
    noFeeHint(html);
  }
});
test('旧版按行录入的销售数量保留原入口，不提示新版单据分组',()=>{
  const html=render(context(draft([{price:'8.20',qty:'',vat:'0',rebate:'0'}])));
  assert.equal(edit(html,4,'sale'),'补本批数量 →');
  assert.match(html,/本批销售数量/);
  assert.doesNotMatch(html,/数量与范围/);
});
test('金额、数量、汇率、税价口径和未采用的单据均按当前真实原因提醒',()=>{
  for(const [row,reason] of [
    [{...item,unitPrice:'',quantity:'2'},/核对单价/],
    [{...item,unitPrice:'123.1234567'},/核对单价/],
    [{...item,quantity:'0'},/数量须大于零/],
    [{...priced,currency:'USD',exchange:''},/美元.*汇率/],
    [{...priced,taxBasis:'unknown'},/含税价还是未税价/],
    [{...docs.empty('total'),taxRate:'13'},/本批总价/],
    [priced,/明细已更改/]
  ]){
    const html=render(context(draft([row])));
    assert.match(plain(html),reason);
    assert.doesNotMatch(edit(html,4,'sale'),/补本批数量/);
    noFeeHint(html);
  }
  const unknown=render(context(draft([item],'unknown')));
  assert.match(unknown,/还没定/);
  assert.doesNotMatch(edit(unknown,4,'sale'),/补本批数量/);
});
test('有独立整批价时，未采用的草稿不干扰正常余款，补齐后同样恢复',()=>{
  const normal=render(context());
  for(const state of [draft([item],'draft-total','120000'),draft([item],'total','120000'),draft([priced],'lines','120000')]){
    assert.equal(render(context(state)),normal);
  }
  assert.match(normal,/17,040 元.*23,000 元.*多留 5,960 元/);
  assert.doesNotMatch(normal,/data-brief-edit|补本批数量/);
});
test('单独缺整批售价、成本、关税或享惠费用时仍回报价页，空项与零不同',()=>{
  for(const [key,label] of [['sale','整批不含税售价'],['quoteCommonCost','本批直接成本'],
      ['quoteOrdinaryDuty','普通纳税的基础进口关税'],['quoteReliefCost','享惠另需的费用']]){
    const html=render(context({[key]:''}));
    assert.ok(edit(html,7,key).includes(label));
    assert.ok(plain(html.split('<button')[0]).includes(label));
    assert.doesNotMatch(html,/补本批数量|brief-change/);
    if(key==='sale')noFeeHint(html);
    if(key==='quoteReliefCost')assert.match(html,/17,040 元/);
  }
  const zero=render(context({quoteCommonCost:'0',quoteOrdinaryDuty:'0',quoteReliefCost:'0'}));
  assert.match(zero,/120,000 元/);
  assert.doesNotMatch(zero,/data-brief-edit/);
});
test('另一张单据的数量问题不能给当前售价按钮改名',()=>{
  const ctx=context({sale:'',imported:'',lineDrafts:JSON.stringify({imported:[item]}),quoteModes:'{"imported":"pending"}'});
  assert.equal(ctx.calc.quoteIssues[0].key,'imported');
  const html=render(ctx);
  assert.equal(edit(html,7,'sale'),'补整批不含税售价 →');
  assert.doesNotMatch(html,/补本批数量/);
});
test('异常草稿用该单据已有提示，字面提到数量也不能推断或插入标签及按钮属性',()=>{
  const ctx=context(draft([{...priced,currency:'EUR'}]));
  ctx.calc.quoteIssues[0].message='请补充或核对本批数量。<img src=x onerror="run()">';
  ctx.missing=[[4,'<svg>','sale']];
  const html=render(ctx);
  assert.doesNotMatch(edit(html,4,'sale'),/补本批数量/);
  assert.doesNotMatch(html,/<img|<svg/);
  assert.match(html,/&lt;img/);
  for(const raw of ['{','null','{"sale":"x"}','{"sale":[null]}']){
    ctx.state.lineDrafts=raw;
    ctx.missing=[['4" autofocus onfocus="evil()','<svg>','sale']];
    assert.doesNotMatch(render(ctx),/<img|<svg| autofocus | onfocus="|补本批数量/);
  }
});
