'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');

const entry={currency:'EUR',fx:'7.80',qty:'600',unit:'只',price:'20',goods:'72000',common:'2400',target:'12',
  deadline:'16',scopeA:'partial',feeA:'4200',daysA:'14',scopeB:'full',feeB:'6900',daysB:'16',labelB:'内部名称'};
const letter={kind:'customer',lang:'zh',unitStyle:'en',item:'不锈钢球阀',place:'裕廊仓',origin:'',pack:'',
  via:'B',offer:'20',until:'2099-01-02',billing:'unit',perBox:'',boxes:'',basis:'按只计价，送至裕廊仓',
  start:'预付款到账且图纸确认',payment:'预付20%，验收后45天付清'};
const funds={deposit:'20',funds:'60000'};
const easy='已核对资金，查看草稿',normal='已核对本单变化，更新正文';

function element(){
  const listeners=new Map();
  return {
    classList:{toggle(){}},closest:()=>({}),options:[{},{}],focus(){},scrollIntoView(){},
    addEventListener(name,fn,options){
      const list=listeners.get(name)||[];
      list.push({fn,signal:options?.signal});
      listeners.set(name,list);
    },
    async fire(name,detail){
      for(const {fn,signal} of listeners.get(name)||[])if(!signal?.aborted)await fn({detail});
    }
  };
}

// 仅替换表单、剪贴板、内存下载与本机订单簿。按站内顺序执行实际的读取、计算、制稿和复核代码。
function page(facts={},overrides={}){
  let stored={...entry,...facts},panel,blob;
  const copies=[],downloads=[],nodes=new Map();
  const get=id=>{
    if(!nodes.has(id))nodes.set(id,element());
    return nodes.get(id);
  };
  const fields=Object.fromEntries(Object.entries({...letter,...overrides}).map(([key,value])=>[key,{...element(),value}]));
  const form=Object.assign(element(),{elements:fields,querySelector:get,querySelectorAll:()=>[]});
  const block=()=>assert.fail('不得写入本单、调用网络或发送草稿');
  const app=vm.createContext({...element(),AbortController,Blob,
    FormData:class{constructor(node){return Object.entries(node.elements).map(([k,v])=>[k,v.value]);}},
    document:{createElement(tag){
      if(tag==='section')return panel={querySelector:id=>id==='form'?form:get(id.slice(8))};
      assert.equal(tag,'a');
      return {click(){downloads.push(blob);}};
    }},
    navigator:{clipboard:{async writeText(text){copies.push(text);}},sendBeacon:block},
    URL:{createObjectURL(value){blob=value;return 'blob:offline';},revokeObjectURL(){}},setTimeout:fn=>fn(),
    fetch:block,XMLHttpRequest:block,WebSocket:block,
    localStorage:{setItem:block,getItem(key){
      assert.equal(key,'hainan_trade_desk_v16');
      return JSON.stringify({orders:[{id:'one',checks:{salesFlow:'export'},exportQuote:stored},
        {id:'two',checks:{salesFlow:'export'},exportQuote:{...entry,deposit:'25',funds:'9'}}]});
    }}
  });
  for(const name of ['companion-context','export-quote','export-quote-store','export-quote-assistant',
    'export-quote-context','trade-reply-check','trade-correspondence','export-correspondence']){
    vm.runInContext(readFileSync(__dirname+'/'+name+'.js','utf8'),app,{filename:name+'.js'});
  }
  const ui=app.HainanExportCorrespondence.mount({append(){}},'one',block);
  for(const key of Object.keys(fields))assert.ok(panel.innerHTML.includes('name="'+key+'"'),key);
  const set=patch=>{stored={...stored,...patch};};
  const show=()=>ui.show('preview');
  const resume=patch=>{ui.show('');set(patch);show();};
  const click=id=>get(id).fire('click');
  const edit=patch=>{for(const [k,v] of Object.entries(patch))fields[k].value=v;};
  const preview=()=>get('preview').textContent;
  const warning=()=>get('warning').textContent;
  const notify=(patch={},saved=true,orderId='one')=>app.fire('export-quote-change',{orderId,saved,raw:{...stored,...patch},result:{}});
  show();
  const original=preview();
  assert.ok(original);
  return {ui,get,app,original,warning,show,set,resume,click,edit,preview,notify,copies,downloads};
}
async function blocked(p){
  assert.ok(p.get('result').hidden);
  assert.equal(p.preview(),'');
  assert.equal(p.ui.hasPreview(),false);
  await p.click('copy');await p.click('download');
  assert.deepEqual([p.copies,p.downloads],[[],[]]);
}

test('只补资金后只核对首款时点，显式确认前不能取正文，确认后复制和下载逐字相同',async()=>{
  const p=page();
  assert.match(p.original,/EUR 12,000\.00/);
  p.resume(funds);
  assert.equal(p.get('review').textContent,easy);
  assert.equal(p.get('review').hidden,false);
  assert.match(p.warning(),/预付\s*20%.*首款.*先用.*60,000.*2,580.*已含首款.*成本先付.*21,300/);
  assert.doesNotMatch(p.warning(),/币种|单价|数量|交期|另一条|内部名称/);
  await blocked(p);
  await p.click('review');
  assert.equal(p.preview(),p.original);
  assert.ok(p.get('review').hidden);
  await p.click('copy');await p.click('download');
  assert.deepEqual(p.copies,[p.original]);
  assert.equal(p.downloads.length,1);
  assert.equal(await p.downloads[0].text(),p.original);
  assert.doesNotMatch(p.original,/内部|2,580|21,300|60,000|垫资|首款|25%|毛利/);
});

test('仅改一个资金字段时用报出价和选定路线，按箱、整批、英文及零余额都可重核',()=>{
  for(const [facts,input,change,expected] of [
    [{deposit:'20',scopeA:'full'}, {offer:'21'}, {funds:'60000'}, /1,644.*21,300/],
    [{funds:'60000'}, {billing:'box',offer:'400',perBox:'20',boxes:'30',basis:'按箱计价，送仓'}, {deposit:'20.00'}, /2,580.*21,300/],
    [{deposit:'20'}, {billing:'lot',offer:'12000',basis:'按整批计价',lang:'en',payment:'20% advance, balance within 45 days'}, {funds:'62580'}, /正好够.*18,720/],
    [{deposit:'20'}, {}, {funds:'0'}, /62,580.*81,300/],
    [{deposit:'20'}, {}, {funds:'63000.01'}, /余 420\.01.*18,299\.99/],
    [{}, {}, {deposit:'20'}, /需自筹 62,580.*需自筹 81,300/],
    [{}, {payment:'预付0%，到货结清',start:'图纸确认'}, {deposit:'0',funds:'60000'}, /预付\s*0%.*21,300/]
  ]){
    const p=page(facts,input);
    p.resume(change);
    assert.equal(p.get('review').textContent,easy,JSON.stringify(change));
    assert.match(p.warning(),expected);
  }
});

test('付款不明确、比例不同、报价其他项有变、非客户、成本不全都保留原复核',async()=>{
  for(const [facts,input,change] of [
    [{},{},{...funds,deposit:'25'}],[{},{},{funds:'60000'}],[{},{},{...funds,deposit:'101'}],
    [{},{},{...funds,funds:'-1'}],[{fx:''},{},funds],[{common:''},{},funds],[{price:'-1'},{},funds],
    [{},{kind:'carrier',origin:'海口'},funds],
    ...['预付20%或预付25%','不预付20%','预付20%待确认','尾款20%','预付20%，改为25%','20% deposit or 25% deposit'].map(payment=>[{}, {payment}, funds]),
    ...Object.entries({price:'21',qty:'599',feeA:'4800',daysB:'17',target:'14',common:'2500',fx:'7.81',labelB:'改名',scopeB:'unknown'})
      .map(([key,value])=>[{}, {}, {...funds,[key]:value}])
  ]){
    const p=page(facts,input);p.resume(change);
    assert.equal(p.get('review').textContent,normal,JSON.stringify([facts,input,change]));
    await blocked(p);
  }
});

test('改交货点或起算条件优先提示重核全程，改回信、改路线也不能借资金复核放行',async()=>{
  for(const change of [{place:'另一个仓库'},{start:'签约后'},{offer:'22'},{via:'A'},{item:'阀门'},{payment:'预付20%，出厂付清'}]){
    const p=page({scopeA:'full',daysA:'16'});
    p.edit(change);p.resume(funds);
    assert.notEqual(p.get('review').textContent,easy);
    if(change.place||change.start)assert.match(p.warning(),/地点或起算条件/);
    await blocked(p);
  }
});

test('切单事件、未保存、复核点击前本单或正文再变，不能使用旧确认',async()=>{
  const p=page();
  await p.notify(funds,true,'two');
  assert.equal(p.preview(),p.original);
  await p.notify(funds,false);
  assert.match(p.warning(),/未保存/);
  assert.ok(p.get('review').hidden);
  await blocked(p);
  p.set(funds);await p.notify();
  assert.equal(p.get('review').textContent,easy);
  p.set({funds:'63000'});await p.click('review');
  assert.match(p.warning(),/余 420/);
  await blocked(p);
  p.edit({payment:'预付25%，到货付清'});await p.click('review');
  assert.equal(p.get('review').textContent,normal);
  await blocked(p);
});

test('助手试谈25%不改草稿，已确认后再改资金，复制和下载仍需重读',async()=>{
  const p=page(funds);
  const q='客户预付能谈到25%呢？';
  const answer=p.app.HainanExportDecision.reply(q,{orderId:'one',flow:'export'});
  assert.match(answer,/25%/);
  p.show();
  assert.equal(p.preview(),p.original);
  assert.ok(p.get('review').hidden);
  assert.match(p.preview(),/预付20%/);
  assert.doesNotMatch(p.preview(),/25%/);
  p.set({funds:'62000'});await p.click('copy');await blocked(p);
  await p.click('review');
  assert.equal(p.preview(),p.original);
  p.set({deposit:'25'});await p.click('download');await blocked(p);
  assert.equal(p.get('review').textContent,normal);
});

test('付款约定还附有另一种选择或起算条件写了不同首付，不能用资金简化复核代替确认',async()=>{
  for(const input of [{payment:'预付20%，也可以不预付'},{payment:'预付20%，具体比例待确认'},
    {payment:'20% deposit, or no advance'},{start:'收到25%预付且确认图纸'}]){
    const p=page({},input);p.resume(funds);
    assert.equal(p.get('review').textContent,normal,JSON.stringify(input));
    await blocked(p);
  }
});

test('离开复核页后触发旧按钮不能确认，再回来仍须点击',async()=>{
  const p=page();p.resume(funds);
  p.ui.show('');
  await p.click('review');
  p.show();
  assert.equal(p.get('review').textContent,easy);
  await blocked(p);
});
