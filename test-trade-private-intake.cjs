'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
globalThis.document={addEventListener(){}};
require('./engine.js');require('./guide.js');require('./order-draft.js');require('./draft-ui.js');
require('./story-intake.js');require('./route-handoff.js');require('./voyage-data.js');
const v=globalThis.VoyageData;
const requests=[],data=new Map();
globalThis.localStorage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
globalThis.fetch=async(url,init)=>{
  const body=JSON.parse(init.body);
  requests.push({url,body});
  return {ok:true,json:async()=>({ok:true,mode:'partial',subject:{product:body.product||''},sources:[],summary:'虚构公开资料'})};
};
const publicDescription='我们是河北一家钢结构厂，从海外进口钢材，考虑在海南加工成钢结构，再卖到内地，能免多少关税？';
const original=[
  '从日本进口6205-2RS密封轴承1200套，送到海口工厂收货区，确认订单后20天内验收。',
  '从德国进口机芯，在海南组装压力表，成品直接出口新加坡。客户要 100 件，20 天内交到裕廊仓，要求我们按每件 120 美元成交。',
  '从广东采购600只不锈钢球阀成品，不在海南加工，经海南转运出口新加坡，客户还价每只20欧元，要求16天内送到裕廊仓，预付20%，这单能接吗？'
];
const base=story=>({story,acceptedStory:story,product:globalThis.HainanGuide.intakeProduct(story),flow:'export',orderId:''});
test('完整询单保存在本机，重查和问一般性问题不附带询单',async()=>{
  for(const story of original){
    const s=base(story);
    const count=requests.length;
    await v.start(s);
    await v.start(s,{force:true});
    assert.ok(s.orderId);
    const book=JSON.parse(data.get('hainan_trade_desk_v16'));
    assert.equal(book.orders.find(o=>o.id===s.orderId).voyage.story,story);
    assert.equal(requests.length,count);
    const q='原产地通常怎样确认？';
    assert.deepEqual(v.publicTurn(s,q),{question:q.normalize('NFKC'),orderProduct:''});
    await v.ask({scene:1,state:s,question:q});
    assert.equal(requests.length,count+1);
    assert.equal(requests.at(-1).body.product,'');
    assert.equal(requests.at(-1).body.spec,'');
    s.company='虚构公开企业';
    s.publicSpec='收货点在甲仓，预付20%';
    await v.start(s);
    assert.equal(requests.at(-1).body.company,s.company);
    assert.equal(requests.at(-1).body.scenario,'');
    assert.equal(requests.at(-1).body.spec,'');
  }
});
test('公开资料仍按原描述核查，零件不误判为数量，指定品名规格和原产地可保留',async()=>{
  for(const story of [publicDescription,'从境外进口阀门零件在海南加工成阀门，销往内地。']){
    const s={...base(story),company:'公开甲厂',product:'工业阀门',material:'阀杆',origin:'日本',flow:'mainland'};
    const count=requests.length;
    await v.start(s);
    assert.equal(requests.length,count+1);
    const p=requests.at(-1).body;
    assert.equal(p.scenario,story.normalize('NFKC').replace(/。$/,''));
    assert.equal(p.product,s.product);
    assert.deepEqual(p.originFacts,[{goods:s.material,country:s.origin}]);
  }
});
test('含发货数量、地址或回款的追问不进通用请求，仍可问公开概念',()=>{
  for(const q of ['首付２０％，这单能接吗？','要七百只，还来得及吗？','联系人是虚构甲','送到一号仓要几天？','另加 JPY1000 能报价吗？']){
    assert.equal(v.publicTurn(base(original[0]),q).question,'');
  }
  for(const q of ['什么是原产地？','进口零件如何核对？','预付款是什么意思？']){
    assert.equal(v.publicTurn(base(publicDescription),q).question,q.normalize('NFKC'));
  }
});

const consult='原产地通常怎样确认？';
const saved=s=>JSON.parse(data.get('hainan_trade_desk_v16')).orders.find(o=>o.id===s.orderId);
async function localOrder(s){
  const before=requests.length;
  await v.start(s);
  await v.start(s,{force:true});
  assert.equal(saved(s).voyage.story,s.story);
  assert.equal(requests.length,before,'首次进入和重查均不得上传询盘');
  assert.deepEqual(v.publicTurn(s,consult),{question:consult.normalize('NFKC'),orderProduct:''});
  await v.ask({scene:1,state:s,question:consult});
  assert.equal(requests.length,before+1);
  const {url,body}=requests.at(-1);
  assert.equal(url,'api/assist');
  assert.deepEqual([body.question,body.product,body.spec],[consult.normalize('NFKC'),'','']);
  assert.equal(body.originFacts,undefined);
}
const bearing='从日本进口6205-2RS密封轴承1200个，交到海口工厂，每个十二元。';
const factory='从德国进口机芯，在海南组装压力表，成品直接出口新加坡。';
for(const story of [
  bearing,'从日本进口6205-2RS密封轴承。','从日本进口密封轴承，交到海口工厂。',
  '在海南组装100个压力表，成品出口新加坡。','从日本进口密封轴承一千二百个，送达海口工厂。',
  factory+'客户要100个，每个120人民币，交到裕廊仓。',factory+'每件十二元。',
  factory+'客户要１００个，每个SGD120，交到裕廊仓。',factory+'每件120元。',factory+'单价为120。',
  factory+'交到裕廊仓。','从国外进口钢带500卷，在海南加工成五金零件，卖到广东。'
])test('完整询盘与普通追问分开处理 · '+story,async()=>{
  await localOrder(base(story));
  assert.equal(v.publicTurn(base(publicDescription),story).question,'');
});

test('带填提取的料件、同单原产地与采购查询不继承公开授权',async()=>{
  const facts=globalThis.HainanStoryIntake.guidedFacts('帮我填表，料件是6205-2RS密封轴承从境外进口，采购1200套。',[]);
  assert.equal(facts.material,'6205-2RS密封轴承');
  const s={...base(facts.story),...facts,origin:'日本'};
  await localOrder(s);
  assert.deepEqual(v.lookupGoods(s,2),{});
  assert.deepEqual(saved(s).draftComposer.originFacts||[],[]);
  assert.equal(saved(s).voyage.material,facts.material);
  assert.equal(saved(s).voyage.origin,'日本');
});

test('同单换原产地、重查、恢复仍保留本机料件，明确填写的企业和公开规格可查',async()=>{
  const s={...base(original[1]),material:'德国机芯',origin:'德国',company:'虚构公开企业',publicSpec:'公开规格甲'};
  for(const origin of ['德国','瑞士','']){
    s.origin=origin;
    await v.start(s,{force:true});
    const {url,body}=requests.at(-1);
    assert.equal(url,'api/draft');
    assert.deepEqual([body.company,body.spec,body.product,body.scenario],[s.company,s.publicSpec,'','']);
    assert.equal(body.originFacts,undefined);
    assert.deepEqual(saved(s).draftComposer.originFacts||[],[]);
    const restored=v.restore({...s});
    assert.equal(restored.material,'德国机芯');
    await v.ask({scene:2,state:restored,question:consult});
    const p=requests.at(-1).body;
    assert.equal(p.product,'');
    assert.equal(p.spec,'企业名称：虚构公开企业；公开规格甲');
  }
});

test('上轮补全的成品不因与本轮简称不同而公开，条件未明时不带旧品名',async()=>{
  const prior='我们生产YQ-60压力表，怎么报关？';
  const facts=globalThis.HainanStoryIntake.guidedFacts('帮我填表，'+original[1],[prior]);
  assert.equal(facts.product,'YQ-60压力表');
  const s={...base(facts.story),...facts};
  await localOrder(s);
  assert.deepEqual(v.lookupGoods(s,1),{});
  await localOrder({...base(original[1]),product:'精密压力表'});
  for(const story of ['','正在修改','进口零件在海南加工后内销']){
    const draft={...s,story,product:'压力表'};
    assert.equal(v.publicTurn(draft,consult).orderProduct,'');
    await v.ask({scene:0,state:draft,question:consult});
    assert.equal(requests.at(-1).body.product,'');
  }
});

test('通用提问不带出空字段、残留型号或已保护的原话，价格和送货点留在本机',async()=>{
  for(const q of ['交到海口工厂要哪些单据？','6205-2RS密封轴承如何归类？','每个十二元合适吗？','客户要一百个，怎么申报？']){
    const s=base(publicDescription),before=requests.length;
    assert.equal(v.publicTurn(s,q).question,'');
    await v.ask({scene:0,state:s,question:q});
    assert.equal(requests.length,before);
  }
  const s={...base(publicDescription),product:'YQ-60压力表',material:'6205-2RS密封轴承',origin:'日本'};
  await v.start(s);
  const p=requests.at(-1).body;
  assert.equal(p.product,'');
  assert.equal(p.spec,'');
  assert.equal(p.originFacts,undefined);
  await v.ask({scene:1,state:s,question:consult});
  assert.equal(requests.at(-1).body.product,'');
  for(const value of ['',undefined,null]){
    assert.deepEqual(v.publicTurn({story:value,acceptedStory:value,product:value},consult),{question:consult.normalize('NFKC'),orderProduct:''});
  }
});
test('正常零件描述、未给具体条件的普通问题、明确的公开规格继续可用',async()=>{
  const story='从境外进口阀门零件，在海南加工成阀门，销往内地。';
  const s={...base(story),publicSpec:'不锈钢阀门',company:'公开甲厂'};
  await v.start(s);
  const p=requests.at(-1).body;
  assert.equal(p.scenario,story.normalize('NFKC').slice(0,-1));
  assert.equal(p.spec,s.publicSpec);
  assert.equal(p.product,'阀门');
  for(const q of ['进口零件如何核对？','如何确认原产地？','预付款是什么意思？','单价是什么意思？','HS编码84821000怎么查？']){
    assert.deepEqual(v.publicTurn(s,q),{question:q.normalize('NFKC'),orderProduct:'阀门'});
  }
});

test('实际采购有独立公开规格，自己写入的规格可用，自动派生的型号不随请求带出',async()=>{
  const s={...base(bearing),company:'虚构公开企业',publicSpec:'DN50 不锈钢阀门'};
  await v.start(s,{force:true});
  const {body}=requests.at(-1);
  assert.deepEqual([body.company,body.spec,body.product,body.scenario],[s.company,s.publicSpec,'','']);
  s.publicSpec='客户要100个，型号YQ-60';
  await v.start(s,{force:true});
  assert.equal(requests.at(-1).body.spec,'');
  s.publicSpec='6205-2RS密封轴承';
  await v.start(s,{force:true});
  assert.equal(requests.at(-1).body.spec,'');
  for(const spec of ['6205-2rs bearing','Bearing 6205‑2RS','轴承6205 2RS']){
    s.publicSpec=spec;
    await v.start(s,{force:true});
    assert.equal(requests.at(-1).body.spec,'',spec);
  }
});
test('普通零件提问不把零件当金额，不把“单价”概念当成估价',()=>{
  for(const q of ['每个零件的原产地如何确认？','单价和总价一样吗？','进口零件需要备案吗？']){
    assert.equal(v.publicTurn(base(publicDescription),q).question,q.normalize('NFKC'));
  }
});
test('型号分隔符的常用排版形式仍保留在本机',async()=>{
  await localOrder(base('从德国进口机芯，在海南组装YQ‑60压力表，直接出口新加坡。'));
});
test('事实模块晚于数据层加载时，后续询盘沿用已经识别的事实',()=>{
  const fs=require('node:fs'),vm=require('node:vm');
  const page=vm.createContext({HainanDraftUI:globalThis.HainanDraftUI,HainanOrderStorage:{read:()=>({book:{orders:[]}})}});
  vm.runInContext(fs.readFileSync(__dirname+'/voyage-data.js','utf8'),page);
  const story='进口电缆，卸在海口东区。';
  // 模拟建议模块日后支持的新地点写法，确保数据层不依赖另一份写法清单。
  page.HainanTradeHints={suggest:(text,kind)=>kind==='import'&&text.includes('海口东区')?{place:'海口东区'}:{}};
  assert.equal(page.VoyageData.publicTurn({story,product:'电缆'},consult).orderProduct,'');
});

test('写回前可识别被裁成公开概述的询盘，不阻止原文、本机稿和公开业务',()=>{
  const excerpt=factory.replace(/。$/,'');
  for(const source of [original[1],factory+'客户要一百个，交到裕廊仓。',factory+'交到裕廊仓。','帮我填表，'+factory+'客户要100件吗？']){
    assert.equal(v.wouldExposeOpening(source,excerpt),true);
    assert.equal(v.wouldExposeOpening(source,source),false);
    assert.equal(v.wouldExposeOpening(source,undefined),false);
  }
  assert.equal(v.wouldExposeOpening(original[0],'从日本进口6205-2RS密封轴承1200套'),false);
  assert.equal(v.wouldExposeOpening(publicDescription,'从海外进口钢材，在海南加工成钢结构，再卖到内地'),false);
  assert.equal(v.wouldExposeOpening('进口阀门零件，销往内地。','进口阀门零件，销往内地'),false);
});
test('同单编辑时即使已清空两个描述字段，也不从保存的订单回填私人品名',async()=>{
  const s={...base(original[1]),material:'机芯',origin:'德国'};
  await v.start(s);
  const editing={...s,story:'',acceptedStory:''};
  assert.equal(v.publicTurn(editing,consult).orderProduct,'');
  await v.ask({scene:0,state:editing,question:consult});
  assert.equal(requests.at(-1).body.product,'');
  assert.equal(requests.at(-1).body.spec,'');
  const independent=base(publicDescription);
  independent.product='钢结构';
  assert.equal(v.publicTurn(independent,consult).orderProduct,'钢结构');
  assert.deepEqual([...data.keys()],['hainan_trade_desk_v16']);
});
