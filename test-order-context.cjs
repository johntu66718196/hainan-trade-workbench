'use strict';
// “上一页选了什么”：六项条件合在一页后，从收益页回问，答的是那一页记下的全部条件。
const assert=require('node:assert/strict');
globalThis.window=globalThis;
require('./order-context.js');
const {answer}=globalThis.HainanOrderContext;
const fields={
  legal:{label:'海南登记与独立法人',field:'legal',answers:[['yes','是'],['no','不是'],['unknown','不确定']]},
  process:{label:'实际加工超出微小处理',field:'process',answers:[['make','另有生产加工'],['pack','仅简单处理'],['unknown','不确定']]},
  regime:{label:'进口料件的监管状态',field:'regime',answers:[['bonded','保税进口'],['zero','零关税进口'],['paid','已全部缴清'],['unknown','部分已缴或不确定']]}
};
const ask=(q,state)=>answer(q,{state:{story:'进口冻牛肉做牛肉干卖到内地',acceptedStory:'进口冻牛肉做牛肉干卖到内地',orderId:'o1',...state},
  calc:{},trial:()=>({}),judgment:()=>'',fields,conditionsPage:6,compareMode:'mainland'});

const back=ask('我上一页选了什么？',{step:7,legal:'yes',process:'pack',regime:''});
assert.ok(back,'收益页回问上一页有答复');
assert.match(back.text,/海南登记与独立法人“是”/);
assert.match(back.text,/实际加工超出微小处理“仅简单处理”/);
assert.match(back.text,/进口料件的监管状态.*还没/,'没答的项也说出来');

const none=ask('我上一页选了什么？',{step:7,legal:'',process:'',regime:''});
assert.match(none.text,/还没有/);

// 点名某一项时仍只答那一项。
const named=ask('我刚才独立法人选的什么？',{step:7,legal:'no',process:'make',regime:'bonded'});
assert.match(named.text,/海南登记与独立法人.*不是/);
assert.doesNotMatch(named.text,/保税进口/);
// 问“现在”的增值率、够不够 30%、我这批怎么样，都用本单的数字回答，不交给线上模型去猜。
{const calc={rate:79.38,pass:true};
  const ask2=(q)=>answer(q,{state:{story:'进口活性炭原料做滤芯卖到内地',acceptedStory:'进口活性炭原料做滤芯卖到内地',orderId:'o2',step:5,imported:'356789',domestic:'0',sale:'640000'},
    calc,trial:()=>({}),judgment:()=>'',fields,conditionsPage:6,compareMode:'mainland'});
  for(const q of ['现在增值率多少？够 30% 吗？','现在增值率多少？','够 30% 吗？','增值率够 30% 了吗'])
    assert.match(ask2(q)?.text||'',/79\.38%/,q);
  assert.equal(ask2('沉香出口要准备哪些单证？'),null,'别的话题不按本单回答');}
console.log('order context ok');
