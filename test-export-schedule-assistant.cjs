'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const schedule=require('./export-schedule.js');
const {reply}=require('./export-schedule-questions.js');

// 询单 F。图纸签字、款图齐备、提货和实际装运是不同事实。
const raw=Object.freeze({currency:'USD',fx:'7.10',qty:'100',unit:'件',price:'120',
  goods:'70000',common:'2000',target:'15',deadline:'20',feeA:'3000',daysA:'22',feeB:'5000',daysB:'17'});
const story='原来说 3 月 21 日前交，图纸 3 月 5 日才签。货代说提货后 5 天到，客户改成验收才算交，我还能回 17 天吗？';
const late='图纸晚了四天，交期还赶得上吗？';
const fixed='截止日不变，验收再用两天';
const ship='客户只要求 3 月 21 日前装运';
const calendar='2027年3月5日款图齐备，2027年3月21日前签收';
const ask=(q,history=[],changes={})=>reply(q,Object.freeze({...raw,...changes}),Object.freeze(history));
const pending=(text,pattern)=>{
  assert.match(text,pattern);
  assert.doesNotMatch(text,/方案 [AB] 预计|可用 \d+ 天|提前 \d+ 天|余 \d+ 天|晚 \d+ 天/);
};

test('销售原话保留运输段、未确认的起算条件和新的验收要求',()=>{
  const answer=ask(story);
  pending(answer,/提货.*运输/);
  assert.match(answer,/5 天.*17 天/);
  assert.match(answer,/验收/);
  assert.match(answer,/款.*图|起算/);
  assert.equal(answer.split('？').length,2);
  assert.match(ask('签收后再用两天',[story,'2027年3月5日款图齐备，截止日2027年3月21日']),/2027-03-24 验收，晚 3 天/);
});

test('先问顺延，接上同单晚四天；改按装运不从全程反推',()=>{
  pending(ask(late),/截止.*顺延/);
  assert.match(ask(fixed,[late]),/可用 16 天.*方案 A .*验收.*晚 8 天.*方案 B .*19 天验收.*晚 3 天/);
  assert.match(ask('截止日不变，按签收算',[late]),/可用 16 天.*方案 B .*17 天签收.*晚 1 天/);
  pending(ask(ship,[late,fixed]),/实际装运|装运日/);
  pending(ask(ship),/实际装运|装运日/);
  pending(ask(fixed),/起算|晚了|延误/);
  assert.match(ask('四天',[fixed]),/可用 16 天.*方案 B .*19 天验收.*晚 3 天/);
});

test('顺延同样天数、晚到修正和反问分开处理',()=>{
  assert.match(ask('客户同意顺延四天，按签收算',[late]),/可用 20 天.*方案 B .*提前 3 天/);
  assert.match(ask('不顺延',[late]),/可用 16 天.*签收.*晚 1 天/);
  assert.match(ask('图纸实际晚了三天',[late,fixed]),/可用 17 天.*方案 B .*晚 2 天/);
  for(const q of ['截止日不变吗？','能顺延吗？','客户同意顺延两天','截止日可能不变','客户还没确认是否顺延']){
    pending(ask(q,[late]),/截止|顺延/);
  }
});

test('同单明确剩余天数仍由原助手接，接着问验收时不重复扣延误',()=>{
  const route='可用交期只有16天，哪条路线能按时？';
  assert.equal(ask(route,[late]),null);
  assert.match(ask(fixed,[late,route]),/可用 16 天.*方案 B .*晚 3 天/);
  pending(ask(fixed,[late,'可用交期只有14天，哪条路线能按时？']),/截止日/);
});

test('否定、反问和新日期不会沿用上一轮的承诺',()=>{
  pending(ask('客户没同意顺延',[late,fixed]),/截止日/);
  pending(ask('图纸晚了五天吗？',[late,fixed]),/天/);
  pending(ask('款图大概晚了四五天',[late,fixed]),/天/);
  pending(ask('截止日不变，验收还要两天吗？',[late]),/验收/);
  assert.match(ask('截止日不变，验收要两天，能赶上吗？',[late]),/方案 B .*晚 3 天/);
  assert.match(ask('不同意顺延，验收再用两天',[late]),/可用 16 天.*方案 B .*晚 3 天/);
  pending(ask('客户同意顺延两天',[calendar]),/截止日|交付/);
  pending(ask('B已确认2027年3月17日装运吗？',[calendar]),/装运日/);
  pending(ask('客户只看装运，还能按时交吗？'),/装运日/);
  pending(ask('改成验收，用工作日算',[late,fixed]),/自然日/);
  assert.equal(ask('货代改成只到港，交期还赶得上吗？',[late,fixed]),null);
});

test('未说明验收用时就问，零天有效，已含验收则撤销另加天数',()=>{
  const changed='截止日不变，客户改成验收才算交';
  pending(ask(changed,[late]),/验收/);
  assert.match(ask('两天',[late,changed]),/方案 B .*19 天验收.*晚 3 天/);
  assert.match(ask('验收当天完成',[late,fixed]),/方案 B .*17 天验收.*晚 1 天/);
  assert.match(ask('全程已经含验收了',[late,fixed]),/方案 B .*17 天验收.*晚 1 天/);
  assert.match(ask('改按签收算',[late,fixed]),/方案 B .*17 天签收.*晚 1 天/);
  pending(ask('全程已经含验收了吗？',[late,fixed]),/验收/);
  pending(ask('已经含验收，验收再用两天',[late,fixed]),/验收/);
  pending(ask('客户按装运还是验收算交期？',[late,fixed]),/装运.*签收.*验收/);
});

test('明确日期由共享函数核算，跨轮改变交付节点，装运只用该路线确认日',()=>{
  assert.match(ask(calendar),/可用 16 天.*方案 B .*2027-03-22 签收.*晚 1 天/);
  const next='客户改成验收，签收后再用2天';
  assert.match(ask(next,[calendar]),/方案 B .*2027-03-24 验收.*晚 3 天/);
  const shipment='客户只要求2027年3月21日前装运';
  pending(ask(shipment,[calendar,next]),/装运日/);
  const answer=ask('B 已确认 2027-03-17 装运',[calendar,next,shipment]);
  assert.match(answer,/方案 A .*核实装运日.*方案 B .*2027-03-17 装运.*提前 4 天/);
  assert.doesNotMatch(answer,/2027-03-2[24]|验收/);
  assert.match(ask('B 已确认 2027-03-17',[calendar,shipment]),/方案 B .*2027-03-17 装运.*提前 4 天/);
  pending(ask('B 预计 2027-03-17 备妥',[calendar,shipment]),/装运日/);
  pending(ask('B 已确认 2027-03-17 备妥',[calendar,shipment]),/装运日/);
  pending(ask('B 已取消装运',[calendar,shipment,'B 已确认 2027-03-17 装运']),/装运日/);
});

test('换单换数字，所有正负余量和验收时长仍与共享函数一致',()=>{
  for(const delay of ['0','1','7','13','21'])for(const extension of ['fixed','move']){
    const changed='预付款到账晚了'+delay+'天，交期还赶得上吗？';
    const condition=extension==='fixed'?'截止日不变':'客户同意顺延'+delay+'天';
    for(const acceptDays of ['0','1','6']){
      const order=Object.freeze({...raw,deadline:'18',daysA:'12',daysB:'16'});
      const q=condition+'，验收再用'+acceptDays+'天';
      assert.equal(reply(q,order,[changed]),schedule.describe(order,{point:'acceptance',delay,extension,acceptDays}),changed+q);
    }
  }
});

test('未知、错误与不再适用的日期不套用原交期',()=>{
  pending(ask('图纸晚了四个工作日，交期还赶得上吗？'),/自然日/);
  pending(ask('款图齐备2027-02-29，截止日2027-03-21，能按时签收吗？'),/起算/);
  pending(ask('3月5日款图齐备，3月21日前签收'),/年/);
  pending(ask('2027年3月5日款图还没齐备，2027年3月21日前签收'),/起算/);
  pending(ask('2027年3月5日款图齐备，截止日2027年3月21日还是2027年3月25日？'),/截止日/);
  pending(ask('图纸晚了三天还是四天，截止日不变'),/天/);
  pending(ask('图纸晚了三到四天，截止日不变'),/天/);
  pending(ask('截止日不变，验收再用2.5天',[late]),/验收|整数/);
  pending(ask('图纸晚了四天，截止日不变，按签收算',[],{deadline:''}),/自然日/);
  for(const q of ['只把提货点改到海口，原交期还有效吗？','交货点从裕廊仓改为樟宜验收仓，原来的运费和交期还能用吗？']){
    const answer=ask(q,[late,fixed]);
    pending(answer,/运费|费用/);
    assert.match(answer,/全程/);
  }
});

test('只到港和待核路线不得出签收或验收日；不能跨无关轮次回捞',()=>{
  for(const scopeB of ['partial','unknown']){
    const answer=ask(fixed,[late],{scopeB});
    assert.match(answer,/方案 A .*晚 8 天.*方案 B .*全程天数/);
    assert.doesNotMatch(answer,/方案 B 预计/);
  }
  pending(ask(fixed,[late,'客户还价到这个价能接吗？']),/晚了|起算|延误/);
  pending(ask(fixed,[late,'按签收算','按签收算','按签收算']),/晚了|起算|延误/);
  assert.equal(ask('两天'),null);
});

test('原问原路由，普通交期、报价、预付和出口政策不抢答',()=>{
  for(const q of ['可用交期只有16天，哪条路线能按时？','这单两条路线的交期和毛利都能达标吗？',
    '哪条路线能按期交货？','那 B 呢？','客户按箱还价，每箱400欧元，能接吗？','每箱20只，一共30箱',
    '客户预付20%，我手上有6万元周转，这单能接吗？','客户预付能谈到25%呢？',
    '客户预付20%，验收后45天付尾款，垫资够吗？','出口报关影响交期吗？',
    '什么是装运日？','如何向货代询价？','给货代写一份补询，确认提货点和交期',
    '图纸需要什么格式？','预付款到账了吗？','图纸需要发给客户吗？','报价有效期和交货日有什么区别？','']){
    assert.equal(ask(q,[late]),null,q);
  }
  assert.equal(reply(late,null),null);
});

test('浏览器脚本复用共享核算，未读写客户持久数据或发请求',()=>{
  const fail=()=>assert.fail('unexpected I/O');
  const calls=[];
  const page=vm.createContext({fetch:fail,XMLHttpRequest:fail,WebSocket:fail,navigator:{sendBeacon:fail},
    localStorage:{getItem:fail,setItem:fail},Date:undefined,
    HainanExportSchedule:{...schedule,describe:(order,terms)=>{
      calls.push({...terms});
      return schedule.describe(order,terms);
    }}});
  vm.runInContext(readFileSync(__dirname+'/export-schedule-questions.js','utf8'),page);
  const askLocal=page.HainanScheduleQuestions.reply;
  assert.equal(askLocal(fixed,raw,Object.freeze([late])),ask(fixed,[late]));
  assert.equal(askLocal(calendar,raw),ask(calendar));
  assert.deepEqual(calls,[
    {delay:'4',extension:'fixed',point:'acceptance',acceptDays:'2'},
    {ready:'2027-03-05',due:'2027-03-21',point:'receipt'}
  ]);
});
