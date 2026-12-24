'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const {suggest}=require('./trade-fact-hints.js');

const F='从德国进口机芯，在海南组装压力表，成品直接出口新加坡。客户要 100 件，20 天内交到裕廊仓，要求我们按每件 120 美元成交。';
const T='从广东采购600只不锈钢球阀成品，不在海南加工，经海南转运出口新加坡，客户还价每只20欧元，要求16天内送到裕廊仓，预付20%，这单能接吗？';
const I='从日本进口6205-2RS密封轴承1200套，送到海口工厂收货区，确认订单后20天内验收。';
const expectF={qty:'100',unit:'件',currency:'USD',price:'120',deadline:'20'};
const expectT={qty:'600',unit:'只',currency:'EUR',price:'20',deadline:'16',deposit:'20'};
const expectI={item:'6205-2RS密封轴承',qty:'1200',unit:'套',place:'海口工厂收货区',deadline:'20'};
const absent=(result,keys,story)=>{
  for(const key of keys)assert.ok(!Object.hasOwn(result,key),story+' → '+JSON.stringify(result));
};

test('原句 F 和 T 只提本单已明确的报价条件，T 的两个 20 含义不同',()=>{
  assert.deepEqual(suggest(F,'export'),expectF);
  assert.deepEqual(suggest(T,'export'),expectT);
  const quote=require('./export-quote.js');
  for(const story of [F,T]){
    const facts=suggest(story,'export');
    assert.deepEqual(quote.evaluate(facts).errors,{});
    assert.equal(quote.evaluate(facts).revenue,null,'外币汇率没有说明');
  }
});

test('采购原句 I、询价和比价分别保持同一规格与验收点，成品去向不覆盖收货地点',()=>{
  const offers=require('./import-offers.js');
  for(const end of ['','只想向供应商补询，暂时还没有报价。','在海南组装成水泵，成品卖到广东。我有两张人民币到仓价，今天想知道哪家划算。']){
    const facts=suggest(I+end,'import');
    assert.deepEqual(facts,expectI);
    assert.deepEqual(offers.evaluate(facts).errors,{});
  }
  assert.deepEqual(suggest('从日本进口6205-2RS密封轴承，数量1200套，收货点为海口工厂收货区，交期20天。','import'),expectI);
});

test('加工前原料和加工后成品分开，缺成品数量不能沿用原料数量',()=>{
  const story='从德国进口100只机芯，海南生产压力表出口新加坡，客户还价每只120美元，买家要求15天内交到裕廊仓。';
  assert.deepEqual(suggest(story,'import'),{qty:'100',unit:'只',item:'机芯'});
  assert.deepEqual(suggest(story,'export'),{deadline:'15'});
  const later='从日本进口密封轴承1200套，在海南组装成水泵，出口100台，客户还价每台120美元。';
  assert.deepEqual(suggest(later,'export'),{qty:'100',unit:'台',currency:'USD',price:'120'});
  assert.deepEqual(suggest(later,'import'),{qty:'1200',unit:'套',item:'密封轴承'});
});

test('同一语法换商品、数字、单位、币种和排列，保留精度，零预付可用',()=>{
  assert.deepEqual(suggest('采购阀门 DN50 共 1,250 台，交至三亚仓库，交期为18个自然日。','import'),
    {item:'阀门 DN50',qty:'1250',unit:'台',place:'三亚仓库',deadline:'18'});
  assert.deepEqual(suggest('进口2.375吨树脂，送到工厂A区，7天内验收。','import'),
    {item:'树脂',qty:'2.375',unit:'吨',place:'工厂A区',deadline:'7'});
  assert.deepEqual(suggest('出口电机20台，客户单价128美元。','export'),{qty:'20',unit:'台',currency:'USD',price:'128'});
  for(const [name,currency] of Object.entries({美元:'USD',英镑:'GBP',港币:'HKD',日元:'JPY',人民币:'CNY',欧元:'EUR'})){
    const price=currency==='JPY'?'360':'36.50';
    for(const text of ['每套'+price+name,'每套 '+currency+' '+price,currency+' '+price+'/套',price+name+'/套']){
      const story='客户要４２套仪表，还价'+text+'，交期10天，预付０％。';
      assert.deepEqual(suggest(story,'export'),{qty:'42',unit:'套',currency,price,deadline:'10',deposit:'0'},story);
    }
  }
});

test('多品种、区间、包装换算与计价单位冲突不会拼凑数量或单价',()=>{
  for(const story of ['客户要泵20台，电机30台，每台120美元','客户要阀门和法兰各100件，每件20美元',
    '买方需要100到200套，每套5欧元','球阀 30 箱，每箱 20 只，客户还价每箱400欧元',
    '本批10台，备件5套，客户单价120美元','客户要100件，另有100件样品，每件10欧元']){
    absent(suggest(story,'export'),['qty','unit','price','currency'],story);
  }
  for(const story of ['客户要600只，每箱400欧元','客户要600只，整批12000欧元','客户要100件，客户还价20美元/套']){
    absent(suggest(story,'export'),['currency','price'],story);
  }
  absent(suggest('进口泵2台和电机3台，送到海口仓','import'),['item','qty','unit'],'多品采购');
  for(const text of ['进口泵和电机，总计100套','进口密封圈、轴承，共100件','客户要100台/套，每台20美元']){
    absent(suggest(text,'import'),['item','qty','unit'],text);
  }
  assert.deepEqual(suggest(F,'import'),{},'成品的出口条件不能直接建议给进口机芯');
  assert.deepEqual(suggest(I,'export'),{},'进口料件的数量不能直接当成出口数量');
});

test('多价、多币和报价角色不清不报单价，不猜汇率、成本、运费、预付比例',()=>{
  for(const text of ['每件120美元或125美元','每件120美元，再报每件135美元','每件120美元，成本100欧元',
    '每件USD 120欧元','每件$120','每件120','每件12.345欧元','每件-2美元','每件0美元',
    '每件约20美元','成本每件80美元','供应商给我每件90美元','我方报价每件130美元',
    '预算每件120美元','每件120美元起','每件120美元到130美元','每件120美元，另一报价每件130',
    '每件120美元，折合CAD 150','每件120美元/箱','采购单价每件120美元','我们给客户每件120美元','每件USD 120万',
    '客户要价每件110美元，销售拟报价130','每件120美元，另一个价格130元','客户单价120美元，按箱计价']){
    absent(suggest('客户要100件，'+text,'export'),['price','currency'],text);
  }
  for(const text of ['目标毛利20%','供应商预付20%','预付给工厂30%','预计预付10%','预付10%或20%',
    '预付20%，另谈预付25%','预付110%','预付20.001%','预付20万元','预付比例待定',
    '预付款20%-30%','客户能预付20%吗？','预付20%起','预付比例20%至30%','预付20%以内','客户不能预付20%']){
    absent(suggest(text,'export'),['deposit'],text);
  }
  assert.deepEqual(suggest('客户要5台，汇率7.10，制造成本70000元，运费5000元，毛利15%。','export'),{qty:'5',unit:'台'});
});

test('历史、假设、否定、估计和型号不当成本单的明确事实',()=>{
  for(const prefix of ['上一单','上个月','去年','假设','如果','若','例如','并非','原来','之前']){
    assert.deepEqual(suggest(prefix+'客户要100件，每件120美元，预付30%，交期15天。','export'),{},prefix);
  }
  for(const text of ['型号6205-2RS，材质304，规格DN50','规格 100件装','每箱20只','单重5公斤','约600件',
    '型号A100件','型号 6205套','100-120件','-100件','1.2345吨','0套','1,20件','1000000000000件']){
    absent(suggest(text,'export'),['qty','unit'],text);
  }
});

test('交期只取明确的交付期限，过港、备货、收款、多个日期与工作日留空',()=>{
  for(const text of ['提货后5天到港','报价有效期10天','签收后30天付尾款','预付后5天备妥','交期约20天',
    '10到15天内交货','20个工作日内验收','交期20天，运输5天','3月5日起算，3月21日交货，交期16天',
    '交期20天还是25天','图纸晚了四天，交期还赶得上吗？','交期100000天','交期1.5天','交期未定',
    '交期20天？','3/5起算，3/21交货，交期16天','交期20天以上','装运到达后10天内验收','到厂20天内验收',
    '客户只给15天内送到，但无法确定。','交期15天，客户还没确认。']){
    for(const kind of ['import','export'])absent(suggest(text,kind),['deadline'],text);
  }
  for(const text of ['送到海口仓还是三亚仓','送到洋浦再转运到海口','送到某仓，交到另一工厂','送到海口仓 联系人手机号13800000000','送至海口仓后转交三亚工厂']){
    absent(suggest(text,'import'),['place'],text);
  }
});

test('可选模型候选仅凭原句中的对应证据缩小范围，不能覆盖或绕过歧义',()=>{
  const money={value:'20',evidence:'每只20欧元'};
  const valid=Object.freeze({price:money,currency:{value:'EUR',evidence:money.evidence},deposit:{value:'20',evidence:'预付20%'}});
  assert.deepEqual(suggest(T,'export',valid),{currency:'EUR',price:'20',deposit:'20'});
  assert.deepEqual(suggest(T,'export',{...valid,price:{value:'20',evidence:'预付20%'},fx:{value:'8',evidence:T}}),{deposit:'20'});
  assert.deepEqual(suggest(T,'export',{...valid,price:{value:'21',evidence:money.evidence},deposit:{value:'20',evidence:'首付20%'}}),{});
  assert.deepEqual(suggest(T+'另一报价每只23美元。','export',{price:money,currency:valid.currency}),{});
  assert.deepEqual(suggest(T,'export',null),{});
  assert.deepEqual(suggest(T,'export',Object.create(valid)),{});
  const batch={qty:{value:'100',evidence:'100 件'},unit:{value:'件',evidence:'100 件'}};
  assert.deepEqual(suggest(F,'export',batch),{qty:'100',unit:'件'});
  assert.deepEqual(suggest(F,'export',{...batch,unit:{value:'箱',evidence:'100 件'}}),{});
  assert.deepEqual(suggest(F,'export',{...batch,qty:{value:'100',evidence:'100件'}}),{});
  assert.deepEqual(suggest(I,'import',{deadline:{value:'20',evidence:'确认订单后20天内验收'}}),{deadline:'20'});
  assert.deepEqual(suggest(I,'import',{deadline:{value:'20',evidence:'20'}}),{});
  const accessor=Object.defineProperty({},'deposit',{get(){throw Error('unexpected getter');}});
  assert.deepEqual(suggest(T,'export',accessor),{});
});

test('CommonJS 与浏览器全局接口一致，不依赖 DOM、存储、网络或上次调用',()=>{
  const fail=()=>assert.fail('unexpected I/O');
  const page=vm.createContext({fetch:fail,XMLHttpRequest:fail,WebSocket:fail,navigator:{sendBeacon:fail},
    localStorage:{getItem:fail,setItem:fail}});
  page.window=page;
  vm.runInContext(readFileSync(__dirname+'/trade-fact-hints.js','utf8'),page);
  const run=page.window.HainanTradeHints.suggest;
  for(const [story,kind,want] of [[F,'export',expectF],[I,'import',expectI],[T,'export',expectT],
    [null,'export',{}],[{story:F},'export',{}],[I,'sale',{}],['','import',{}],['a'.repeat(1201)+F,'export',{}]]){
    const result=run(story,kind);
    assert.deepEqual({...result},want);
    assert.ok(Object.values(result).every(value=>typeof value==='string'));
    result.qty='changed';
    assert.deepEqual({...run(story,kind)},want);
  }
});
