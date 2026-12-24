'use strict';

// 用极小的条件页替身走真实的 mount → perform。每次重绘都创建新按钮。
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('./companion-actions.js'),'utf8');
const choose='把海南登记与独立法人选为是', correct='把海南登记与独立法人选为不是';
const titles={yes:'是',no:'不是',unknown:'不确定'};
const noop=()=>{};

function fixture(initial='no'){
  const state={scope:'order:o1',clicks:0,rows:[],dialog:null};
  const view={identity:'order:o1|journey|6',data:{orderId:'o1'}};
  const controls=()=>state.rows.flatMap(row=>row.buttons);
  const area={querySelector:()=>({addEventListener:noop}),insertBefore:noop,hidden:true};
  const root={closest:()=>state.dialog,parentElement:{id:'journey'},
    querySelector:()=>({querySelector:()=>({after:noop})})};
  const document={
    body:{dataset:{page:'6'}},
    createElement:()=>({firstElementChild:{nextElementSibling:area,addEventListener:noop}}),
    contains:el=>controls().includes(el),
    querySelectorAll:selector=>selector==='[data-condition-row]'?state.rows:controls()
  };
  function question(key,selected,hidden=false,label='海南登记与独立法人'){
    const row={dataset:{conditionRow:key},hidden,querySelectorAll:()=>row.buttons};
    const group={getAttribute:name=>name==='aria-label'?label:null};
    row.buttons=Object.entries(titles).map(([answer,title])=>({
      dataset:{condition:key,answer},textContent:title,pressed:String(answer===selected),
      get isConnected(){return document.contains(this);},
      getAttribute(name){
        if(name==='aria-pressed')return this.pressed;
        if(name==='aria-label')return this.textContent;
        return null;
      },
      hasAttribute(name){return this.getAttribute(name)!=null;},
      getClientRects:()=>hidden?[]:[{}],
      closest(selector){
        if(selector==='[hidden]')return hidden?row:null;
        if(selector==='[data-condition-row]')return row;
        if(selector.includes('[role=group]'))return group;
        return null;
      },
      matches(selector){
        if(selector.includes(':disabled'))return Boolean(this.disabled);
        return selector.includes('[data-condition][data-answer]');
      },
      click(){
        assert.ok(this.isConnected&&!row.hidden&&!this.disabled,'只能点当前可用选项');
        state.clicks++;
        state.redraw(this);
      }
    }));
    return row;
  }
  state.rows=[question('legal',initial)];
  state.redraw=button=>{
    const value=button.pressed==='true'?'':button.dataset.answer;
    state.rows=[question('legal',value,true),question('industry','',false,'鼓励类产业项目')];
  };
  const window={addEventListener:noop};
  vm.runInNewContext(source,{window,document,location:{pathname:'/',search:'?order=o1',hash:''},
    getComputedStyle:()=>({visibility:'visible'})});
  const actions=window.HainanPageActions.mount({root,current:()=>view,scope:()=>state.scope});
  return {state,view,document,question,...actions};
}

const first=fixture();
assert.equal(first.perform(choose),'“是”已选中。');
assert.equal(first.state.clicks,1);
assert.deepEqual(Array.from(first.snapshot(),item=>item.path),Array(3).fill('鼓励类产业项目'),'只列新题的三个答案');
const again=fixture('yes');
assert.equal(again.perform(choose),'“是”已选中。');
assert.equal(again.state.clicks,0,'重复指令不能把答案撤销');
assert.equal(again.perform(correct),'“不是”已选中。');
assert.equal(again.state.clicks,1);
const cancel=fixture('yes');
assert.equal(cancel.perform('取消勾选是'),'“是”未选中。');
const replaced=fixture('yes');
replaced.state.redraw=()=>{replaced.state.rows=[replaced.question('legal','no',true)];};
assert.match(replaced.perform('取消勾选是'),/未接受/,'撤回后出现其他选择不能说已清空');
const last=fixture();
last.state.redraw=()=>{last.state.rows=[last.question('legal','yes',true)];};
assert.equal(last.perform(choose),'“是”已选中。','全部已答，回到清单');
const locked=fixture();
locked.state.rows[0].buttons[0].disabled=true;
assert.match(locked.perform(choose),/不可更改/);
assert.equal(locked.state.clicks,0);
const duplicate=fixture();
duplicate.state.rows.push(duplicate.question('legal','yes',true));
assert.match(duplicate.perform(choose),/未能确认/);
assert.equal(duplicate.state.clicks,0,'同一题出现两次时不应点击');

const failures={
  '页面拒绝，旧按钮即使曾变色也不作数':({row,button})=>{button.pressed='true';row.buttons[0].pressed='false';},
  '只有下一题的同名答案':({state,question})=>{state.rows=[question('industry','yes')];},
  '下一题相同标题和选项不能掩盖原题拒绝':({state,question})=>{
    state.rows=[question('legal','no',true),question('industry','yes')];
  },
  '原题键变化':({row})=>{row.dataset.conditionRow='industry';},
  '原题下只有别题按钮':({row})=>{row.buttons[0].dataset.condition='industry';},
  '同名按钮答案键变化':({row})=>{row.buttons[0].dataset.answer='changed';},
  '按钮文案变化':({row})=>{row.buttons[0].textContent='不是';},
  '原题重复':({state,question})=>{state.rows.push(question('legal','yes',true));},
  '原答案重复':({row})=>{row.buttons.push(row.buttons[0]);},
  '同时选了是和不是':({row})=>{row.buttons[1].pressed='true';},
  '没有选择状态':({row})=>{row.buttons[0].pressed=null;},
  '切换订单':({state})=>{state.scope='order:o2';},
  '当前视图订单变化':({view})=>{view.data.orderId='o2';},
  '切换对话框':({state,document})=>{state.dialog={...document};},
  '视图身份变化':({view})=>{view.identity='order:o1|desk|6';},
  '离开条件页':({document})=>{document.body.dataset.page='7';}
};
for(const [name,change] of Object.entries(failures)){
  const test=fixture(), redraw=test.state.redraw;
  test.state.redraw=button=>{
    redraw(button);
    change({...test,button,row:test.state.rows[0]});
  };
  const answer=test.perform(choose);
  assert.match(answer,/未能确认|未接受|已变化/,name);
  assert.doesNotMatch(answer,/已选中|已操作/,name);
  assert.equal(test.state.clicks,1,name);
}
console.log('条件页选择、重复、更正、撤回、回清单和锁定通过，另核对 '+Object.keys(failures).length+' 种不能报成功的情形。');
