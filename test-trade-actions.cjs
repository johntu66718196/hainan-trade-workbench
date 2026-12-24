'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const {turn}=require('./import-offers-trial.js');

test('补询只确认收件方，不重做加急试算，不因聊天改金额',()=>{
  const raw=Object.freeze({});
  const rush=Object.freeze({kind:'expedite',side:'B',fee:'1000',days:'20'});
  const result=turn(raw,'那请给乙写一份补询草稿，确认加急费和验收日期。',rush);
  assert.equal(result.next,'letterB');
  assert.equal(result.context,rush);
  assert.doesNotMatch(result.answer,/\d/);
  assert.equal(turn(raw,'请给甲写询价函',rush).next,'letterA');
  for(const question of ['先别给乙写补询','乙加急会贵多少？','还要补询谁？','给甲乙各写补询']){
    assert.equal(turn(raw,question,rush).next,undefined,question);
  }
  const clarify=turn(raw,'请给供应商写一封询价信。',rush);
  assert.match(clarify.answer,/甲.*乙/);
  const picked=turn(raw,'给甲吧',clarify.context);
  assert.equal(picked.next,'letterA');
  assert.equal(picked.context,rush);
  assert.equal(turn(raw,'给甲吧').next,undefined);
});

test('单号、工具实例、回款快照、编辑中的表单都须仍匹配',()=>{
  let latest={ok:true,record:{currency:'EUR',total:'12000',ref:'',basis:'acceptance',
    date:'2027-03-20',days:'45',asOf:'2027-05-10',advance:'2400',later:'3000'}};
  const context=vm.createContext({HainanExportAssistant:{},HainanReceivable:require('./export-receivable.js'),
    HainanReceivableStore:{read(id){assert.equal(id,'T');return latest;}},addEventListener(){}});
  vm.runInContext(readFileSync(require.resolve('./export-quote-context.js'),'utf8'),context);
  const api=context.HainanExportDecision;
  let calls=0,editing=null;
  const sheet=()=>api.bindReceivable('T',()=>editing,()=>{calls++;return true;});
  const ask=()=>{
    let button;
    const text=api.reply('尾款逾期了，还有多少钱没收？',{flow:'export',orderId:'T'},[],op=>{button=op;});
    assert.match(text,/6,600/);
    return button;
  };
  api.bindReceivable('U',()=>null,()=>assert.fail('不能切到别单'));
  assert.equal(ask(),undefined);
  const unbind=sheet();
  const old=ask();
  const clear=sheet();
  unbind();
  assert.equal(old.open(),false);
  const changed=ask();
  latest={...latest,record:{...latest.record,ref:'CHANGED'}};
  assert.equal(changed.open(),false);
  const stale=ask();
  editing={...latest,local:true};
  assert.equal(ask(),undefined);
  assert.equal(stale.open(),false);
  editing=null;
  assert.equal(ask().open(),true);
  const left=ask();
  clear();
  assert.equal(left.open(),false);
  assert.equal(calls,1);
});
