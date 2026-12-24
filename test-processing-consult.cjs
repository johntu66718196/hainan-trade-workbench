'use strict';
const assert=require('node:assert/strict');
require('./engine.js');
require('./batch-money.js');
require('./order-context.js');
require('./voyage-insight.js');
require('./processing-consult.js');
const ask=q=>globalThis.HainanProcessingConsult.answer(q);
const original='新的假设案例，与当前软件服务无关：已备案海南鼓励类加工企业，未办结进口税收缴纳手续的进口料件100万元、境内采购料件100万元、成品内销价格260万元；价值口径均已核实。加工增值率多少？恰好30%是否达标？哪些税免、哪些仍需缴？列公式、政策依据及依赖条件。';
const coffee='如果达到30%，就一定免所有税吗？进口环节增值税如何处理，还要核对什么条件？';
{
  const consult=HainanProcessingConsult;
  const q='请按这单当前加征关税和排除记录判断，能不能直接按免关税报价？还缺什么凭证？';
  const record={id:'a',measures:{additional:'excluded',additionalProof:'TEST-ONLY：假设仅一项加征排除，其他措施未知，非真实凭证'}};
  const self=consult.measureContext(record,'order:a');
  assert.equal(consult.measureContext(record,'order:b'),null);
  assert.equal(consult.measureContext({...record,demo:true},'order:a'),null);
  assert.doesNotMatch(JSON.stringify(self),/TEST-ONLY|order:a|additionalProof/);
  const pending=consult.answer(q,self);
  assert.match(pending.answer,/已记录.*待核/);
  assert.match(pending.answer,/全部.*期限.*凭证/);
  assert.ok(pending.links[0].title.includes('158'));
  const askRecord=(additional,other={})=>consult.answer(q,consult.measureContext({...record,measures:{additional,...other}},'order:a')).answer;
  assert.match(askRecord('applies'),/已标记.*加征关税.*适用/);
  assert.match(askRecord('clear'),/自述.*不涉及加征/);
  assert.match(askRecord('unknown'),/尚未核实/);
  assert.match(askRecord('excluded',{remedy:'applies'}),/贸易救济.*适用/);
  assert.equal(consult.answer('请把本批加征关税改成有排除依据',self),null);
  const teach='仅作教学示例，不讨论本单。假设一批货所有加征关税都已获排除，但同时适用贸易救济措施，可以按免税报价吗？';
  const unrelated='与当前咖啡订单无关，独立假设：另一家企业只排除一项加征关税，其他措施尚未核实。它可以直接按免进口关税报价吗？';
  const other=consult.measureContext({...record,measures:{additional:'applies'}},'order:a');
  for(const question of [teach,unrelated]){
    const reply=consult.answer(question,other);
    assert.doesNotMatch(reply.source+reply.answer,/本单|本票已标记/);
    assert.match(reply.answer,/不能据此按免关税报价|不适用这项优惠/);
  }
  assert.match(consult.answer('这批能按免税报价吗？',other).answer,/本单已标记加征关税/);
  assert.match(consult.answer('这批能按免税报价吗？',self).answer,/待核/);
  assert.equal(consult.answer('这批运费多少钱？',other),null);
  const counter=consult.answer('不改本单，换个假设：成品和所有进口料件都不涉及加征关税、关税配额、贸易救济、中止关税减让，增值率35%，能否据此认定一定免所有税？',other);
  assert.doesNotMatch(counter.answer+counter.source,/本单/);
  assert.match(counter.answer.split('\n')[0],/^不能免所有税.*进口关税.*增值税.*消费税/);
  assert.equal(consult.answer('请把本批加征关税改为已排除',other),null);
  assert.equal(consult.answer(original,self).answer,ask(original).answer);
  assert.equal(consult.answer('新的假设，与本单无关，其他措施未核实，只有一项加征关税排除能直接报价吗？',self)?.answer?.includes('本单已记录'),false);
}
const taxes=r=>{
  assert.match(r.answer,/进口关税/);
  assert.match(r.answer,/进口环节增值税/);
  assert.match(r.answer,/消费税/);
  assert.match(r.answer,/照章/);
  assert.match(r.answer,/鼓励类/);
  assert.match(r.answer,/备案/);
  assert.match(r.answer,/工序/);
  assert.ok(r.links.some(v=>v.title.includes('158')&&v.url.startsWith('https://')));
};
for(const [sale,rate,pass] of [['259.98万','29.99',false],['260万','30',true],['260.02万','30.01',true],['2,599,999','29.99995',false],['2600001','30.00005',true]]){
  const r=ask(original.replace('260万',sale));
  taxes(r);
  assert.ok(r.answer.includes('＝'+rate+'%'),r.answer);
  assert.equal(r.pass,pass);
  assert.match(r.answer,/没有改动本单/);
}
for(const label of ['进口料件','境内采购料件','成品内销价格']){
  const q=original.replace(new RegExp(label+'[0-9]+万元'),label+'待定');
  const r=ask(q);
  assert.match(r.answer,/请补|还缺/);
  assert.equal(r.answer.includes('明确填 0'),label==='境内采购料件');
  assert.match(r.answer,/已识别/);
  if(label!=='境内采购料件')assert.match(r.answer,/境内采购料件不含税到厂价 1,000,000 元/);
  assert.equal(r.pass,undefined);
  assert.doesNotMatch(r.answer,/＝30%/);
}
taxes(ask(coffee));
{
  const consult=HainanProcessingConsult;
  const mixed='这批咖啡烘焙后有一步贴标，会被认成微小加工吗？加工增值达到30%一定免所有税吗？本批只有一项加征关税获排除，其他项还没查，能按免税报价吗？';
  const record=consult.measureContext({id:'3',measures:{additional:'clear'}},'order:3');
  const answer=consult.answer(mixed,record).answer;
  for(const part of ['不能免所有税','消费税','贴标','不能据此一概排除','商务厅','未查清','不能据此按免关税报价'])assert.ok(answer.includes(part),part);
  const policy='上下游累计加工增值达到30%就一定免所有税吗？两家备案企业备齐了台账和转移单，但没经过官方核验，能直接按免税报价吗？';
  const general=consult.reference(policy);
  assert.match(general.answer,/不能免所有税/);
  assert.match(general.answer,/不能.*免税报价/);
  const pending='新的假设，与当前软件服务无关。进口料件100万元，境内采购还没结算，内销价260万元。加工增值率多少？达到30%能免所有税吗？还有一项加征关税已排除，其他不清楚。';
  const supplement='还是刚才那个与软件无关的假设，境内采购补充为100万元，其他不变。加工增值率能到30%吗？还要缴哪些税？';
  const open=ask(pending);
  assert.equal(open.independent,true);
  assert.match(open.answer,/还缺境内/);
  const reply=consult.answer(supplement,record,open.scenario);
  assert.equal(reply.independent,true);
  assert.match(reply.answer,/上一条.*假设/);
  assert.match(reply.answer,/恰好达到30%/);
  assert.match(reply.answer,/照章征收/);
  assert.match(reply.answer,/其他措施|其余措施/);
  assert.doesNotMatch(reply.answer,/本单企业自述/);
  assert.match(ask(supplement).answer,/还缺.*进口.*成交价/);
  assert.match(ask(supplement).answer,/已识别.*1,000,000 元/);
  assert.doesNotMatch(consult.answer(supplement.replace('还是刚才那个','另一个'),record,open.scenario).answer,/恰好达到/);
  for(const prefix of ['不沿用','不要沿用','不用','别用','放弃','脱离','先不讨论','取消']){
    const independent=prefix+'刚才那个与软件无关的假设。只知道境内采购100万元。加工增值率能到30%吗？还要缴哪些税？';
    const answer=consult.answer(independent,record,open.scenario)?.answer||'';
    assert.doesNotMatch(answer,/沿用上一条|恰好达到|2,600,000|未查清其余措施|260 −/);
    assert.match(answer,/还缺.*进口.*成交价/);
    assert.match(answer,/已识别.*1,000,000 元/);
    assert.match(answer,/消费税照章征收/);
  }
  assert.doesNotMatch(consult.answer('继续刚才的假设，但不要沿用上面的数字。境内采购100万元。加工增值率多少？',record,open.scenario)?.answer||'',/沿用上一条|恰好达到/);
  assert.match(ask('企业在海南生产时既有磨制又有贴标，即达30%，可以免什么税？').answer,/仅免征进口关税/);
  assert.equal(consult.answer('把本单境内采购改为100万元',record,open.scenario),null);
  const chain='另一个与当前软件服务无关的假设。A保税进口100万元，境内采购20万元，以160万元转给B，B又在境内采购30万元，最终内销200万元。两家备案企业累计加工增值率多少？没经官方核验，能按免所有税报价吗？';
  for(const transfer of ['160万元','190万元','120万元']){
    const result=ask(chain.replace('160万元',transfer));
    assert.equal(result.independent,true);
    assert.equal(result.scenario,undefined);
    assert.match(result.answer,/33\.33/);
    assert.match(result.answer,/不能.*免税报价/);
    assert.match(result.answer,/照章征收/);
    assert.match(result.answer,/转移价/);
    assert.equal(result.links.some(x=>x.title.includes('5、7')),true);
  }
  assert.match(ask(chain.replace('20万元','50万元')).answer,/11\.11/);
  for(const askMore of ['一线零关税和二线有何区别？未达标要补什么税？','请按2025年第158号公告第5、7条说明。']){
    const combined=ask(chain+askMore);
    assert.equal(combined.independent,true);
    assert.match(combined.answer,/33\.3333%/);
    assert.match(combined.answer,/转移价.*不重复/);
    if(askMore.includes('一线')){
      assert.match(combined.answer,/二线.*补缴/);
      for(const id of ['158号','12号'])assert.ok(combined.links.some(link=>link.title.includes(id)));
    }
  }
  for(const incomplete of ['原料来源未知','含税20万元','20万美元','20万元或30万元','20万元（含160万元转移价）']){
    const result=ask(chain.replace('20万元',incomplete));
    assert.doesNotMatch(result?.answer||'',/33\.33|恰好达到|已超过30%/);
  }
}
const partial=ask('这批加工增值率122.22%，只有一项加征排除，其他措施还不知道，能按免关税报价吗？要核对哪些资料？');
{
  const example='独立假设，进口料件100万元，境内采购料件50万元，其中20万元假设符合海南自产扣除条件，内销价180万元。加工增值率是多少，够30%吗？';
  const result=ask(example);
  assert.match(result.answer,/不扣除.*20%/);
  assert.match(result.answer,/若.*38\.4615%/);
  assert.match(result.answer,/名录.*批次|批次.*名录/);
  assert.match(result.answer,/未核验/);
  assert.equal(result.pass,undefined);
  assert.ok(result.links.some(link=>link.title.includes('34')));
  const invoice='假设进口100万元，境内采购含税565000元、发票税率13%，自产扣除20万元，内销200万元。加工增值率是多少？';
  const checked=ask(invoice);
  assert.match(checked.answer,/565,000.*13%.*500,000/);
  assert.match(checked.answer,/200,000.*300,000/);
  assert.match(checked.answer,/33\.3333%/);
  assert.match(checked.answer,/53\.8461%/);
  assert.match(ask(invoice.replace('扣除20万元','扣除500000元')).answer,/100%/);
  const invalid=ask(invoice.replace('扣除20万元','扣除500001元'));
  assert.match(invalid.answer,/超过.*不含税/);
  assert.doesNotMatch(invalid.answer,/达标|超过30%|53\.84/);
  const both=ask(example+'一线零关税和二线加工增值有什么区别？');
  for(const part of ['20%','38.4615%','一线','二线','补缴'])assert.ok(both.answer.includes(part),part);
  for(const part of ['34号','12号','158号'])assert.ok(both.links.some(link=>link.title.includes(part)));
  for(const basis of ['','发票税率未知','发票税率13%或9%','发票税率110%','发票税率13%，另一张发票税率9%，合计两张','发票税率13%，另有一笔9%税率','发票税率13%/9%']){
    const unknown=ask(invoice.replace('发票税率13%',basis));
    assert.match(unknown.answer,/核实.*税率|补.*税率/);
    assert.doesNotMatch(unknown.answer,/33\.33|53\.84/);
  }
  assert.match(ask(invoice+'能超过30%吗？').answer,/53\.8461%/);
  for(const inactive of ['已撤回自产扣除20万元','未获认定的自产货物20万','自产扣除20万元但本次不扣除']){
    const reply=ask(invoice.replace('自产扣除20万元',inactive));
    assert.match(reply.answer,/33\.3333%/);
    assert.doesNotMatch(reply.answer,/53\.84/);
  }
  assert.doesNotMatch(ask(invoice.replace('含税565000元、发票税率13%','565000元，是否含税未知')).answer,/53\.84|46\.52/);
  assert.equal(ask('请把本单自产扣除改为20万元'),null);
}
assert.match(partial.answer,/不能.*免关税报价/);
for(const part of ['全部','商品','料件','期限','凭证','自述','官方','贸易救济','中止关税减让义务'])assert.ok(partial.answer.includes(part),part);
const further=ask('进口料件涉及配额，加征关税已经获得排除，可以按加工增值免税吗？');
assert.match(further.answer,/关税配额.*不适用/);
const steps=ask('拉丝、编织、缝制后贴标，是否就不符合加工增值要求？');
for(const part of ['仅','不能','工序','商务厅','不适用'])assert.ok(steps.answer.includes(part),part);
assert.equal(ask('请把本批加征关税改成有排除依据'),null);
assert.equal(ask('美国对出口产品加征关税如何计算？'),null);
assert.equal(ask('贴标机进口关税是多少？'),null);
const filing=HainanProcessingConsult.registration('一线零关税享惠主体条件、渠道、时间和资料，与加工增值备案的区别？');
assert.equal(ask('一线零关税享惠主体条件、渠道、时间和资料，与加工增值备案的区别？'),null);
for(const part of ['完整、有效资料后','3个工作日','收到补正资料后5个工作日','每月前15日','营业执照副本','不等于完成加工增值备案'])assert.ok(filing.answer.includes(part),part);
assert.ok(filing.links.some(x=>x.title.includes('40号')));
const perStage=['各部门收到完整有效资料后原则上5个工作日内审核。','需要补正时一次性告知，申报主体3个工作日内补正。','部门收到补正资料后5个工作日内给出意见。'];
assert.equal(filing.reminder(perStage.join('')),'');
assert.equal(filing.reminder(filing.answer),'');
assert.equal(filing.reminder(perStage.slice(0,2).join('')),'部门收到补正资料后5个工作日内作出审核意见。');
assert.match(filing.reminder('部门原则上5个工作日内审核。'),/收到完整、有效资料后/);
assert.match(ask(original.replace('已备案','未备案')).answer,/^备案未完成，不能/);
assert.match(ask(original.replace('已备案','只换包装')).answer,/^若实际仅有微小加工/);
assert.match(ask('加工增值率超过30%，生产中有贴标和研磨一步就不能免税吗？').answer,/不能据此一概排除/);
assert.match(ask('独立试算，进口100万、境内100万、内销260万，增值率？').answer,/＝30%/);
assert.match(ask(original.replace('已备案','未备案')).answer,/不能直接|不能认定|不适用/);
assert.doesNotMatch(ask(original.replace('已备案','未备案')).answer,/实际仅有微小加工/);
for(const fact of ['仅重新包装','只做贴标','只换包装','仅经过简单研磨']){
  const r=ask(original.replace('已备案',fact+'，已备案'));
  assert.match(r.answer,/仅经过.+不适用.+不能据此一概排除.+商务厅/);
}
for(const fact of ['全部已完税','均已缴清进口税','均已办结进口税收缴纳手续']){
  const r=ask(original.replace('未办结进口税收缴纳手续的进口料件100万元','进口料件100万元，'+fact));
  assert.match(r.answer,/已完税.*不能/);
  assert.doesNotMatch(r.answer,/＝30%|比例达标/);
  assert.equal(r.pass,undefined);
}
for(const fact of ['全部未办结进口税收缴纳手续','全部尚未办结进口税收缴纳手续','全部未完成进口税收缴纳手续','均未缴清进口税','并非全部已完税','完税价格已核实','本批进口料件已完税价格待核']){
  const result=HainanCalc.calculate({question:fact}).tax;
  assert.equal(result.risks.some(r=>r.code==='paid'),false,fact);
}
const entityAndTrial=ask(original+'零关税享惠主体如何申请？要多久？补正呢？');
for(const pair of [
  '仓库记录写“全部未办结进口税收缴纳手续”但报关单写“全部已办结进口税收缴纳手续”。',
  '报关单写“全部已办结进口税收缴纳手续”但仓库记录写“全部未办结进口税收缴纳手续”。',
  '仓库记录写“全部已缴清进口税”但报关单写“全部未办结进口税收缴纳手续”。',
  '仓库说并非全部已完税但报关单显示全部已完税。'
]){
  const result=HainanCalc.calculate({question:pair,checks:{importRegime:'bonded'}}).tax;
  assert.equal(result.risks.filter(r=>r.code==='paid'&&r.contradiction).length,1,pair);
}
assert.equal(filing.reminder(perStage.join('').replaceAll('5个','五个').replaceAll('3个','三个')),'');
assert.equal(filing.reminder(perStage[0]+'补正限3个工作日，部门收到补正资料后5个工作日内给意见。'),'');
for(const word of ['＝30%','单一窗口','收到完整、有效资料','补正资料后5个工作日'])assert.ok(entityAndTrial.answer.includes(word),word);
assert.ok(entityAndTrial.links.some(link=>link.title.includes('40号')));
assert.match(ask(original.replace('已备案','只换包装，已备案')).answer,/不适用/);
for(const raw of ['一线零关税和二线加工增值有何不同？不足30%怎么办？何时生效？','从海外零关税进口，内销未达到30%时要补缴什么？']){
  const r=ask(raw);
  taxes(r);
  for(const part of ['征税商品目录','补缴','2025年12月18日','一线','二线'])assert.ok(r.answer.includes(part),part);
  assert.ok(r.links.some(v=>v.title.includes('12号')));
}
for(const q of ['请把本单境内采购改成100万元','毛利率达到30%，交哪些税？','关税税率30%，进口增值税怎么算？','假设本批只把售价改为260万元，结果如何？','本批进口100万、境内采购100万、内销260万，帮我填。','出口退税如何申报？'])assert.equal(ask(q),null,q);
console.log('独立假设、精确边界、税种条件、缺金额、未备案、两线补缴和误触保护通过。');
