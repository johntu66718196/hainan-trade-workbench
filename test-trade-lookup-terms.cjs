'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');

function candidate(goods,visible,edited=false,target=1,page=target){
  const field={value:visible,hasAttribute:name=>edited&&name==='data-lookup-edited'};
  const source=readFileSync(__dirname+'/trade-lookup.js','utf8');
  const tip=source.slice(source.indexOf('  const normalize ='),source.indexOf('  const node ='));
  const document={querySelector:selector=>{
    assert.equal(selector,'#work [data-public="'+(target===2?'material':'product')+'"]');
    return field;
  }};
  return vm.runInNewContext(tip+'\nsuggestion(target)',{page,target,document,context:()=>goods});
}
test('公开资料为空时，查税则不能从页面重新捞取本机询盘',()=>{
  for(const value of ['6205-2RS密封轴承','100个压力表','YQ-60压力表','每个十二元','交到海口工厂']){
    for(const target of [1,2]){
      assert.equal(candidate({},value,false,target),null);
      assert.equal(candidate({},value,true,target),null);
      assert.equal(candidate({name:'阀门'},value,true,target),null);
    }
  }
});
test('正常查询保留同名建议、公开税号和明确清空',()=>{
  assert.equal(candidate({name:'阀门'},'阀门').term,'阀门');
  assert.equal(candidate({name:'阀门',spec:'HS编码 8481'},'阀门').term,'8481');
  assert.equal(candidate({name:'水泵',direction:'export'},'水泵',true).direction,'export');
  assert.equal(candidate({name:'阀杆',direction:'import'},'',false,2,1).term,'阀杆');
  assert.equal(candidate({name:'阀门',hs:'8481'},'',true),null);
  assert.equal(candidate({name:'阀门'},'',false).term,'阀门');
});
