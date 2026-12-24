'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {answer,assess,summary,letter}=require('./export-receivable.js');

const original=Object.freeze({currency:'EUR',total:'12000',ref:'TX-027-019',basis:'acceptance',
  date:'2027-03-20',days:'45',asOf:'2027-05-10',advance:'2400',later:'3000'});
const follow='2027年5月12日，这笔新款还没计入累计实收，又到账6,600欧元，现在还欠多少？';
const ask=(q,record=original,local=false)=>answer(q,()=>({ok:true,record,local}));
const edit=(old,value)=>follow.replace(old,value);
function clarify(q,reason){
  const reply=ask(q);
  assert.match(reply.split('。').find(part=>/[？?]/.test(part))||'',reason,q+' / '+reply);
  assert.equal((reply.match(/[？?]/g)||[]).length,1,q+' / '+reply);
  assert.doesNotMatch(reply,/新余额|试算|其他实收累计 EUR|结清了/,q+' / '+reply);
}

test('T 原话两问，独立重算而原单、下轮答复和两种正文均不动',()=>{
  const before=ask('尾款逾期了，还有多少钱没收？');
  const drafts=['zh','en'].map(lang=>letter(original,lang));
  assert.match(before,/2027-05-10.*EUR 6,600\.00.*逾期 6 天/);
  let reads=0;
  const reply=answer(follow,()=>{reads++;return {ok:true,record:original};});
  assert.equal(reads,1);
  for(const part of ['最近保存','2027-05-10','EUR 6,600.00','试算','2027-05-12','余额 EUR 0.00',
    '其他实收累计 EUR 9,600.00','原单未改','与客户核对尾款','实际到账']){
    assert.ok(reply.includes(part),part+' / '+reply);
  }
  assert.doesNotMatch(reply,/是否已经包含|[？?]|逾期 8 天|已保存新|已核验|TX-027/);
  assert.equal(ask(follow),reply);
  assert.deepEqual(['zh','en'].map(lang=>letter(original,lang)),drafts);
  assert.equal(ask('尾款逾期了，还有多少钱没收？'),before);
  assert.equal(assess(original).balance,'6600.00');
  assert.equal(original.later,'3000');
  assert.equal(original.asOf,'2027-05-10');
});

test('已计入和状态不明都不重复扣，保留原来短问',()=>{
  assert.match(ask('又收到3000，尾款还欠多少？'),/6,600\.00.*是否已经包含/);
  clarify('又到账6600欧元',/是否已经包含/);
  for(const text of ['已计入累计实收','已经计入累计实收','已包含在累计实收里']){
    const reply=ask(edit('还没计入累计实收',text));
    assert.match(reply,/2027-05-10.*6,600\.00/);
    assert.match(reply,/不再|不重复/);
    assert.doesNotMatch(reply,/新余额|9,600|是否已经包含/);
  }
  for(const text of ['','不知道是否计入累计实收','不确定还没计入累计实收','可能已经计入累计实收',
    '有没有计入累计实收','还没计入累计实收但又说已经计入累计实收','还没计入利息',
    '还没计入累计实收？','已经计入累计实收了吗','尚未计入累计实收吗']){
    clarify(edit('还没计入累计实收',text),/累计实收|是否计入/);
  }
});

test('单笔、同日、同币种可精确到分，未保存页和异单都只读当前值',()=>{
  const partial='2027-05-10，又收到 EUR 2,599.99，这笔还未计入累计实收，尾款还欠多少？';
  assert.match(ask(partial),/余额 EUR 4,000\.01.*其他实收累计 EUR 5,599\.99/);
  const local=Object.freeze({...original,later:'3500'});
  const trial=ask(partial,local,true);
  assert.match(trial,/尚未保存.*EUR 6,100\.00.*余额 EUR 3,500\.01.*其他实收累计 EUR 6,099\.99/);
  assert.equal(local.later,'3500');
  const over=ask('2027/05/12，6600.01欧元已到账，这笔新款尚未计入累计实收，现在还欠多少？');
  assert.match(over,/多收 EUR 0\.01.*其他实收累计 EUR 9,600\.01/);
  assert.doesNotMatch(over,/逾期|银行已确认/);
  assert.match(ask(partial,{...original,total:'20000'}),/余额 EUR 12,000\.01/);
  assert.equal(summary(original).includes('6,600.00'),true);
});

test('只换问法仍按同一笔到账试算，其他说明不作为到账事实',()=>{
  for(const ending of ['现在的余额是多少？','请问尾款还剩多少钱没收？','余额是多少？','余额还有多少？']){
    const q='2027-05-12，已到账2,000欧元，这笔新款还没计入累计实收，'+ending;
    assert.match(ask(q),/余额 EUR 4,600\.00.*其他实收累计 EUR 5,000\.00/);
  }
  for(const prefix of ['如果又到账','还没实际到账','预计收到']){
    clarify(prefix+'6600欧元，这笔新款还没计入累计实收，还欠多少？',/实际到账/);
  }
});

test('日期须完整、有效、唯一且不早于原核对日',()=>{
  for(const date of ['','昨天','5月12日','2027-02-29','2027年2月30日','2027-05-09','2027-05-11至2027-05-12']){
    clarify(edit('2027年5月12日',date),/日期|核对日|哪一天/);
  }
  const leap=ask(edit('2027年5月12日','2028年2月29日'));
  assert.match(leap,/2028-02-29.*余额 EUR 0\.00/);
});

test('不换汇，不把不明确币种和单位当成合同币种',()=>{
  for(const amount of ['6600美元','USD 6600','6,600','CAD 6600','6600日元','USD 6600欧元','6600港币','¥6600']){
    clarify(edit('6,600欧元',amount),/币种|EUR|欧元/);
  }
});

test('多笔、错误金额、数量和重复日期不能拼成一笔新款',()=>{
  for(const amount of ['3000欧元和3600欧元','3000 3600欧元','3,000，600欧元','3,000, 600欧元','6600欧元，扣了5欧元手续费','-6600欧元',
    '0欧元','0.001欧元','6,60欧元','1e3欧元','6.6万欧元','20%','一笔款','1,000,000,000,000欧元']){
    clarify(edit('6,600欧元',amount),/金额|一笔|多少|数额|币种/);
  }
  clarify('2027-05-12，又到账3000未计入累计实收600欧元，尾款还欠多少？',/金额|一笔/);
  const overflow=ask(edit('6,600欧元','1欧元'),{...original,later:'999999999999.99'});
  assert.doesNotMatch(overflow,/新余额|试算后/);
  assert.match(overflow,/累计|金额|核对/);
});

test('假设、承诺、未到账和不属于本单的记录不能扣减',()=>{
  for(const action of ['如果又到账','预计到账','客户说会到账','承诺到账','还没到账','尚未收到','没收到',
    '未确认是否到账','可能到账','又到账约','已汇出','已退回','另外一单又到账','预付比例为','假如收到']){
    clarify(edit('又到账',action),/到账|本单|实际|金额/);
  }
  for(const tail of ['但这笔还没到账','但是银行退回了','只是打算付','这是假设','但不确定是否收到','？','吗']){
    clarify(edit('，现在还欠多少？',tail+'，现在还欠多少？'),/到账|实际|确认/);
  }
});

test('收款方须是我方，明确假设时先确认实际到账',()=>{
  for(const text of ['客户已收到','客户确认收到','客户刚刚到账']){
    clarify(edit('又到账',text),/我方|实际到账/);
  }
  clarify('2027-05-12，未计入累计实收，客户收到6600欧元还欠多少？',/我方|实际到账/);
  clarify('如果又到账6600欧元，尾款还欠多少？',/实际到账/);
  assert.match(ask('2027-05-12，我方收到6600欧元，这笔还没计入累计实收，客户还欠多少？'),/新余额 EUR 0\.00/);
});

test('快照无效、读取异常或没有记录，不能借报价或前次试算补齐',()=>{
  assert.equal(answer('预付20%够周转吗？',()=>assert.fail('不能读取回款')),'');
  assert.equal(answer('又收到两家报价，比较一下',()=>assert.fail('不能读取回款')),'');
  assert.match(ask(follow,null),/还没有.*实收/);
  assert.match(answer(follow,()=>({ok:false,error:'请重读'})),/请重读/);
  assert.doesNotMatch(answer(follow,()=>({ok:'false',record:original})),/试算|新余额/);
  assert.match(answer(follow,()=>{throw Error('PRIVATE');}),/读取|核对/);
  for(const record of [{...original,advance:''},{...original,asOf:'2027-02-29'},{...original,later:'-1'},
    {...original,deposit:'25'},{...original,total:'0'},{}]){
    assert.equal(ask(follow,record),assess(record).error);
  }
});

test('六币种不同金额下与独立分值计算一致，日元拒绝小数',()=>{
  const cases={EUR:'欧元',USD:'美元',GBP:'英镑',CNY:'人民币',HKD:'港元',JPY:'日元'};
  for(const [currency,unit] of Object.entries(cases)){
    const whole=currency==='JPY';
    const row=Object.freeze({...original,currency});
    const show=n=>whole?String(n):(n/100).toFixed(2);
    const factor=whole?1:100;
    for(const n of [1,2,333,2500,6600*factor-1,6600*factor,6600*factor+1]){
      const reply=ask(edit('6,600欧元',show(n)+unit),row).replaceAll(',','');
      const balance=6600*factor-n;
      assert.ok(reply.includes((balance<0?'多收 ':'余额 ')+currency+' '+show(Math.abs(balance))),reply);
      assert.ok(reply.includes('其他实收累计 '+currency+' '+show(3000*factor+n)),reply);
    }
  }
  assert.doesNotMatch(ask(edit('6,600欧元','1.1日元'),{...original,currency:'JPY'}),/新余额|试算后/);
});
