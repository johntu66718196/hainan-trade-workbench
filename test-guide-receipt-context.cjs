'use strict';
// 只检查专业台交给公开资料问答的脱敏标记。测试替身不建立网络连接。
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const calc=require('./engine.js');
const guide=require('./guide.js');
let adapter;
const sandbox={
  HainanCalc:calc,HainanGuide:guide,
  document:{addEventListener(){},querySelectorAll(){return [];}},
  HainanCompanion:{
    register(scene,value){assert.equal(scene,'desk');adapter=value;},
    setOrderProvider(){}
  }
};
sandbox.window=sandbox;
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'guide-ui.js'),'utf8'),sandbox);
const testNo='FICTIONAL-ID-T033';
const fixtures=[
  ['无回执及内容','none','',false,false],
  ['旧号尚在但已改尚无','none',testNo,false,false],
  ['已提交等待','submitted',testNo,false,false],
  ['已收尚无内容','confirmed','',false,true],
  ['已收但仅有占位文字','confirmed','待核实',false,true],
  ['回执自述齐全','confirmed',testNo,true,false],
  ['旧备注位置','confirmed','',true,false,{receiptNote:testNo}],
  ['已收有备案冲突','confirmed',testNo+'，本批未备案',true,true],
  ['已收但比例未达到','confirmed',testNo,true,true,{sale:'1000000'}]
];
async function run(){
  const errors=[];
  for(const [label,receipt,receiptProof,recorded,conflict,extra] of fixtures){
    const o={id:'QA033',product:'烘焙咖啡',company:'测试单位甲乙',businessDate:'2026-12-10',
      sale:'2000000',quantity:'100',receipt,receiptProof,
      checks:{salesFlow:'mainland',enterprise:'yes',filing:'yes',process:'yes',exclusions:'yes',importRegime:'bonded'},
      measures:{quota:'clear',remedy:'clear',suspension:'clear',additional:'clear'},
      materials:[{kind:'import',name:'咖啡豆',amount:'800000',rate:'5'},{kind:'domestic',name:'包装',amount:'100000',taxBasis:'net'}],
      ...extra};
    const tax=calc.calculate(o).tax;
    assert.equal(tax.receiptRecorded,recorded,label);
    let packet;
    sandbox.HainanGuideUI.connectDesk({active:()=>o,byId:()=>null,
      request:async(kind,data)=>{assert.equal(kind,'assist');packet=data;return {answer:'仅测试'};}});
    await adapter.ask('咖啡豆一般需要哪些植物检疫材料？',{context:{page:'calc',product:o.product},signal:new AbortController().signal});
    assert.ok(packet,label+' 没有走公开资料适配器');
    assert.ok(!JSON.stringify(packet).includes(testNo)&&!JSON.stringify(packet).includes(o.company),'凭证和企业原文不得进入公开资料包');
    const pending=packet.context.evidence.includes('batch_receipt_pending');
    const risk=packet.context.conflicts.includes('receipt_conflict');
    if(pending===recorded||risk!==conflict)errors.push({label,recorded,pending,risk,expectedConflict:conflict});
    if((o.receiptNote||o.receiptProof)===testNo&&!sandbox.HainanGuideUI.publicIssue(o,[testNo])){
      errors.push({label,privateReferenceDetected:false});
    }
  }
  assert.deepEqual(errors,[]);
  console.log('专业台公开资料包与回执状态一致，'+fixtures.length+' 组通过，未发请求。');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
