'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {proposal}=require('./trade-step-fill.js');
const purchasing=require('./import-offers-store.js');
const selling=require('./export-quote-store.js');
const facts={item:'轴承',place:'厂区',qty:'1200',unit:'套',price:'20',currency:'EUR',
  deadline:'20',deposit:'20',fx:'8',goods:'70000',common:'5000',rate:'12',advance:'6800'};
test('每步只允许本页有明确依据且从未填过的一组值，清空保留',()=>{
  for(const [page,keys] of Object.entries({batch:['qty','unit'],price:['currency','price'],time:['deadline'],funding:['deposit']})){
    const raw=page==='price'?{unit:'套'}:{};
    const offer=proposal('export',page,facts,raw);
    assert.deepEqual(Object.keys(offer.patch),keys);
    for(const k of keys)for(const v of ['','0','6']){
      assert.equal(proposal('export',page,facts,{...raw,[k]:v}),null);
    }
  }
  assert.equal(proposal('export','price',facts,{unit:'箱'}),null);
  assert.equal(proposal('export','price',facts,{fx:'7.8'}),null);
  assert.equal(proposal('export','batch',facts,{price:'22'}),null);
  assert.equal(proposal('export','price',{...facts,currency:''},{}),null);
  assert.equal(proposal('export','funding',{...facts,deposit:'0'},{}).patch.deposit,'0');
  for(const k of ['cost','currency','offer','routeA','routeB','preview','receivable','terms','result','calendar'])
    assert.equal(proposal('export',k,facts,{}),null);
  assert.deepEqual(proposal('import','batch',facts,{qty:''}).patch,{item:'轴承'});
  assert.deepEqual(proposal('import','goal',facts,{place:''}).patch,{deadline:'20'});
  assert.deepEqual(proposal('import','goal',facts,{}).patch,{place:'厂区',deadline:'20'});
  for(const k of ['price','priceA','termsB','scope','result','useA','letterB'])
    assert.equal(proposal('import',k,facts,{}),null);
});
function fixture(){
  let text=JSON.stringify({orders:[
    {id:'I',voyage:{flow:'mainland',story:'原进口询单'}},
    {id:'T',voyage:{flow:'export',story:'原出口询单'}},
    {id:'other',voyage:{flow:'export',story:'另一单'},exportQuote:{unit:'打',qty:'69'}}
  ],active:'other'});
  let race;
  globalThis.localStorage={
    getItem(key){
      assert.equal(key,'hainan_trade_desk_v16');
      if(race&&!--race.reads){
        const book=JSON.parse(text);
        race.before(book.orders);
        text=JSON.stringify(book);
        race=null;
      }
      return text;
    },
    setItem(key,value){assert.equal(key,'hainan_trade_desk_v16');text=value;}
  };
  return {read:()=>JSON.parse(text).orders,change:before=>{race={before,reads:2};}};
}
test('带入或撤销并发时重读原单，绝不把另一页刚换的描述、数量、汇率或单价改回',()=>{
  for(const [api,index,id,name] of [[purchasing,0,'I','importOffers'],[selling,1,'T','exportQuote']]){
    for(const undo of [false,true])for(const field of ['story','qty','price','unit']){
      const f=fixture();
      const expectedStory=f.read()[index].voyage.story;
      const patch={qty:'1200',unit:'套'};
      const apply=patch=>{const expected=api.read(id).raw;return api.write(id,patch,{expected,expectedQuote:expected,expectedStory});};
      if(undo)assert.equal(apply(patch).ok,true);
      const prior=api.read(id).raw;
      const other=f.read()[2];
      const key=index===0&&field==='price'?'priceA':field;
      const value=field==='story'?'新单':field==='unit'?'箱':'350';
      f.change(rows=>{
        if(field==='story')rows[index].voyage.story=value;
        else rows[index][name]={...prior,[key]:value};
      });
      const result=api.write(id,undo?{qty:'',unit:''}:patch,{expectedStory,expected:prior,expectedQuote:prior});
      assert.equal(result.ok,false,id+' '+field);
      const after=f.read();
      assert.deepEqual(after[2],other);
      assert.deepEqual(after[index][name]||{},field==='story'?prior:{...prior,[key]:value});
      if(field==='story')assert.equal(after[index].voyage.story,value);
    }
  }
});
test('换汇率与撤销价格竞争时不得清空新汇率',()=>{
  const f=fixture();
  const opts={expectedStory:f.read()[1].voyage.story,expectedQuote:{}};
  const values=selling.write('T',{currency:'EUR',price:'20'},opts);
  assert.equal(values.ok,true);
  f.change(rows=>{rows[1].exportQuote.fx='7.80';});
  assert.equal(selling.write('T',{currency:'',price:''},{...opts,expectedQuote:values.raw}).ok,false);
  assert.deepEqual(selling.read('T').raw,{currency:'EUR',price:'20',fx:'7.80'});
});
