'use strict';
(() => {
const $=s=>document.querySelector(s);
const icons={home:'M3 10l9-7 9 7 M5 9v11h5v-6h4v6h5V9',calc:'M6 3h12v18H6z M9 7h6 M9 11h1 M14 11h1 M9 15h1 M14 15h1',chart:'M3 20h18 M6 16v-5h3v5 M11 16V7h3v9 M16 16V3h3v13',folder:'M3 7V5h7l2 2h9v12H3z',globe:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z M3 12h18 M12 3c5 5 5 13 0 18-5-5-5-13 0-18z',book:'M3 5c4-1 7-1 9 1 2-2 5-2 9-1v14c-4-1-7-1-9 1-2-2-5-2-9-1z M12 6v14',spark:'M12 2l2.2 6.8L21 11l-6.8 2.2L12 20l-2.2-6.8L3 11l6.8-2.2z M20 2v4 M18 4h4',panel:'M3 4h18v16H3z M8 4v16',archive:'M3 4h18v5H3z M5 9v11h14V9 M9 13h6',user:'M12 12a4 4 0 1 0 0-8 4 4 0 1 0 0 8z M5 20c0-7 14-7 14 0',menu:'M3 6h18 M3 12h18 M3 18h18',plus:'M12 4v16 M4 12h16',arrow:'M4 12h15 M14 7l5 5-5 5',up:'M5 17l12-12 M8 5h9v9',x:'M5 5l14 14 M19 5L5 19',pin:'M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0z M14 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0z',box:'M3 7l9-5 9 5-9 5z M3 7v10l9 5 9-5V7 M12 12v10',layers:'M3 7l9-5 9 5-9 5z M3 12l9 5 9-5 M3 17l9 5 9-5',receipt:'M5 3h14v18l-3-2-4 2-4-2-3 2z M8 7h8 M8 11h8 M8 15h5',check:'M4 12l5 5L20 6',shield:'M12 2l8 3v6c0 5-4 8-8 11-4-3-8-6-8-11V5z M8 11l3 3 5-6',sliders:'M3 6h18 M8 3v6 M3 13h18 M16 10v6 M3 20h18 M9 17v5',swap:'M3 7h16l-4-4 M21 17H5l4 4',edit:'M4 16l-1 5 5-1L20 8l-4-4z M13 7l4 4',trash:'M3 6h18 M5 6l1 14h12l1-14 M9 6V3h6v3',clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0z M12 6v6l4 2',download:'M12 3v12 M8 11l4 4 4-4 M4 16v4h16v-4',upload:'M12 16V4 M8 8l4-4 4 4 M4 16v4h16v-4',history:'M3 10a9 9 0 1 1 2 8 M3 4v6h6 M12 7v6l4 2',external:'M14 3h7v7 M21 3l-11 11 M10 5H4v15h15v-6',list:'M4 6h2 M9 6h11 M4 12h2 M9 12h11 M4 18h2 M9 18h11',ship:'M3 14l9-3 9 3-3 6H6z M7 12V5h10v7 M12 5V2',wallet:'M3 6h17v13H3z M15 11h6v4h-6z',note:'M5 3h13v18H5z M8 7h7 M8 11h7 M8 15h5'};
function ico(k){return '<svg class="ico" aria-hidden="true" viewBox="0 0 24 24"><path d="'+(icons[k]||icons.note)+'"/></svg>';}
function hydrate(root=document){root.querySelectorAll('[data-i]').forEach(el=>{el.outerHTML=ico(el.dataset.i);});}
function e(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function cleanUrl(value){try{const u=new URL(value);return ['https:','http:'].includes(u.protocol)?u.href:'';}catch{return '';}}
function link(url,title){const u=cleanUrl(url);return u?'<a class="link" href="'+e(u)+'" target="_blank" rel="noopener noreferrer">'+e(title)+' '+ico('external')+'</a>':'';}
const N={home:['测算摘要','home'],calc:['加工增值测算','calc'],routes:['整批成本比较','chart'],orders:['我的测算','folder'],ai:['产品资料','spark'],policy:['政策依据','book'],world:['新加坡转运与提货','globe']};
const KEY='hainan_trade_desk_v16', PREVIOUS_KEY='hainan_trade_desk_v11', TIME=()=>new Date().toISOString(), uid=()=>globalThis.crypto?.randomUUID?.()||('o-'+Date.now()+'-'+Math.random().toString(36).slice(2,9));
const FMT=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}), n=v=>v===null||v===undefined||!Number.isFinite(Number(v))||v===''?'—':FMT.format(Number(v));
const money=v=>v==null?'待核算':n(v).replace(/^-?/,'$&¥'), rate=v=>v==null?'待核算':Number(v).toFixed(2)+'%';
const compact=v=>v==null?['—','']:Math.abs(v)>=10000?[n(v/10000),'万元']:[n(v),'元'];
const tag=(label,kind='gray')=>'<span class="tag '+kind+'">'+e(label)+'</span>';
function navBtn(view,label){return '<button class="textbtn" data-nav="'+view+'">'+e(label)+' '+ico('arrow')+'</button>';}
function btn(action,label,icon,primary=false){return '<button type="button" class="btn '+(primary?'primary':'')+'" data-act="'+action+'">'+ico(icon)+e(label)+'</button>';}
function date(v){if(!v)return '—';const d=new Date(v);return Number.isNaN(d.getTime())?'—':d.toLocaleDateString('zh-CN');}
function blank(product='',company=''){return {id:uid(),product,company,quantity:'',sale:'',businessDate:new Date().toLocaleDateString('sv-SE'),spec:'',destination:'',constraint:'',question:'',demo:false,updated:TIME(),materials:[],checks:{enterprise:'unknown',filing:'unknown',process:'unknown',exclusions:'unknown'},receipt:'none',route:{compareMode:'',baseLabel:'',useRates:true},options:{},future:{principal:'',days:'',annualRate:'',extraCost:''},tasks:[],history:[]};}
function example(){
 const o=blank('工业机械密封件','海岬精工（虚构）');
 return {...o,id:'v16-example',demo:true,quantity:'1000',sale:'1200000',destination:'宁波',spec:'泵用机械密封件，客户指定主材',question:'同一批密封件交付宁波，在海南加工的整批成本变化多少？',
  materials:[{kind:'import',name:'进口密封组件',amount:'750000',rate:'8',origin:'示例原产地',proof:'虚构税率，仅作计算演示'},{kind:'domestic',name:'境内辅材',amount:'50000'}],
  checks:{enterprise:'yes',filing:'yes',process:'yes',exclusions:'yes',salesFlow:'mainland',importRegime:'bonded'},
  measures:{quota:'clear',remedy:'clear',suspension:'clear',additional:'clear'},
  route:{compareMode:'mainland',baseLabel:'内地现有工厂',useRates:true,baseProcessing:'110000',hProcessing:'118000',baseLogistics:'25000',hLogistics:'37000',baseOther:'5000',hOther:'5000',baseDuty:'60000',hDuty:''}};
}
let persistErr=false,confirmed=null,pendingOrder='';
function confirmBook(raw,book,shown=book.active){
 confirmed={raw,base:JSON.stringify(book),active:book.active,shown};
 persistErr=false;pendingOrder='';
 $('#deskSaveWarning').hidden=true;
}
function pendingSave(message,id){
 persistErr=true;
 if(!pendingOrder)pendingOrder=id;
 const warning=$('#deskSaveWarning');
 warning.querySelector('p').textContent=message+' 本页输入仍保留，请先导出备份。';
 $('#backupPending').hidden=!pendingOrder;
 warning.hidden=false;
 $('#notice').textContent='';
 return false;
}
function historicalMode(route){
 if(route?.compareMode==='mainland'||route?.compareMode==='island')return route.compareMode;
 if(typeof route?.baseLabel!=='string'||!route.baseLabel.trim())return '';
 // Earlier releases described an outside-mainland route and let users rename it.
 // Only infer an island comparison if the baseline explicitly names existing Hainan treatment.
 if(/海南|岛内/.test(route.baseLabel))return /现有|现行|原有|原方式|已在|享惠前|申请前|原待遇|日常/.test(route.baseLabel)?'island':'';
 return 'mainland';
}
function restore(){
 let raw;
 try{raw=localStorage.getItem(KEY);}catch{pendingSave('浏览器未能读取本机测算，请核对存储权限。','');}
 const {book:data,legacy}=HainanOrderStorage.read(KEY,PREVIOUS_KEY);
 if(data.orders.length){
  if(!data.orders.some(o=>o.id===data.active))data.active=data.orders[0].id;
  data.version='1.6';
  if(legacy){
   for(const o of data.orders)if(o.route&&!o.route.compareMode)o.route.compareMode=historicalMode(o.route);
   try{
    if(raw===undefined||raw!==localStorage.getItem(KEY))throw Error();
    HainanOrderStorage.write(KEY,data);
    raw=localStorage.getItem(KEY);
    if(raw!==JSON.stringify(data))throw Error();
   }catch{pendingSave('未能核对旧版本的测算，请刷新后检查。',data.active);}
  }
  if(!persistErr)confirmBook(raw,data);
  return data;
 }
 if(!persistErr)confirmBook(raw,data);
 const init=blank();
 return {active:init.id,orders:[init],version:'1.6'};
}
let st=restore(),view='home',noticeTimer,policies=null;
const linkedOrder=new URL(location.href).searchParams.get('order');
let choosingOrder=linkedOrder!==null && !st.orders.some(o=>o.id===linkedOrder);
const emptyViewOrder=blank();
if(linkedOrder&&!choosingOrder){
 st.active=linkedOrder;
 if(confirmed)confirmed.shown=linkedOrder;
}
window.addEventListener('storage',ev=>{
 if(ev.key!==KEY||persistErr)return;
 // 旧事件可能晚于本页保存才抵达。只读存储当前值，保留这个标签正在看的编号。
 let incoming,raw;
 try{
  raw=localStorage.getItem(KEY);
  if(raw===confirmed?.raw)return;
  incoming=JSON.parse(raw);
  if(!Array.isArray(incoming?.orders)||!incoming.orders.length)throw Error();
  const check=HainanDeskMerge.merge(incoming,incoming,incoming);
  if(!check.ok)throw Error();
 }catch{pendingSave('另一页的测算暂时无法核对，请刷新后检查。',st.active);return;}
 const prior=active(),id=prior.id;
 const query=$('#page [data-cost-query]');
 const draft=query?.value;
 const focus=query&&query===document.activeElement?[query.selectionStart,query.selectionEnd,query.selectionDirection]:null;
 const bounds=draft&&query.getBoundingClientRect();
 const readingDraft=bounds&&bounds.height&&bounds.bottom>0&&bounds.top<innerHeight;
 confirmBook(raw,incoming,id);
 if(incoming.orders.some(o=>o.id===id))incoming.active=id;
 else if(!choosingOrder&&hasOrder())choosingOrder=true;
 st=incoming;
 if(view==='orders'||JSON.stringify(active())!==JSON.stringify(prior)){
   render();
   // 另一个标签改过本单时只带回尚未提交的原话。预览及选择的金额依据必须按新单据复核。
   if(!draft||choosingOrder||active().id!==id)return;
   const input=$('#page [data-cost-query]'),note=$('#page [data-cost-result]');
   if(!input||!note)return;
   input.value=draft;
   note.textContent='另一页已更新本单，原句已保留。请核对路线和最新金额后重新预览。';
   if(focus){
     input.focus({preventScroll:true});
     input.setSelectionRange(...focus);
   }
   if(readingDraft)note.scrollIntoView({block:'nearest',behavior:'instant'});
 }
});
let homeDraft={orderId:null,text:'',mode:'',manual:false};
const homeQueriesThisVisit=new Set();
const projectLookups=new Map();
const decisionRechecks=new Map();
const publicDetailEdits=new Map();
let officialRule={status:'unverified',detail:'正在读取当前规则所依据的官方附件记录。'},policyRead=0,lastPolicyRead=0,policyUnavailable=false;
HainanCalc.setRuleEvidence?.(officialRule);
const active=()=>choosingOrder?emptyViewOrder:st.orders.find(i=>i.id===st.active)||st.orders[0];
const hasOrder=()=>!choosingOrder&&Boolean(active().product||active().company||active().question||active().voyage||active().materials?.length);
const inquiriesPending=new Set();
const byId=id=>st.orders.find(o=>o.id===id);
function saveOrder(o){o.updated=TIME();persist();}
function replaceOrder(o){const i=st.orders.findIndex(v=>v.id===o.id);if(i<0)return;st.orders[i]=o;saveOrder(o);if(st.active===o.id){if(view==='home')updateHomeAnswer(o.id);else render();}}
function beginProduct(product,transfer=''){const o=blank(product);if(transfer)o.guide={product,draft:transfer};st.orders.unshift(o);st.active=o.id;persist();nav('calc');toast('已为新产品另开一笔测算。');}
function startRealDraft(raw='',mode='',destination='calc'){
 const o=blank();o.route.compareMode=mode;o.route.useRates=mode!=='island';o.draftComposer={text:raw,tab:'draft',view:'draft'};st.orders.unshift(o);st.active=o.id;persist();if(destination==='calc')nav('calc');return o;
}
function guideContext(){return {recentAssessments:()=>HainanOrderNavigation.summarizeAssessments(st.orders),scopeOrder:()=>hasOrder()?active().id:'',deskPage:()=>({id:view,title:N[view][0],field:view==='world'?'新加坡':''}),costFigures:()=>({...comparisonFigures(calc()),mode:selectedMode()}),ruleEvidence:()=>officialRule,projectSourceEvent,active,byId,startRealDraft,createProduct:beginProduct,save:saveOrder,commit:replaceOrder,onResearchChange:updateHomeAnswer,calc,sourceCard,request,nav,toast,render,ico};}
function persist(selecting=false){
 const id=st.active;
 try{
  if(!confirmed)return pendingSave('尚未核实原始测算，请刷新核对。',id);
  const raw=localStorage.getItem(KEY);
  // 按链接打开 A 或留在 A 继续填表，不代表要把另一页刚选中的 B 切回 A。
  const keepActive=!selecting&&id===confirmed.shown&&confirmed.active&&id!==confirmed.active;
  let book=keepActive?{...st,active:confirmed.active}:st;
  if(raw!==confirmed.raw){
   if(raw===null)return pendingSave('本机测算簿已变化，请刷新核对。',id);
   const result=HainanDeskMerge.merge(JSON.parse(confirmed.base),JSON.parse(JSON.stringify(book)),JSON.parse(raw));
   if(!result.ok)return pendingSave(result.error,id);
   book=result.book;
  }
  const text=JSON.stringify(book);
  if(localStorage.getItem(KEY)!==raw)return pendingSave('另一页刚刚更新了测算，请核对后重试。',id);
  HainanOrderStorage.write(KEY,book);
  if(localStorage.getItem(KEY)!==text)return pendingSave('刚保存的内容又有变化。请刷新页面，确认最新的数字。',id);
  confirmBook(text,book,id);
  if(book.orders!==st.orders){
   const before=JSON.stringify(active());
   st=book;st.active=id;
   if(view==='orders'||JSON.stringify(active())!==before)refreshMergedOrder();
  }
  return true;
 }catch{return pendingSave('浏览器暂时没能保存。请先记下刚填的内容，再查看这台设备上已保存的记录。',id);}
}
function refreshMergedOrder(){
 const field=document.activeElement,bind=field?.dataset.bind;
 const position=bind&&field.selectionStart;
 render();
 if(!bind)return;
 const restored=document.querySelector('[data-bind="'+CSS.escape(bind)+'"]');
 restored?.focus({preventScroll:true});
 if(restored&&position!=null&&restored.value===field.value)restored.setSelectionRange(position,position);
}
$('#backupPending').addEventListener('click',()=>{
 const order=byId(pendingOrder);
 if(order)exportOrder(order);
});
function toast(msg){if(persistErr)return;$('#notice').textContent=msg;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$('#notice').textContent='',3800);}
function change(){active().updated=TIME();persist();}
function val(path,obj=active()){return path.split('.').reduce((v,k)=>v==null?undefined:v[k],obj);}
function set(path,v,obj=active()){let ptr=obj;const bits=path.split('.');bits.slice(0,-1).forEach(k=>{if(!ptr[k]||typeof ptr[k]!=='object')ptr[k]={};ptr=ptr[k];});ptr[bits[bits.length-1]]=v;}
function field(label,path,opts={}){const id='f-'+path.replaceAll('.','-'),v=val(path)??'';let body;const attr=' id="'+e(id)+'" data-bind="'+e(path)+'" aria-label="'+e(label)+'"';
if(opts.options){body='<select'+attr+'>'+opts.options.map(([k,txt])=>'<option value="'+e(k)+'"'+(k===v?' selected':'')+'>'+e(txt)+'</option>').join('')+'</select>';}
else if(opts.area){body='<textarea'+attr+' placeholder="'+e(opts.placeholder||'')+'">'+e(v)+'</textarea>';}
else {body='<input'+attr+' type="'+(opts.date?'date':'text')+'"'+(opts.num?' inputmode="decimal"':'')+' value="'+e(v)+'" placeholder="'+e(opts.placeholder??(opts.num?'待填写':''))+'" autocomplete="off">';}return '<label class="field '+(opts.full?'full':'')+'"><span>'+e(label)+'</span>'+body+'</label>';}
function chk(text,path){return '<label class="check"><input type="checkbox" data-bind="'+e(path)+'"'+(val(path)===true?' checked':'')+'>'+e(text)+'</label>';}
function panel(title,body,action=''){return '<section class="panel"><div class="panelhead"><h2>'+e(title)+'</h2>'+action+'</div>'+body+'</section>';}
function list(items){return '<dl class="resultlist">'+items.map(([k,v])=>'<div><dt>'+e(k)+'</dt><dd>'+e(v)+'</dd></div>').join('')+'</dl>';}
function head(t,sub){return '<div class="viewtop"><h1 class="pagetitle">'+e(t)+'</h1><p>'+e(sub)+'</p></div>';}
function topOrder(){const o=active();return '<div class="section-head"><div class="titleline"><span class="smallcap">这笔业务</span><h2 class="order-name">'+e(HainanOrderNavigation.displayName(o))+'</h2>'+tag(o.demo?'虚构演示':'本机保存的测算',o.demo?'amber':'green')+'</div>'+navBtn('orders','换一笔测算')+'</div>';}
function calc(){return HainanCalc.calculate(active());}
window.HainanClassroomOrder={...window.HainanClassroomOrder,figures(){
 const o=active();
 if(!hasOrder())return null;
 const t=calc().tax, raw=String(o.sale??'').trim();
 return {materialTotal:t.materialTotal,sale:/^\d+(?:\.\d{1,2})?$/.test(raw)?Number(raw):null,
  rate:t.rate,pass:t.pass,flow:o.checks?.salesFlow,example:!!(o.demo||o.voyage?.exampleDone==='1'),
  samplePrices:Boolean(o.voyage?.exampleKeys),estimated:o.voyage?.saleBasis==='target'};
}};
const comparisonModes={
 mainland:{label:'内地生产 vs 海南加工',baseline:'内地现有工厂',hainan:'海南加工'},
 island:{label:'海南现有订单享惠前后',baseline:'海南现行待遇',hainan:'海南申请享惠'}
};
function selectedMode(o=active()){
 return historicalMode(o.route);
}
function routeNames(o=active()){
 const mode=comparisonModes[selectedMode(o)];
 return {base:o.route?.baseLabel||mode?.baseline||'现行方案',hainan:mode?.hainan||'海南方案'};
}
function switchMode(o,mode){
 if(!Object.hasOwn(comparisonModes,mode)||selectedMode(o)===mode)return;
 const {comparisonInputs={},...previous}=o.route||{};
 const old=selectedMode(o);
 if(old)comparisonInputs[old]=previous;
 const fresh={useRates:mode==='mainland',...(old?{}:previous)};
 o.route={...fresh,...comparisonInputs[mode],compareMode:mode,comparisonInputs};
}
function modeControls(name,current){
 return '<fieldset class="mode-picker"><legend>选择比较对象</legend>'+Object.entries(comparisonModes).map(([key,item])=>
  '<label><input type="radio" name="'+name+'" value="'+key+'" '+(current===key?'checked':'')+'><span>'+e(item.label)+'</span></label>').join('')+'</fieldset>';
}
function hasInfo(o){return Boolean(o.product||o.company||o.orderDraft||o.draftComposer?.text||o.materials?.length||o.sale||o.quantity);}
function comparisonFigures(c){
 const chosen=selectedMode(),r=c.route;
 const conditional=Boolean(chosen&&r.costSaving==null&&r.scenarios?.ifEligible?.costSaving!=null);
 const fig=chosen?(conditional?r.scenarios.ifEligible:r):{};
 const route=active().route||{};
 // Actual comparison requires two sets of explicitly entered incurred costs, including tax.
 const recorded=Boolean(chosen&&!conditional&&!active().demo&&fig.costSaving!=null&&
  !(chosen==='mainland'&&route.useRates)&&['Material','Duty','Processing','Logistics','Other'].every(key=>
   ['base','h'].every(side=>route[side+key]!=null&&route[side+key]!==''&&route.costBasis?.[side+key]==='actual')));
 return {fig,conditional,recorded};
}
function costWarnings(route) {
 if(!selectedMode())return '';
 return (route.costWarnings||[]).map(message=>'<p class="formresult" data-cost-warning>'+e(message)+'</p>').join('');
}
function costSummary(c){
 const r=c.route,chosen=selectedMode(),names=routeNames();
 const {fig:figures,conditional,recorded}=comparisonFigures(c);
 const d=chosen?figures.costSaving:null,p=chosen?figures.costPercent:null;
 const basis=recorded?'按实录':'预计';
 const change=basis+(d==null?'净节省':d<0?'多花':d===0?'成本持平':'净节省');
 const percentTitle=d<0?'综合成本升幅':'综合成本降幅';
 const missing=figures.costMissing||[];
 const sample=chosen&&HainanGuide.exampleDuty(active());
 const state=!chosen?'请选择比较对象':conditional?'条件试算 · 假设本票获准免关税':d==null?'待补成本':sample?'测试试算 · 税款及资格待核':recorded?'两方案均由用户标记已发生':'按当前数据预计';
 return '<section class="cost-outcome '+(d<0?'up':'')+'"><header><span>'+ico('chart')+' 本批成本对比</span>'+tag(state,d==null||conditional||sample?'amber':'green')+'</header>'+
 '<div class="cost-numbers"><div><span>'+change+'</span><strong>'+e(d==null?'—':n(Math.abs(d)))+'<small>元</small></strong></div><div><span>'+percentTitle+'</span><strong>'+e(HainanGuide.costPercentText(d,p))+'<small>%</small></strong></div></div>'+
 '<dl class="cost-totals"><div><dt>'+e(names.base)+'</dt><dd>'+money(chosen?figures.baseCost:null)+'</dd></div><div><dt>'+e(names.hainan)+'</dt><dd>'+money(chosen?figures.hCost:null)+'</dd></div></dl>'+
 (!chosen?'':p==null&&d!=null&&figures.baseCost===0?'<p>现行方案成本为 0 元，降幅无可用分母。</p>':
 d==null&&missing.length?'<p>优先补齐 '+e(missing.slice(0,2).join('、'))+'。</p>':'')+costWarnings(r)+'</section>';
}
function calcPageCosts(c) {
 const routeLink=navBtn('routes','查看或补录整批成本');
 if(!selectedMode()||comparisonFigures(c).fig.costSaving==null){
  return '<div class="calc-cost-brief"><span>整批净节省还需两边的成本。可先查本票关税。</span>'+routeLink+'</div>';
 }
 return costSummary(c)+'<div class="rowbtns batch-links">'+routeLink+'</div>';
}
function scenarioCards(r){
 if(!selectedMode()||!r.scenarios?.ifEligible||(r.hDuty===0&&r.costSaving!=null))return '';
 const show=(title,v)=>{if(!v)return '';
  const d=v.costSaving;
  const text=d==null?'暂缺 '+(v.costMissing||[]).slice(0,2).join('、'):(d<0?'多花 ':d===0?'持平 ':'少花 ')+money(Math.abs(d))+(v.costPercent!=null?'（'+HainanGuide.costPercentText(d,v.costPercent)+'%）':'');
  return '<div><dt>'+e(title)+'</dt><dd>'+e(text)+'</dd></div>';};
 return '<section class="scenario-box"><h3>资格未确认时的条件试算</h3><dl>'+show('若本票获准免进口关税',r.scenarios.ifEligible)+show('按现行税收待遇',r.scenarios.asIs)+'</dl><p>仅改变海南进口关税，其他成本沿用表中金额。不可抵扣税费如受影响，请按该情景调整。</p></section>';
}
const costKeys={'实际料件成本':'Material','进口关税':'Duty','加工成本':'Processing','物流成本':'Logistics','其他实际承担成本及税费':'Other'};
function basisText(route,label,side,amount){
 if(amount==null)return '待补';
 const k=costKeys[label],has=(v)=>v!=null&&v!=='';
 const specific=route[side+k];
 const status=has(specific)?route.costBasis?.[side+k]:null;
 if(k==='Duty'&&side==='base'&&route.useRates&&selectedMode()==='mainland')return '逐料税率测算';
 if(status)return ({actual:'已发生',estimate:'估算',quote:'报价'})[status]||'依据待补';
 if(k==='Duty'&&side==='h'&&!has(specific))return '本票测算';
 if(!has(specific)&&side==='h'&&selectedMode()==='island'&&has(route['base'+k]))return '沿用现行成本';
 if(k==='Material'&&!has(specific))return '按本单料件';
 return '录入 · 依据待补';
}
function costFacts(c){
 const r=c.route;if(!selectedMode())return '<p class="hint">先选择这笔业务的比较对象。</p>';
 const {fig,conditional}=comparisonFigures(c);
 const pairs=Object.entries(fig.costParts||{});
 const knownDelta=fig.knownCostSaving,input=active().route||{};
 const cell=(label,v,side)=>'<td>'+money(v)+'<small>'+e(conditional&&label==='进口关税'&&side==='h'?'假设本票获准':basisText(input,label,side,v))+'</small></td>';
 return '<div class="cost-breakdown" role="region" aria-label="整批成本明细，左右方向键查看不同列" tabindex="0"><table><thead><tr><th scope="col">成本项目</th><th scope="col">'+e(routeNames().base)+'</th><th scope="col">'+e(routeNames().hainan)+'</th><th scope="col">节省额</th></tr></thead><tbody>'+
 pairs.map(([k,v])=>'<tr><th scope="row">'+e(k)+'</th>'+cell(k,v.baseline,'base')+cell(k,v.hainan,'h')+'<td'+(v.difference<0?' class="cost-more"':'')+'>'+money(v.difference)+'</td></tr>').join('')+'</tbody></table></div>'+
 (fig.costSaving==null&&knownDelta!=null?'<p class="hint">已可对照项目的差额为 '+money(knownDelta)+'，其他缺项仍会改变整批结果。</p>':'')+
 (fig.freightThreshold!=null?'<p class="formresult">运费临界差额为 '+money(fig.freightThreshold)+'。海南运费减现行运费低于该值时，海南总成本较低。</p>':'')+
 (fig.costMissing?.length?'<p class="hint">待补 '+e(fig.costMissing.join('、'))+'</p>':'')+
 (conditional?'<p class="hint">表中先假设这批货符合条件，海南方案的进口关税按 0 元算。正式申报前，请确认免税条件并备好单据。</p>':'');
}
function listedOrders(query=''){
 const needle=query.trim().toLowerCase();
 return st.orders.filter(o=>!choosingOrder||o.product||o.company||o.question||o.voyage||o.openingDraft?.story||o.materials?.length)
   .filter(o=>!needle||[o.product,o.company,o.openingDraft?.story,o.orderDraft?.subject?.product,o.voyage?.story].join(' ').toLowerCase().includes(needle))
   .sort((a,b)=>String(b.updated).localeCompare(String(a.updated)));
}
function orderPicker(items,actions=''){
 return '<div class="filterbar"><input id="orderSearch" class="searchinput" aria-label="搜索企业、产品或业务描述" placeholder="搜索企业、产品或业务描述">'+actions+'</div><div id="orderItems">'+orderRows(items)+'</div>';
}
function orderRows(items){return items.map(o=>'<button class="orderrow" data-order="'+e(o.id)+'">'+ico('folder')+'<span class="name"><strong>'+e(HainanOrderNavigation.displayName(o))+'</strong><small>'+e(o.company||'企业待填写')+'　·　'+e(date(o.updated))+'</small></span>'+tag(o.openingDraft?'继续填草稿':o.demo?'示例':!choosingOrder&&o.id===st.active?'当前查看':'已保存',!choosingOrder&&o.id===st.active?'green':'gray')+'</button>').join('');}
function homeQuestion(o){return o.draftComposer?.submittedText||o.orderDraft?.publicInput?.scenario||o.draftComposer?.lastPublicScenario||'';}
function homeResearchState(o){
 if(HainanDraftUI.isResearchPending(o.id))return 'pending';
 const status=o.draftComposer?.lastQueryState;
 if(status==='pending')return 'interrupted';
 return status||o.orderDraft?.mode||'initial';
}
const projectDay=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
const projectLookupKey=o=>JSON.stringify([o.id,o.orderDraft?.id,o.orderDraft?.subject?.product,o.businessDate||projectDay()]);
const projectMonitor=()=>policies?.sources?.find(s=>s.id==='S57')?.monitor;
function projectSourceEvent(){const m=projectMonitor();return m?JSON.stringify([m.status,m.lastAttemptAt,projectSourceStale(m)]):null;}
function projectSourceStale(m){return m&&(['failed','stale','pending'].includes(m.status)||Date.now()-Date.parse(m.lastSuccessAt)>=86400000);}
function decisionDay(o){
 return o.businessDate||o.orderDraft?.publicInput?.businessDate||projectDay();
}
function currentDecision(o){
 const d=o.orderDraft;
 if(!d?.productionDecision||d.productionDecision.product!==d.subject?.product)return false;
 const when=d.productionDecisionAt||o.draftComposer?.lastQueryAt||d.checkedAt;
 return (d.productionDecisionDate||d.publicInput?.businessDate||projectDay())===decisionDay(o)
  &&Math.abs(Date.now()-Date.parse(when))<86400000;
}
async function refreshSavedDecision(o){
 const d=o.orderDraft;
 if(!d?.subject?.product||currentDecision(o)||HainanDraftUI.isResearchPending(o.id))return;
 const day=decisionDay(o),identity=JSON.stringify([o.id,d.id,d.revision,d.subject.product,day]);
 if(decisionRechecks.has(identity)&&Date.now()-decisionRechecks.get(identity)<60000)return;
 decisionRechecks.set(identity,Date.now());
 try{
  const packet=HainanDraftUI.savedDecisionInput(o);
  const reply=await request('policies/production-decision',{...packet,businessDate:day});
  const saved=byId(o.id),next=saved?.orderDraft;
  if(!next||identity!==JSON.stringify([o.id,next.id,next.revision,next.subject?.product,decisionDay(saved)])
    ||reply.productionDecision?.product!==next.subject.product)return;
  next.productionDecision=reply.productionDecision;next.productionDecisionDate=day;next.productionDecisionAt=TIME();
  if(!next.tradeIntent?.currentLocation&&reply.tradeIntent?.currentLocation)
   next.tradeIntent={...next.tradeIntent,currentLocation:reply.tradeIntent.currentLocation};
  next.sources??=[];for(const ref of reply.sources||[])if(!next.sources.some(s=>s.id===ref.id))next.sources.push(ref);
  saveOrder(saved);updateHomeAnswer(o.id);
 }catch{ /* The saved order remains usable if the public reference service is offline. */ }
}
function projectCacheCurrent(o){
 const d=o.orderDraft,entries=d?.projectScreens;
 if(!Array.isArray(entries))return false;
 const meta=d.projectScreenLookup,day=o.businessDate||projectDay(),product=d.subject?.product;
 if(meta?(meta.day!==day||meta.product!==product):d.publicInput?.businessDate!==day)return false;
 const checked=Date.parse(meta?.at||o.draftComposer?.lastQueryAt||d.checkedAt),age=Date.now()-checked;
 if(!(age>=0&&age<86400000))return false;
 const monitor=projectMonitor();
 if(!monitor)return true;
 const sameEvent=meta?.sourceEvent===projectSourceEvent();
 if(monitor.status==='updated'&&!sameEvent&&(meta?.sourceEvent||Date.parse(monitor.lastAttemptAt)>Math.max(checked,Date.parse(d.checkedAt)||0)))return false;
 return !(projectSourceStale(monitor)&&entries.some(s=>s.status==='verified')&&!sameEvent);
}
async function refreshHomeProjects(o){
 const d=o.orderDraft,product=d?.subject?.product;
 if(!product||projectCacheCurrent(o)||HainanDraftUI.isResearchPending(o.id))return;
 const key=projectLookupKey(o),last=projectLookups.get(key),day=o.businessDate||projectDay();
 if(last?.status==='pending'||(last?.status==='failed'&&Date.now()-last.at<900000))return;
 projectLookups.set(key,{status:'pending'});updateHomeAnswer(o.id);
 try{
  const params=new URLSearchParams({product,date:day});
  const response=await request('policies/project-screen?'+params);
  if(!Array.isArray(response.projectScreens))throw Error('未取得项目筛选结果');
  const latest=byId(o.id);
  projectLookups.delete(key);
  if(!latest||key!==projectLookupKey(latest))return;
  latest.orderDraft.projectScreens=response.projectScreens;
  latest.orderDraft.projectScreenLookup={product,day,at:TIME(),sourceEvent:projectSourceEvent()};
  saveOrder(latest);
 }catch{projectLookups.set(key,{status:'failed',at:Date.now()});}
 updateHomeAnswer(o.id);
}
const quickFacts={
 importRegime:{label:'海南方案用的是哪种料件？',options:[
  ['unknown','尚未确定进口方式'],['domesticOnly','全是境内流通货，没有保税或零关税料件'],
  ['paid','境外料件在海南已缴清进口税'],['bonded','报关单显示为保税料件'],
  ['zero','报关单显示为零关税料件'],['mixedEligible','已逐项核对，含保税和零关税料件'],['mixedUnknown','几种来源都有，还没有分清']]},
 process:{label:'海南工厂对这批货做什么？',options:[
  ['unknown','具体工序还要核对'],['otherProduction','还有制造工序，需要判断'],['no','已确定只有换包装或贴标']]}
};
function homeFactControls(o){
 if(!o.orderDraft||HainanDraftUI.isResearchPending(o.id))return '';
 const controls=Object.entries(quickFacts).map(([key,q])=>{
  const current=o.checks?.[key]||'unknown';
  const value=key==='process'&&current==='unknown'&&o.homeReviewedFacts?.process?.value==='otherProduction'?'otherProduction':current;
  const field=o.orderDraft.fields?.find(f=>f.path==='checks.'+key);
  const protectedFact=field?.confirmation?.verified||field?.touched||o.receipt==='confirmed';
  // Preserve prior professional review, including a finding of other ineligible operations.
  if(protectedFact||key==='process'&&value!=='unknown'&&!o.homeReviewedFacts?.process)return '';
  const options=q.options.map(([v,label])=>'<option value="'+v+'"'+(v===value?' selected':'')+'>'+e(label)+'</option>').join('');
  return '<label class="field"><span>'+e(q.label)+'</span><select data-quick-fact="'+key+'">'+options+'</select></label>';
 }).join('');
 const detail=publicDetailEdits.get(o.id)??(o.publicSpec||o.orderDraft.publicInput?.spec||'');
 return '<details class="home-fact-check"><summary>用我这单的料件和工序复核</summary><div class="formgrid">'+controls+'</div>'+
  '<form data-public-detail-form><label class="field"><span>进岛时是什么材料，在海南做哪些工序？</span><input data-public-detail maxlength="200" required placeholder="填可公开的材料名称和实际工序" value="'+e(detail)+'"></label>'+
  '<button type="submit" class="btn">按这项补充继续查本单</button><small class="hint">只提交公开描述。已填金额留在本机。</small></form></details>';
}
function setHomeFact(el){
 const o=active(),key=el.dataset.quickFact,entry=quickFacts[key],picked=entry?.options.find(([v])=>v===el.value);
 if(!o.orderDraft||!picked||HainanDraftUI.isResearchPending(o.id))return;
 const field=o.orderDraft.fields?.find(f=>f.path==='checks.'+key);
 if(field?.confirmation?.verified||field?.touched||o.receipt==='confirmed')return;
 o.checks??={};
 const prior=o.checks[key]||'unknown';
 if(prior===el.value&&o.homeReviewedFacts?.[key]?.value===el.value)return;
 o.checks[key]=el.value==='otherProduction'?'unknown':el.value;
 (o.homeReviewedFacts??={})[key]={value:el.value,at:TIME()};
 (o.history??=[]).unshift({title:'首页复核本单',detail:entry.label+' '+picked[1],at:TIME()});
 saveOrder(o);updateHomeAnswer(o.id);
 const reopened=document.querySelector('#homeAnswer [data-quick-fact="'+key+'"]');
 if(reopened){reopened.closest('details').open=true;reopened.focus({preventScroll:true});}
 if(el.value==='otherProduction')document.querySelector('#homeAnswer [data-public-detail]')?.focus({preventScroll:true});
}
function homeAnswerContent(o,status){
 const x=o.draftComposer||{},d=o.orderDraft;
 const currentProject=projectCacheCurrent(o),projectStatus=projectLookups.get(projectLookupKey(o))?.status;
 const staleSource=projectSourceStale(projectMonitor());
 const displayOrder=d?{...o,orderDraft:{...d,productionDecision:currentDecision(o)?d.productionDecision:null,
  projectScreens:!currentProject?[]:staleSource?d.projectScreens.map(s=>({...s,status:s.status==='verified'?'historical':s.status})):d.projectScreens}}:o;
 const sameEvidence=!x.lastPublicScenario||d?.publicInput?.scenario===x.lastPublicScenario;
 const found=sameEvidence?(d?.sources||[]).length:0,stamp=sameEvidence&&(x.lastQueryAt||d?.checkedAt);
 const saved=!homeQueriesThisVisit.has(o.id)&&d?'已保存的测算 · ':'';
 const seen=found?' · '+(['failed','interrupted'].includes(status)?'上次取得 ':'')+found+' 项来源线索':'';
 const labels={pending:'正按本单产品核查公开资料',live:'已取得本轮公开引文',partial:'已有部分依据，仍有资料待核',offline:'已用本地资料作初筛',failed:'本次公开查询未完成',interrupted:'上次查询中断，可重新核查',initial:'根据业务描述作初筛'};
 return '<div class="home-answer-bar"><strong>这笔业务的建议</strong><span data-home-status data-state="'+e(status)+'" role="status">'+e(saved+(labels[status]||labels.partial)+(status==='pending'?'':seen))+'</span></div>'+
 '<p class="home-asked">'+e(homeQuestion(o)||x.text||o.product)+'</p>'+
 (status==='failed'&&x.notice?'<p class="home-answer-note">'+e(x.notice)+'</p>':'')+
 '<div data-home-output>'+HainanDraftUI.businessAnswer(displayOrder,officialRule).replace('<div data-decision-review></div>',()=>homeFactControls(o))+'</div>'+
 (d?.subject?.product&&!currentProject?'<p class="home-answer-note" role="status">'+(projectStatus==='failed'?'本次未读到项目目录，原有条目已暂停展示。 <button type="button" class="textbtn" data-act="refreshProjects">重查项目目录</button>':'正在按本单业务日期核对项目目录。')+'</p>':'')+
 (currentProject&&!d?.projectScreens?.length?'<p class="hint">按本单日期查询，当前目录索引未返回可引用的项目条目。仍需按型号、工艺和拟建内容核对投资准入。</p>':'')+
 '<div class="home-answer-tools">'+navBtn('calc','查看本单依据与测算')+
 (status==='pending'?'':'<button type="button" class="textbtn" data-act="refreshHome">重新核查公开资料</button>')+
 (stamp?'<small>上次查询 '+e(date(stamp))+'</small>':'')+'</div>';
}
function updateHomeAnswer(id){
 if(view!=='home'||active().id!==id)return;
 const el=$('#homeAnswer');if(!el)return;
 const o=active(),status=homeResearchState(o),focus=document.activeElement;
 const activeField=el.contains(focus)?focus:null;
 const inputKey=activeField?.getAttribute('data-duty-field');
 const isMode=activeField?.hasAttribute('data-duty-mode');
 const isDetail=activeField?.hasAttribute('data-public-detail');
 const selection=inputKey||isDetail?[activeField.selectionStart,activeField.selectionEnd]:null;
 const openDetails=new Set([...el.querySelectorAll('details[open]')].map(d=>d.querySelector('summary')?.textContent));
 el.dataset.state=status;el.innerHTML=homeAnswerContent(o,status);
 for(const d of el.querySelectorAll('details'))if(openDetails.has(d.querySelector('summary')?.textContent))d.open=true;
 if(inputKey||isMode||isDetail){
  const next=isDetail?el.querySelector('[data-public-detail]'):isMode?el.querySelector('[data-duty-mode]'):[...el.querySelectorAll('[data-duty-field]')].find(field=>field.dataset.dutyField===inputKey);
  next?.focus({preventScroll:true});
  if(selection&&next?.setSelectionRange)next.setSelectionRange(...selection);
 }
}
function focusHomeAnswer(){const el=$('#homeAnswer');if(el){el.focus({preventScroll:true});el.scrollIntoView({block:'start'});}}
function editHomeAnswer(event){
 if(view==='home'&&event.target.matches('#homeAnswer [data-public-detail]')){
  publicDetailEdits.set(active().id,event.target.value);return;
 }
 if(view==='home'&&event.target.matches('#homeAnswer [data-quick-fact]')){
  if(event.type==='change')setHomeFact(event.target);
  return;
 }
 if(view==='home'&&event.target.closest('#homeAnswer'))HainanDraftUI.editBusinessAnswer(event,active(),saveOrder);
}
document.addEventListener('input',editHomeAnswer);
document.addEventListener('change',editHomeAnswer);
document.addEventListener('submit',event=>{
 if(!event.target.matches('#homeAnswer [data-public-detail-form]'))return;
 event.preventDefault();
 const o=active(),value=event.target.querySelector('[data-public-detail]').value;
 if(HainanDraftUI.checkHomeDetail(guideContext(),o,value)){
  publicDetailEdits.delete(o.id);focusHomeAnswer();
 }
});
function submitHome(raw,mode,force=false){
 let o=active();const oldMode=selectedMode(o);
 const same=!o.demo&&raw===homeQuestion(o)&&(!oldMode||mode===oldMode);
 if(same&&!oldMode&&mode){switchMode(o,mode);saveOrder(o);}
 const busy=HainanDraftUI.isResearchPending(o.id);
 if(same&&busy){focusHomeAnswer();return;}
 const time=o.draftComposer?.lastQueryAt||o.orderDraft?.checkedAt;
 const age=Date.now()-Date.parse(time);const fresh=age>=0&&age<=86400000;
 if(same&&!force&&o.orderDraft&&fresh&&['live','partial','offline'].includes(homeResearchState(o))&&!HainanDraftUI.needsResearch(o)){
  homeQueriesThisVisit.delete(o.id);updateHomeAnswer(o.id);focusHomeAnswer();return;
 }
 if(!same)o=startRealDraft(raw,mode,'home');
 o.draftComposer??={};o.draftComposer.text=raw;o.draftComposer.submittedText=raw;
 homeDraft={orderId:o.id,text:raw,mode,manual:true};homeQueriesThisVisit.add(o.id);
 saveOrder(o);render();
 HainanDraftUI.generateForHome(guideContext());focusHomeAnswer();
}
function home(){
 const o=active(),recent=st.orders.filter(v=>!v.demo&&hasInfo(v)).sort((a,b)=>String(b.updated).localeCompare(String(a.updated))).slice(0,3);
 const asked=Boolean(!o.demo&&(homeQuestion(o)||o.orderDraft));
 if(homeDraft.orderId!==o.id)homeDraft={orderId:o.id,text:asked?homeQuestion(o):'',mode:asked?selectedMode(o):'',manual:false};
 const status=homeResearchState(o);
 const answer=asked?'<section id="homeAnswer" class="panel home-answer" tabindex="-1" aria-label="这笔业务的建议" data-state="'+e(status)+'">'+homeAnswerContent(o,status)+'</section>':'';
 const summary=hasInfo(o)&&!asked?'<div class="home-order">'+topOrder()+calcPageCosts(calc())+'</div>':'';
 return head('测算摘要','查看本单的业务描述、调查记录与成本测算。')+
 '<div class="wrapper cost-home">'+answer+'<details class="home-intake panel" '+(asked?'':'open')+'><summary>业务描述与比较对象</summary><form id="homeInquiry"><label class="field"><span>'+ (asked?'调整业务描述或查询另一批货':'描述你的业务')+'</span><textarea id="homeScenario" rows="2" maxlength="3200" required placeholder="例如：我们目前在宁波组装阀门，想比较进口相同零件在海南组装，再交到宁波的成本。">'+e(homeDraft.text)+'</textarea></label>'+modeControls('homeCompare',homeDraft.mode)+
 '<div class="intake-footer"><small>可联网查企业和产品资料。报价和凭证可在这笔测算里补充。</small><button type="submit" class="btn primary">'+ico('spark')+'分析这批货</button></div></form></details>'+summary+
 panel('我的测算',recent.length?orderRows(recent):'<p class="hint">开始分析后，可在这里继续上一笔订单。</p>',navBtn('orders','查看全部测算'))+
 '<div class="intake-tools">'+btn('showDemo','看一个成本算例','calc')+btn('new','新建一笔测算','plus')+'</div></div>';
}
const choice=[['unknown','待核实'],['yes','符合（企业自述）'],['no','明确不符']];
const matInput=(label,p)=>field(label,p,{num:true});
function materialQuota(m,path){
 const cached=m.quotaLookup,matching=cached&&cached.hs===String(m.hs||'').trim()&&cached.date===active().businessDate;
 return '<div class="field"><span>关税配额</span><button type="button" class="btn" data-line-quota="'+e(path.slice(0,-1))+'">核对 2026 配额表</button><small data-line-result role="status">'+e(matching?(cached.status==='listed'?'2026 年附件列明；需核本批归类。':'')+cached.answer:cached?'税号或日期已变，请重新核查。':'按这项料件的税号和业务日期核对。')+'</small></div>';
}
// Lookups read the server's annual attachment index; only the tariff number and business date are sent.
const quotaAttempts=new WeakMap(),quotaCache=new Map(),quotaQueue=[];let quotaWorkers=0,quotaTimer;
function nextQuota(){
 while(quotaWorkers<3&&quotaQueue.length){
  const job=quotaQueue.shift();quotaWorkers++;
  request('policies/quota?'+new URLSearchParams(job.key)).then(job.resolve,job.reject).finally(()=>{quotaWorkers--;nextQuota();});
 }
}
function lookupQuota(hs,date,manual){
 const key=hs+'|'+date,old=quotaCache.get(key);
 if(old&&(old.pending||!manual&&Date.now()-old.at<60000))return old.result;
 const entry={pending:true,at:Date.now()};
 entry.result=new Promise((resolve,reject)=>{quotaQueue.push({key:{hs,date},resolve,reject});nextQuota();}).finally(()=>{entry.pending=false;});
 quotaCache.set(key,entry);return entry.result;
}
async function checkLineQuota(button,manual=false){
 const path=button.dataset.lineQuota,o=active(),m=val(path),hs=String(m?.hs||'').trim(),date=o.businessDate;
 const out=button.parentElement.querySelector('[data-line-result]'),key=hs+'|'+date;
 if(!/^(?:[0-9]{8}|[0-9]{10})$/.test(hs)||!date){if(manual)out.textContent='请先填写 8 或 10 位税号及本单业务日期。';return;}
 const old=m.quotaLookup,previous=quotaAttempts.get(m),fresh=old?.hs===hs&&old?.date===date&&Date.now()-Date.parse(old.fetchedAt||old.checkedAt)<(old.status==='unverified'?600000:86400000);
 if(!manual&&(fresh||previous?.key===key&&Date.now()-previous.at<600000))return;
 quotaAttempts.set(m,{key,at:Date.now()});button.disabled=true;out.textContent='正在查看这一年的政策附件…';
 const valid=()=>{const target=byId(o.id);return target&&String(m.hs||'').trim()===hs&&target.businessDate===date&&val(path,target)===m?target:null;};
 try{
  const r=await lookupQuota(hs,date,manual),target=valid();if(!target)return;
  m.quotaLookup={hs,date,status:r.status,fetchedAt:TIME(),checkedAt:r.checkedAt,source:r.source,year:2026,validFrom:r.validFrom,validTo:r.validTo,validUntil:r.validUntil,answer:String(r.answer||'')};
  saveOrder(target);const text=(r.status==='listed'?'2026 年附件列明此税号，请核对本批实际归类。':'')+String(r.answer||'')+' 本项只查年度配额附件。';
  out.textContent=text;
  if(active().id===target.id){const current=document.querySelector('[data-line-quota="'+path+'"]');if(current)current.nextElementSibling.textContent=text;refreshCalc();}
 }catch(err){const target=valid();if(target){
   const message='本次核查未完成，归类与配额待复核。'+err.message;
   m.quotaLookup={hs,date,status:'unverified',fetchedAt:TIME(),checkedAt:null,answer:message,lastSuccess:old?.status==='listed'||old?.status==='unlisted'?old:old?.lastSuccess};
   saveOrder(target);out.textContent=message;if(active().id===target.id)refreshCalc();
  }}
 finally{button.disabled=false;}
}
function scheduleQuota(){
 clearTimeout(quotaTimer);quotaTimer=setTimeout(()=>document.querySelectorAll('[data-line-quota]').forEach(button=>checkLineQuota(button)),100);
}
document.addEventListener('click',ev=>{const b=ev.target.closest('[data-line-quota]');if(b)checkLineQuota(b,true);});
document.addEventListener('focusout',ev=>{if(ev.target.dataset?.bind?.endsWith('.hs')||ev.target.dataset?.bind==='businessDate')scheduleQuota();});
document.addEventListener('change',ev=>{if(ev.target.dataset?.bind==='businessDate')scheduleQuota();});
function prepareDomesticChange(path,value){
 const o=active();
 function review(row,nextOrder,nextRow){
   if(row?.kind!=='domestic'||row.recognized!==true)return;
   const before=HainanCalc.domesticStamp(o,row);
   if(before===HainanCalc.domesticStamp(nextOrder,nextRow))return;
   row.recognitionStamp ||= before;
   row.recognized=false;
 }
 if(['businessDate','bizDate','company'].includes(path)){
   const updated={...o,[path]:value};
   for(const rows of [o.materials,o.cumulative?.materials]){
     if(Array.isArray(rows))rows.forEach(row=>review(row,updated,row));
   }
   return;
 }
 const match=/^((?:cumulative\.)?materials\.\d+)\.(\w+)$/.exec(path);
 if(!match)return;
 const row=val(match[1]),key=match[2];
 if(!row)return;
 if(key==='recognized'){
   row.recognitionStamp=value===true?HainanCalc.domesticStamp(o,row):'';
   return;
 }
 review(row,o,{...row,[key]:value});
 if(key==='kind'&&value!==row.kind){
   // 进口税率依据和自产认定码共用一个旧字段，切换来源时应分别保留。
   if(row.kind==='domestic')row.domesticProof=row.proof??'';
   if(row.kind==='import')row.importProof=row.proof??'';
   row.proof=(value==='domestic'?row.domesticProof:row.importProof)??'';
   if(value==='domestic'&&!row.taxBasis)row.taxBasis=String(row.vatRate??'').trim()?'gross':'unknown';
   row.recognized=false;
 }else if(key==='taxBasis'&&value!==row.taxBasis&&value!=='gross')row.vatRate='';
}
function domesticFields(m,p){
 const line=HainanCalc.domesticLine(m,active());
 const fromForm=m.voyageAggregate==='domestic'&&line.legacy&&line.basis==='net';
 const bases=[['unknown','待核实是否含税'],['net','不含增值税'],['gross','含增值税']];
 if(line.legacy)bases.unshift(['','历史记录 · 按'+(line.basis==='net'?'不含税':'含税')+'计算']);
 const proofSource=HainanCalc.sources.find(s=>s.id==='H2');
 return '<div class="domestic-check" data-domestic-row="'+e(p.slice(0,-1))+'">'+
  '<p class="hint">'+(fromForm?'问卷带入的是不含增值税的整批合计。含税发票请回到境内采购页填写，避免重复换算。':
    '请用到厂价，核对运费和保险费是否已包含，避免漏算或重复。运保费税率不同请逐项核算后填未税合计。')+'</p>'+
  '<div class="formgrid">'+(fromForm?'':field('采购金额口径',p+'taxBasis',{options:bases})+
    '<div data-vat-field>'+matInput('发票增值税率（%）',p+'vatRate')+'</div>')+'</div>'+
  '<p class="domestic-issue" data-basis-issue role="status"></p>'+
  '<p class="domestic-math" data-domestic-net></p>'+
  '<div data-domestic-claim><div class="formgrid"><div>'+matInput('主张自产扣除金额（元）',p+'localAmount')+
    '<p class="domestic-issue" data-deduction-issue role="status"></p></div>'+
    field('名录查询结果（企业填写）',p+'registryStatus',{options:[['unknown','未查询或待核实'],['matched','查到对应企业和品项'],['notFound','未查到匹配项']]})+'</div>'+
  '<div class="formgrid">'+field('生产批号',p+'batch')+field('认定码及本批凭证记录',p+'proof')+'</div>'+
  chk('本企业已自行核对认定码、批号、数量和采购价',p+'recognized')+
  '<p class="hint">仅按企业自述试算，本站未作官方核验。名录匹配不能替代本批凭证，未查到时可补充另行取得的认定依据。</p></div>'+
  '<p class="domestic-math" data-domestic-counted></p>'+
  '<button class="textbtn" type="button" data-local-fix hidden>更正本行扣除金额 →</button>'+
  '<div class="domestic-sources">'+link('https://www.hainan.gov.cn/hainan/szfbgtwj/202507/34db38ab60e9494296ff974330cf0297.shtml','海南自产货物认定办法')+
   (proofSource?link(proofSource.url,'琼府办〔2025〕34 号收录件'):'')+'</div></div>';
}
function domesticAmountError(line,row){
 if(line.amount!=null||(row.currency&&String(row.currency).toUpperCase()!=='CNY'))return '';
 return String(row.amount??'').trim()?'请填写非负金额，最多精确到分。':'';
}
function domesticConversion(line,row){
 if(domesticAmountError(line,row))return domesticAmountError(line,row)+'不含税到厂价待核。';
 if(line.net==null)return '不含税到厂价待核。';
 const vat=Number(row.vatRate).toLocaleString('zh-CN',{maximumFractionDigits:6});
 const gross=line.basis==='gross'?'含税 '+money(line.amount)+' ÷ (1 + '+vat+'%) = ':'';
 return gross+'不含税到厂价 '+money(line.net);
}
function refreshDomesticRows(){
 for(const box of document.querySelectorAll('[data-domestic-row]')){
   const path=box.dataset.domesticRow,m=val(path);
   if(m?.kind!=='domestic')continue;
   const line=HainanCalc.domesticLine(m,active()),issue=line.errors;
   const transfer=active().cumulative?.enabled===true&&path.startsWith('materials.')&&m.transfer===true;
   box.querySelector('[data-domestic-claim]').hidden=transfer;
   box.querySelector('.domestic-sources').hidden=transfer;
   const field=k=>box.querySelector('[data-bind="'+path+'.'+k+'"]');
   const gross=line.basis==='gross',vat=box.querySelector('[data-vat-field]');
   if(vat){
     const old=field('taxBasis').querySelector('option[value=""]');
     if(old&&!line.legacy)old.hidden=old.disabled=true;
     vat.hidden=!gross;
     field('vatRate').disabled=!gross;
     if(!gross)field('vatRate').value='';
   }
   field('recognized').checked=line.recognized;
   function feedback(selector,keys,message){
     const note=box.querySelector(selector);
     note.id='domestic-'+path.replaceAll('.','-')+'-'+keys[0];
     note.textContent=message;
     note.hidden=!message;
     for(const key of keys){
       const el=field(key);
       if(!el)continue;
       el.setAttribute('aria-invalid',String(Boolean(issue[key])));
       if(message)el.setAttribute('aria-describedby',note.id);else el.removeAttribute('aria-describedby');
     }
   }
   const historic=line.legacy&&vat?'历史金额沿原记录计算，请按发票复核是否含税。':'';
   const transferBasis=transfer&&(issue.taxBasis||issue.vatRate);
   feedback('[data-basis-issue]',['taxBasis','vatRate'],transferBasis?'请按发票核对转移价的价税口径，便于计算下游实际采购成本。':issue.taxBasis||issue.vatRate||historic);
   feedback('[data-deduction-issue]',['localAmount'],issue.localAmount?
     issue.localAmount+(line.net==null?'':' 本行上限 '+money(line.net)+'。')+' 本行扣除 ¥0。':line.notice);
   const net=box.querySelector('[data-domestic-net]');
   net.textContent=domesticConversion(line,m);
   const amount=document.querySelector('[data-bind="'+path+'.amount"]');
   const badAmount=!!domesticAmountError(line,m);
   net.classList.toggle('needs-fix',badAmount);
   if(amount){
     net.id='domestic-'+path.replaceAll('.','-')+'-net';
     amount.setAttribute('aria-invalid',String(badAmount));
     if(badAmount)amount.setAttribute('aria-describedby',net.id);
     else if(amount.getAttribute('aria-describedby')===net.id)amount.removeAttribute('aria-describedby');
   }
   const counted=box.querySelector('[data-domestic-counted]');
   const fix=box.querySelector('[data-local-fix]');
   fix.hidden=transfer||!issue.localAmount||line.net===null;
   if(!fix.hidden)fix.dataset.domesticFix=field('localAmount').id;
   counted.classList.toggle('needs-fix',!fix.hidden);
   counted.textContent=transfer?'本行是中间品转移价，不重复计入累计分母。请在上游料件中逐项核对原始投入及自产扣除。':
     line.net===null?'本行暂未扣除，待核对到厂价。':issue.localAmount?
     '更正前暂不计算整单比例。':'未税 '+money(line.net)+' − 自产扣除 '+money(line.deduction)+' = 计入 '+money(line.counted)+'。';
 }
}
function domesticSummary(t){
 const o=active(),links=[],reviews=[],details=[];
 let missing=false,legacyBasis=false;
 for(const part of ['materials',...(o.cumulative?.enabled?['cumulative.materials']:[])]){
   (val(part)||[]).forEach((row,i)=>{
     if(row?.kind!=='domestic'||(o.cumulative?.enabled&&part==='materials'&&row.transfer))return;
     const line=HainanCalc.domesticLine(row,o);
     const name=(part==='materials'?'':'上游')+'料件 '+(i+1)+(row.name?' · '+row.name:'');
     const hasClaim=Number(row.localAmount)>0;
     const historical=line.legacy&&row.voyageAggregate!=='domestic';
     if(historical)legacyBasis=true;
     const registry=row.registryStatus==='matched'?'企业填报已查到对应企业和品项':
       row.registryStatus==='notFound'?'企业填报名录未查到匹配项':'名录未查询或待核实';
     if(hasClaim&&row.registryStatus==='notFound')missing=true;
     const status=line.changed?'资料已变，待重新自核':line.recognized?'企业已自核':'企业尚未自核';
     const valid=line.net!==null&&!line.errors.localAmount;
     const counted=valid?' − 自产扣除 '+money(line.deduction)+' = 计入分母 '+money(line.counted):'。暂不扣除，分母待核。';
     details.push('<p><strong>'+e(name)+'</strong><br>'+(historical?'历史记录未明确含税口径，暂沿用原记录，请按发票复核。<br>':'')+e(domesticConversion(line,row).replace(/。$/,'')+counted)+
       (hasClaim||line.recognized||row.registryStatus&&row.registryStatus!=='unknown'?'<br>'+e(registry+'，'+status+'。'):'')+
       (hasClaim&&line.deduction===0?'主张 '+e(money(row.localAmount))+'，本行未扣除。':'')+'</p>');
     if(line.changed&&line.notice){
       reviews.push('<button class="textbtn" type="button" data-domestic-fix="f-'+part.replaceAll('.','-')+'-'+i+'-localAmount">'+e(name+' · 自产扣除待重新核对')+' →</button>');
     }
     const errors={...line.errors};
     const amountError=domesticAmountError(line,row);
     if(amountError)errors.amount=amountError;
     for(const [key,message] of Object.entries(errors)){
       links.push('<button class="textbtn" type="button" data-domestic-fix="f-'+part.replaceAll('.','-')+'-'+i+'-'+key+'">'+e(name+' · '+message)+' →</button>');
     }
   });
 }
 const notice=links.length||reviews.length?'<div class="domestic-problems">'+links.concat(reviews).join('')+'</div>':'';
 if(!details.length)return notice;
 const open=$('#domesticDetail')?.open?' open':'';
 const detail='<details id="domesticDetail"'+open+'><summary>按料件查看换算与名录</summary>'+details.join('')+
  '<p class="hint">名录状态由企业填写，本站未作官方核验。扣除需核对动态名录、认定码和本批凭证。</p></details>';
 const alert=(legacyBasis?'<p class="domestic-issue">历史记录未明确含税口径，暂沿用原记录，请按发票复核。</p>':'')+
   (missing?'<p class="domestic-issue">名录未查到匹配项。请另核认定依据，自核试算不代表已获认定。</p>':'');
 if(links.length||t.domesticPurchased==null||!t.lines.some(row=>row.kind==='domestic'))return notice+alert+detail;
 const domestic='境内未税 '+money(t.domesticPurchased)+' − 自产扣除 '+money(t.deducted)+' = 计入 '+money(t.domesticTotal);
 const total=t.materialTotal!=null?'进口 '+money(t.importTotal)+' ＋ 境内计入 '+money(t.domesticTotal)+' = 计入料件 '+money(t.materialTotal):'';
 return notice+'<p class="domestic-math">'+e(domestic)+(total?'<br>'+e(total):'')+(t.deducted>0?'<br>自产扣除按企业自核试算，实际采购成本保持不变。':'')+'</p>'+alert+detail;
}
document.addEventListener('click',event=>{
 const button=event.target.closest('button[data-domestic-fix]');
 if(!button)return;
 const el=document.getElementById(button.dataset.domesticFix);
 if(!el)return;
 for(let p=el.parentElement;p;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true;
 el.focus({preventScroll:true});el.scrollIntoView({block:'center'});
});
function materialRow(m,i,arrayPath='materials'){
 const p=arrayPath+'.'+i+'.';
 const head='<div class="matrow"><div class="mathead"><strong>'+ico('layers')+'料件 '+(i+1)+'</strong><button class="iconbtn" aria-label="移除料件 '+(i+1)+'" data-remove="'+i+'" data-array="'+arrayPath+'">'+ico('trash')+'</button></div>';
 const common=field('料件来源',p+'kind',{options:[['import','进口料件'],['domestic','境内采购']]})+
   field('料件／品项名称',p+'name')+matInput('整批金额（元）',p+'amount');
 const imported=m.kind==='import'?matInput('基准从价税率（%）',p+'rate')+field('原产地',p+'origin')+
   field('商品税号（HS）',p+'hs')+materialQuota(m,p)+field('税率依据或假设',p+'proof',{full:true}):'';
 return head+'<div class="formgrid three">'+common+imported+'</div>'+(m.kind==='domestic'?domesticFields(m,p):'')+
  (active().cumulative?.enabled&&arrayPath==='materials'?chk('这是上游中间品转移价（累计时排除重复计价）',p+'transfer'):'')+(m.kind==='import'?'<details><summary>外币、计税基础与特殊税率</summary><div class="formgrid">'+field('原币代码（人民币留空）',p+'currency')+matInput('外币金额',p+'originalAmount')+matInput('计征汇率（人民币／原币）',p+'exchangeRate')+matInput('基准关税计税基础（元）',p+'dutyBase')+field('计税方式',p+'dutyType',{options:[['','从价'],['specific','从量（另核）'],['compound','复合（另核）'],['unknown','待核实']]})+'</div></details>':'')+'</div>';
}
function exclusionItem(i){
 const path='measures.exclusionItems.'+i+'.';
 return '<fieldset class="exclusion-item"><legend>加征措施 '+(i+1)+'</legend><div class="formgrid">'+
  field('措施名称或公告文号',path+'notice')+field('商品或料件、税号和原产地',path+'goods')+
  field('有效期起',path+'from',{date:true})+field('有效期止',path+'to',{date:true})+
  field('对应排除凭证和批次',path+'reference',{full:true})+'</div>'+
  chk('我已核对本项凭证与本批商品、日期相符',path+'matched')+'</fieldset>';
}
function exclusionBox(){
 const m=active().measures||{},status=HainanCalc.exclusionReview(active());
 const count=Array.isArray(m.exclusionItems)?m.exclusionItems.length:0;
 return '<section id="exclusionBox"'+(status.pending?'':' hidden')+'><p id="exclusionStatus" role="status">'+e(status.detail)+'</p>'+
  '<details><summary>按第十一条逐项核对加征排除</summary>'+
  field('本批适用的加征措施', 'measures.exclusionScope',{options:[['unknown','还不清楚是否全部排除'],['partial','仅部分排除'],['all','企业自述全部获准排除']]})+
  '<div id="exclusionItems">'+Array.from({length:Math.max(1,count)},(_,i)=>exclusionItem(i)).join('')+'</div>'+
  '<button type="button" class="btn" id="addExclusion">再核一项措施</button>'+
  '<button type="button" class="textbtn" id="foldEmptyExclusions" hidden>收起空行</button>'+
  '<p class="hint">请逐项比对公告和原件。关税配额、贸易救济及中止关税减让义务仍须单独排查。</p></details></section>';
}
function exclusionReminder(panel,o,review){
 const add=panel.querySelector('#addExclusion');
 if(!add)return;
 let summary=panel.querySelector('[data-exclusion-result]');
 if(!summary){
   summary=document.createElement('button');
   summary.type='button';summary.className='textbtn';summary.dataset.exclusionResult='';
   (panel.querySelector('#foldEmptyExclusions')||add).insertAdjacentElement('afterend',summary);
 }
 summary.textContent=review.state==='self'?'已自述匹配，查看待核事项 ↑':'查看本批排除核对结果 ↑';
 const changed=[...panel.querySelectorAll('input[data-bind$=".matched"]')].filter(box=>
   !box.checked&&val(box.dataset.bind,o)===true);
 let note=$('#exclusionRecheck');
 if(!review.pending||!changed.length){note?.remove();return;}
 const current=document.activeElement;
 const nearby=/^(?:businessDate|company|materials\.\d+\.(?:name|origin|hs))$/.test(current?.dataset?.bind||'');
 const field=(nearby?current:!note?$('#f-businessDate'):null)?.closest('.field');
 if(!note){
   if(!field)return;
   note=document.createElement('button');
   note.type='button';note.className='textbtn';note.id='exclusionRecheck';
   note.setAttribute('aria-live','polite');
 }
 if(field&&field.nextElementSibling!==note)field.insertAdjacentElement('afterend',note);
 note.dataset.exclusionRecheck=changed[0].dataset.bind.replace(/\.matched$/,'.notice');
 const caption='加征排除有 '+changed.length+' 项需重新核对 →';
 if(note.textContent!==caption)note.textContent=caption;
}
document.addEventListener('click',event=>{
 const button=event.target.closest('[data-exclusion-recheck],[data-exclusion-result]');
 if(!button)return;
 const panel=$('#exclusionBox');
 const target=button.dataset.exclusionRecheck?document.getElementById('f-'+button.dataset.exclusionRecheck.replaceAll('.','-')):$('#exclusionStatus');
 if(!panel||panel.hidden||!target)return;
 panel.querySelector('details').open=true;
 if(target.id==='exclusionStatus')target.tabIndex=-1;
 target.focus({preventScroll:true});target.scrollIntoView({block:'center',behavior:'instant'});
});
function refreshProofFields(o){
 for(const [path,used,description] of [
   ['measures.additionalProof',o.measures?.additional==='excluded','仅留存，不作为本批加征排除依据。'],
   ['receiptProof',['confirmed','submitted'].includes(o.receipt),'未计作确认回执。文字仍参与本批冲突核对，请更正不属于本批的内容。']
 ]){
   const input=document.querySelector('[data-bind="'+path+'"]');
   const field=input?.closest('.field');
   if(!field)continue;
   const filled=!!input.value.trim();
   // 清空后允许直接补录，离开输入框再收起。保留草稿附加的引导入口。
   field.classList.toggle('inactive-proof',!used&&!filled&&document.activeElement!==input);
   const id=input.id+'-retained';
   let note=document.getElementById(id);
   if(!used&&filled){
     if(!note){
       note=document.createElement('small');
       note.id=id;note.className='retained-proof';note.textContent=description;
       input.after(note);
       input.setAttribute('aria-describedby',id);
     }
   }else if(note){
     note.remove();
     if(input.getAttribute('aria-describedby')===id)input.removeAttribute('aria-describedby');
   }
 }
}
document.addEventListener('focusout',event=>{
 if(['receiptProof','measures.additionalProof'].includes(event.target.dataset?.bind)){
   queueMicrotask(()=>{if($('#exclusionBox'))refreshProofFields(active());});
 }
});
function refreshExclusions(){
 const panel=$('#exclusionBox');if(!panel)return;
 const o=active(),review=HainanCalc.exclusionReview(o);
 refreshProofFields(o);
 panel.hidden=!review.pending;
 $('#exclusionStatus').textContent=review.detail;
 const items=o.measures?.exclusionItems||[];
 const count=$('#exclusionItems').children.length;
 $('#foldEmptyExclusions').hidden=count<2||Array.from({length:count},(_,i)=>items[i]).every(HainanCalc.hasExclusionItem);
 panel.querySelectorAll('input[type="checkbox"]').forEach((box,i)=>{
   const item=o.measures?.exclusionItems?.[i];
   box.checked=item?.matched===true&&item.stamp===HainanCalc.exclusionStamp(o,item);
 });
 exclusionReminder(panel,o,review);
}
function prepareExclusionChange(el){
 const path=el.dataset.bind;
 if(!path?.startsWith('measures.exclusionItems.'))return;
 const m=active().measures;
 if(!Array.isArray(m.exclusionItems))m.exclusionItems=[];
 const index=Number(path.split('.')[2]);
 while(m.exclusionItems.length<=index)m.exclusionItems.push({});
 const row=m.exclusionItems[index]||={};
 if(path.endsWith('.matched'))row.stamp=el.checked?HainanCalc.exclusionStamp(active(),row):'';
}
document.addEventListener('click',ev=>{
 if(ev.target.id==='foldEmptyExclusions'){
   const m=active().measures, rows=Array.isArray(m.exclusionItems)?m.exclusionItems:[];
   const keep=rows.filter(HainanCalc.hasExclusionItem);
   if(keep.length!==rows.length){m.exclusionItems=keep;change();}
   $('#exclusionItems').innerHTML=Array.from({length:Math.max(1,keep.length)},(_,i)=>exclusionItem(i)).join('');
   refreshCalc();$('#addExclusion').focus();return;
 }
 if(ev.target.id!=='addExclusion')return;
 const host=$('#exclusionItems'),n=host.children.length;
 host.insertAdjacentHTML('beforeend',exclusionItem(n));
 refreshExclusions();
 host.lastElementChild.querySelector('input').focus();
});
function calcSummary(){
 const t=calc().tax,issues=[...new Set([...(t.issues||[]),...(t.outstanding||[])])];
 return '<div class="panelhead"><h2>本单加工增值判断</h2>'+tag(t.pass===true?'比例达标':t.pass===false?'比例未达标':'待补数据',t.pass===true?'green':'amber')+'</div>'+
 list([['同一订单成交价',money(active().sale===''?null:Number(active().sale))],['加工增值率',HainanCalc.formatValueAddedRate(t.rate,t.pass)],
 ...(active().cumulative?.enabled?[['累计计入原始料件',money(t.materialTotal)],['末家采购（含转移价）',t.downstreamPurchases==null?'转移价或采购待核':money(t.downstreamPurchases)]]:[['实际料件成本',money(t.actualMaterial)]]),['已计入的自产扣除',money(t.deducted)],
 ...(t.conditionalRate!=null?[['缺证的累计情景',HainanCalc.formatValueAddedRate(t.conditionalRate)]]:[]),...(t.rateRange?[['报价波动区间',t.rateRange.map(v=>HainanCalc.formatValueAddedRate(v)).join(' ～ ')]]:[]),
 ...(t.pass===false?[['料件不变时，实际成交价至少需提高',money(t.gapSale)],['售价不变时，料件成本至少需降低',money(t.gapCost)]]:[])])+
  domesticSummary(t)+
 (t.pass===false?'<p class="hint">仅在客户规定的规格、质量和交期内核实可执行的采购或加工变化，取得报价后重算。</p>':'')+
 '<div class="formresult '+(issues.length?'warn':'')+'">'+e(t.review)+' · '+e(t.receipt)+(issues.length?'<br>'+e(issues.slice(0,5).join('；')):'')+'</div>'+sourceCard(HainanCalc.sources[0]);}
function cumulativeBox(){
 const order=active(),a=order.cumulative||{};
 const linkBack=a.enabled&&linkedOrder===order.id&&new URL(location.href).searchParams.get('review')==='chain';
 const label=order.voyageProgress?.label;
 const back=linkBack?'<a data-chain-return class="textbtn" href="'+e(HainanOrderNavigation.journeyUrl(order.id))+'">'+
   e(label?'回到「'+label+'」':'回到本单测算')+' →</a>':'';
 return '<details'+(a.enabled?' open':'')+'><summary>上下游保税累计（如适用）</summary>'+
   chk('按符合条件的上下游保税加工累计试算','cumulative.enabled')+(a.enabled?
     '<p class="hint">将购入的半成品标为转移价，逐行填写上游原始投入。缺证时仅试算，所填凭证属于企业自述，仍需海关核验。</p>'+
     chk('已核对累计适用范围','cumulative.eligible')+
     '<div class="formgrid">'+field('联合备案凭证','cumulative.jointFiling')+field('上游累计码','cumulative.carryCode')+'</div>'+back+
     (a.materials||[]).map((m,i)=>materialRow(m,i,'cumulative.materials')).join('')+
     btn('addUp','新增上游原始料件','plus'):'')+'</details>';
}
function calcView(){queueMicrotask(refreshDomesticRows);queueMicrotask(refreshExclusions);const o=active();const mat='<div id="draftMaterials"></div><p class="hint">整批人民币元。未知金额留空，已确认无此项时填 0。</p>'+o.materials.map((m,i)=>materialRow(m,i)).join('')+chk('已确认本单无境内采购料件','noDomestic')+'<div class="rowbtns">'+btn('addMat','新增料件','plus')+btn('matFile','导入料件清单','upload')+'</div><input type="file" class="screen-hide" id="matFile" accept=".csv,.xlsx"><p class="hint">CSV / XLSX 表头：料件名称、类型、金额（元）。导入前可预览。</p>'+cumulativeBox();
return head('加工增值测算',o.voyage?.exampleKeys?'模拟报价只用于试算。实单工作台不会用模拟值填入金额或税率，空项请按凭证补录。可回到「参考结论」查看试算值。':'按一笔订单核对内销价、料件和办理依据。')+'<div class="wrapper">'+topOrder()+'<div id="calcBatchCost">'+calcPageCosts(calc())+'</div><button class="guide-mobile-open btn" type="button" data-guide-menu aria-controls="orderGuide">'+ico('spark')+'草稿与判断</button><button class="btn draft-mobile-form" type="button" data-dview="form">查看表单</button><div class="split calc-columns"><div class="stack" id="draftFormColumn"><div id="draftLeftStrip"></div>'+panel('企业与订单','<div class="formgrid">'+field('企业名称','company')+field('实际产品','product')+field('业务日期','businessDate',{date:true})+field('交付目的地','destination')+matInput('合格交付件数','quantity')+matInput('客户整批成交价（两方案共用，元）','sale')+field('产品规格、用途或工艺','spec',{full:true})+field('合同或客户约束','constraint',{full:true})+field('本单要做的决定','question',{area:true,full:true})+'</div><details><summary>报价阶段料件波动范围</summary><div class="formgrid">'+matInput('预计料件金额下限（元）','materialMin')+matInput('预计料件金额上限（元）','materialMax')+'</div></details>')+panel('料件明细',mat)+panel('资格与办理状态','<div id="draftConditions"></div><div class="formgrid">'+field('这批货从哪卖到哪','checks.salesFlow',{options:[['unknown','待核实'],['mainland','海南加工后销往内地'],['island','海南岛内销售'],['export','出口境外']]})+field('进口原料在海南是否已缴清进口税','checks.importRegime',{options:[['unknown','待核实'],['bonded','保税进口，尚未缴清'],['zero','符合零关税进口条件'],['mixedEligible','仅含已核实的保税与零关税进口料件'],['paid','已缴清进口税'],['domesticOnly','全部为境内流通货，无保税或零关税料件'],['mixedUnknown','多种来源混用，状态仍待核对']]})+[['企业与鼓励类项目','enterprise'],['企业、产品及料件备案','filing'],['加工工序符合要求','process'],['已排查例外措施','exclusions']].map(([l,k])=>field(l,'checks.'+k,{options:choice})).join('')+['quota','remedy','suspension','additional'].map(k=>field(HainanOrderDraft.assessmentLabels['measures.'+k],'measures.'+k,{options:[['unknown','待按税号、来源核实'],['applies','本批适用'],['clear','已排查，本批不涉及'],...(k==='additional'?[['excluded','有加征排除依据']]:[])]})).join('')+field('加征关税排除凭证','measures.additionalProof')+exclusionBox()+field('加工增值申报回执','receipt',{options:[['none','尚无回执'],['submitted','已提交，等待回执'],['confirmed','已取得并核对回执']]})+field('回执编号／凭证位置','receiptProof')+'</div><p class="hint">勾选记录为企业自述，实际申报请核对回执。仅换包装等微小加工须列为不符。</p>')+'<div class="rowbtns">'+navBtn('routes','查看整批成本对比')+'</div><section id="liveTax" class="panel">'+calcSummary()+'</section></div><aside id="orderGuide" class="order-guide" aria-label="本单草稿与字段"></aside></div></div>';}
function costEntry(label,key,prefix,placeholder){
 const name=prefix+key,r=active().route||{};
 return '<div class="cost-entry">'+field(label,'route.'+name,{num:true,placeholder})+
 '<label class="cost-evidence"><span class="screen-reader">金额依据 · '+e(label)+'</span><select aria-label="'+e(label)+'金额依据" data-bind="route.costBasis.'+name+'">'+
 [['','金额依据'],['quote','报价'],['actual','已发生'],['estimate','估算']].map(([v,t])=>'<option value="'+v+'"'+((r.costBasis?.[name]||'')===v?' selected':'')+'>'+t+'</option>').join('')+'</select></label></div>';
}
function routeTable(){
 const r=active().route||{},mode=selectedMode(),names=routeNames();
 const rows=[['料件成本','Material'],['加工成本','Processing'],['物流成本','Logistics'],['其他成本及实际承担税费','Other'],['进口关税','Duty']];
 return '<div class="comparegrid cost-input-grid"><span></span><strong>'+e(names.base)+'（元）</strong><strong>'+e(names.hainan)+'（元）</strong>'+
 rows.map(([label,key])=>{
  const shared=key==='Material'?'可沿用本单料件':mode==='island'&&key!=='Duty'?'可沿用现行方案':'待填';
  const base=key==='Duty'&&mode==='mainland'&&r.useRates?'<span class="fine">按本单逐项料件税率计算</span>':costEntry('现行方案'+label,key,'base',key==='Material'?'可沿用本单料件':'待填');
  return '<span class="rowname">'+e(label)+'</span>'+base+costEntry('海南方案'+label,key,'h',shared);
 }).join('')+'</div>';
}
function routeSummary(){
 const c=calc(),r=c.route;
 return costSummary(c)+scenarioCards(r)+panel('整批成本明细',costFacts(c)+(r.dutyStatus?'<p class="hint">'+e(r.dutyStatus)+'</p>':''));
}
function advicePanel(o){return globalThis.HainanAdvice?'<section id="customAdvice">'+HainanAdvice.render(o)+'</section>':'';}
function logisticsInputs(o){
 return o.options?.consolidateAllowed===true?'<div class="formgrid">'+matInput('原分批运费合计（元）','options.separateFreight')+
  matInput('合并运输报价（元）','options.combinedFreight')+matInput('合运新增包装（元）','options.packaging')+
  matInput('合运延期扣款（元）','options.penalty')+field('运费和扣款依据（选填）','options.freightProof',{full:true,placeholder:'如报价日期、适用批次、合同条款'})+'</div>':'';
}
function logisticsOption(o){
 const can=o.options?.consolidateAllowed;
 return '<details class="panel" '+(can===true||o.adopted?'open':'')+'><summary>比较两种运输安排</summary><label class="field"><span>按约定允许合运吗？</span><select id="allowCombine">'+
 [['','尚未确认'],['yes','允许比较合运'],['no','合同禁止合运']].map(([k,v])=>'<option value="'+k+'" '+((can===true?'yes':can===false?'no':'')===k?'selected':'')+'>'+v+'</option>').join('')+'</select></label>'+
 '<div id="freightInputs">'+logisticsInputs(o)+'</div><div id="freightOptionResult" role="status">'+logisticsResult()+'</div></details>';
}
function logisticsResult(){
 const o=active(),state=HainanAdvice.freightStatus(o);
 const current=o.adopted?'<p class="hint">'+e(state.text)+'</p>'+btn('withdraw','撤回采纳','history'):'';
 if(o.options?.consolidateAllowed!==true)return current;
 const a=calc().action;
 return '<p class="hint">'+e(a.detail)+'</p>'+current+
  (a.delta!=null&&!state.fresh?btn('adopt',o.adopted?'按现有依据重新采纳':'记录采纳运输安排','check'):'');
}
function updateTransport(){
 const target=$('#freightOptionResult');
 if(!target)return;
 target.innerHTML=logisticsResult();
 const control=target.querySelector('button')||$('#allowCombine');
 control?.focus({preventScroll:true});
 control?.scrollIntoView({block:'center',behavior:'instant'});
}
function routeView(){
 const o=active(),mode=selectedMode();
 const shared=panel('同一张客户订单','<div class="formgrid">'+matInput('客户整批成交价（两方案共用，元）','sale')+matInput('合格交付件数','quantity')+field('交付目的地','destination')+field('交付责任和合同限制','constraint')+'</div>');
 const compare=panel('比较对象',modeControls('routeCompare',mode)+(mode?field('现行方案名称（选填）','route.baseLabel',{placeholder:comparisonModes[mode].baseline}):''));
 const inputs=mode?panel('两种方案的整批成本',(mode==='mainland'?chk('现行方案进口关税按本单料件税率计算','route.useRates'):'<p class="hint">录入现行订单的成本和实际关税；新方案中保持相同的料件、加工和物流可沿用现行金额。</p>')+
 routeTable()+'<details><summary>海南进口关税另有税款依据</summary><div class="formgrid">'+
 field('海南税额依据','route.hDutyBasis',{options:[['','本单试算或加工增值回执'],['independent','另有独立计税依据']]})+
 field('对应税单、文件或凭据位置','route.hDutyProof')+'</div></details><p class="hint">只计入本方承担的成本。可抵扣的进项税额单独处理，物流和税费各计一次。金额未知留空，已确认无费用填 0。</p>'):'';
 return head('整批成本比较','按客户确定的成交价、规格、交付数量和地点，对照两种方案。')+
 '<div class="wrapper">'+topOrder()+'<div id="liveRoutes" class="cost-result-stack">'+routeSummary()+'</div>'+
 '<div class="split cost-edit-layout"><div class="stack">'+compare+shared+inputs+logisticsOption(o)+'<details class="panel"><summary>查看可执行的降本方案</summary>'+advicePanel(o)+'</details></div>'+
 '<aside class="stack"><div data-cost-assistant></div>'+panel('加工增值与本票依据','<p class="hint">按本单成交价核对料件构成、生产工艺、企业备案和单票办理记录。</p>'+navBtn('calc','核对政策条件'))+
 btn('report','查看测算明细','receipt')+'</aside></div></div>';
}
const monitorWords={running:'巡检进行中',ok:'本轮全部成功',partial:'部分来源失败',failed:'巡检失败',interrupted:'上轮中断',current:'最近核对通过',updated:'来源正文已变动',stale:'已过复核期',pending:'尚未核实',portal:'导航入口',cached:'使用缓存',archived:'历史资料',live:'本次已读',conflict:'资料冲突'};
const localDateTime=v=>v&&Number.isFinite(Date.parse(v))?new Date(v).toLocaleString('zh-CN',{hour12:false}):'尚无记录';
function sourceCard(s){
 if(!s)return '';const m=s.monitor,checked=m?.lastSuccessAt||s.checkedAt,origin=s.excerptType==='quote'||s.quote?'原文摘录':'来源说明';
 return '<article class="source"><b>'+e(s.title)+'</b>'+(s.quote||s.summary||s.detail?'<p>'+e(origin+' · '+(s.quote||s.summary||s.detail))+'</p>':'')+'<div class="inline">'+link(s.url,'查看原文')+'<span class="fine">'+e([s.agency,s.clause,s.freshness?monitorWords[s.freshness]:null,checked?'取证 '+localDateTime(checked):'取证时间待核'].filter(Boolean).join(' · '))+'</span></div>'+(m?'<p class="source-monitor">'+e([monitorWords[m.status]||'状态待核','最近尝试 '+localDateTime(m.lastAttemptAt),m.detail].filter(Boolean).join(' · '))+'</p>':'')+(s.scope||s.effectiveFrom||s.expiresAt?'<small>'+e([s.scope,s.effectiveFrom?'生效 '+s.effectiveFrom:'生效日期待核',s.effectiveTo?'有效至 '+s.effectiveTo:'',s.expiresAt?'复核期限 '+s.expiresAt:''].filter(Boolean).join(' · '))+'</small>':'')+'</article>';
}
function monitorOverview(){
 const m=policies?.monitor;if(!m)return '<p class="hint">'+(policyUnavailable?'本次读取巡检记录失败，当前规则附件待核实。':'尚无巡检范围和逐项时间记录，可读取服务端最新快照。')+'</p>';
 const r=m.latestRun||{};
 const stats=m.groups?.map(g=>'<article><b>'+e(g.label)+'</b><span>'+e('核实 '+g.verified+' / '+g.total+'　过期 '+g.stale+'　失败 '+g.failed+'　待查 '+g.pending+'　入口 '+g.portals)+'</span></article>').join('')||'';
 const rule=policyUnavailable?officialRule:(HainanCalc.calculate({}).tax.ruleEvidence||m.ruleEvidence),ruleLabel=rule?.status==='verified'?'当前计算规则附件已核实':rule?.status==='changed'?'核心附件已变，待复核规则':'核心附件待核实';
 return '<p class="evidence-gap"><b>'+e(ruleLabel)+'</b> '+e(rule?.detail||'尚无规则附件的逐项状态。')+'</p>'+(m.ruleEvidence?.candidates||[]).map(c=>sourceCard({title:c.title,url:c.url,detail:c.reason,level:'规则变动待核',checkedAt:null})).join('')+list([['自动巡检间隔',m.intervalHours===0?'此实例已停用':(m.intervalHours??24)+' 小时'],['本轮状态',monitorWords[r.status]||'尚未开始'],['本轮开始时间',localDateTime(r.startedAt)],['本轮完成时间',localDateTime(r.finishedAt)],['最近全部成功',localDateTime(m.lastCompleteAt)],['本轮任务（含入口及公告发现）','尝试 '+(r.attempted??0)+' / 成功 '+(r.succeeded??0)+' / 失败 '+(r.failed??0)]])+'<div class="monitor-grid">'+stats+'</div><p class="hint">'+e(m.rateCoverage||'导航入口记录仅说明访问结果，具体税号、原产地及业务日税率需要单独核验。')+'</p><p>'+e(policies?.ruleStatus||'文件出现变动后，已发布的规则快照保留，待核实后再更新计算。')+'</p>';
}
function quotaForm(){
 return '<form id="quotaLookup"><div class="formgrid"><label class="field"><span>8 位或 10 位税号</span><input name="hs" required maxlength="10" inputmode="numeric" pattern="[0-9]{8}([0-9]{2})?" placeholder="输入商品税号"></label><label class="field"><span>业务日期</span><input type="date" name="businessDate" required value="'+e(active().businessDate||'')+'"></label></div><button class="btn" type="submit">核对配额表</button><p class="hint">本项仅查 2026 年关税配额表。未列入的税号仍须分别核对贸易救济、中止减让及加征措施。</p><div data-quota-result role="status"></div></form>';
}
async function queryQuota(form){
 const button=form.querySelector('button'),out=form.querySelector('[data-quota-result]');button.disabled=true;out.textContent='正在按业务日期核对…';
 try{const q=new URLSearchParams({hs:form.elements.hs.value.trim(),date:form.elements.businessDate.value}),result=await request('policies/quota?'+q);
 const status={listed:'在本表列明',unlisted:'本表未列明',unverified:'资料不足',out_of_period:'不在本表期间',invalid:'输入无效'};
 out.innerHTML='<strong>'+e(status[result.status]||'待核')+'</strong><p>'+e(result.answer)+'</p>'+(typeof result.source==='string'?link(result.source,'配额表来源'):sourceCard(result.source))+'<small>核对记录 '+e(localDateTime(result.checkedAt))+'</small>';
 }catch(err){out.textContent='本次查询未完成。'+err.message;}finally{button.disabled=false;}
}
function policyView(){const tests=HainanCalc.selfTest();return head('政策依据','按适用日期核对政策与资料的更新时间。')+'<div class="wrapper"><div class="split"><div class="stack">'+panel('官网巡检与覆盖',monitorOverview(),btn('refreshPolicy','读取最新记录','history'))+panel('2026 年关税配额表',quotaForm())+panel('核查来源',policies?.sources?.length?policies.sources.map(sourceCard).join(''):'<p class="hint">尚未读取服务端来源。</p>')+'</div><div class="stack">'+panel('现行计算规则',list([['版本',HainanCalc.ruleVersion],['规则快照日期',HainanCalc.asOf]])+HainanCalc.sources.filter(s=>s.region==='海南').map(sourceCard).join('')+'<details><summary>管理员巡检</summary>'+btn('adminScan','立即巡检','history')+'</details>')+panel('离线算例校验','<div class="formresult">'+tests.filter(t=>t.passed).length+' / '+tests.length+' 组比例通过</div><details><summary>查看校验样例</summary>'+list(tests.map(t=>[t.id+' · 期望 '+rate(t.expected),rate(t.actual)]))+'</details>')+'</div></div></div>';}
document.addEventListener('submit',ev=>{if(ev.target.id==='quotaLookup'){ev.preventDefault();queryQuota(ev.target);}});

function futureSum(){const h=HainanCalc.future(active().future);return list([['资金成本减少',money(h.financing)],['扣除新增费用后净影响',money(h.net)]])+'<div class="formresult">研究假设单独留存，不计入本单现行报价。</div>';}
function worldView(){
 const evidence=window.HainanTransitAdvice.sources;
 const questions=['货物在新加坡换船，先问货代什么？','在新加坡暂存，要核对哪种仓库？','出区给新加坡客户提货，要准备什么？'];
 const controls=questions.map(q=>'<button class="btn" data-transit-question="'+e(q)+'">'+e(q)+'</button>').join('');
 const links=[evidence.ftz,evidence.transit,evidence.imports].map(s=>'<li><a href="'+e(s.url)+'" target="_blank" rel="noopener noreferrer">'+e(s.title)+'</a></li>').join('');
 const labels={principal:'当时假设可延后缴纳的金额（元）',days:'天数',annualRate:'年资金成本（%）',extraCost:'额外费用（元）'};
 const prior=active()?.future||{};
 const saved=Object.entries(labels).filter(([key])=>prior[key]!==undefined&&prior[key]!==null&&String(prior[key]).trim()).map(([key,label])=>[label,String(prior[key])]);
 const history=saved.length?'<details><summary>查看此前保存的资金假设</summary><p>这些数字是当时手填的假设，保留在原测算记录里。</p>'+list(saved)+'</details>':'';
 return head('货物经新加坡，该准备什么？','选这批货实际会走的路线，关税小助手会给你一份向货代询价的建议。')+
   '<div class="wrapper">'+panel('货到新加坡后怎么走？','<div class="rowbtns">'+controls+'</div><ul>'+links+'</ul>'+history)+'</div>';
}
function taskRows(){const o=active();if(!o.tasks.length)return '<p class="hint">把待核实事项分给采购、财务或关务。</p>';return o.tasks.map((t,i)=>'<div class="orderrow"><span class="name"><strong>'+e(t.title)+'</strong><small>负责人：'+e(t.owner||'待指派')+'</small></span><button class="btn" data-task="'+i+'">'+e(t.done?'已完成':'待办理')+'</button></div>').join('');}
function historyRows(){const h=active().history||[];if(!h.length)return '<p class="hint">采纳、撤回方案或更新待办后在此保留时间与记录。</p>';return h.slice().reverse().slice(0,12).map(x=>'<div class="source"><b>'+e(x.title)+'</b><p>'+e(x.detail||'')+'</p><span class="fine">'+e(new Date(x.at).toLocaleString('zh-CN'))+'</span></div>').join('');}
function ordersView(){const o=active();return head('我的测算','测算记录保存在这个浏览器。选一笔，就能接着填写或查看结果。')+'<div class="wrapper"><div class="split"><div class="stack">'+panel('已保存的测算',orderPicker(listedOrders(),btn('new','新建','plus',true))+'<div class="flow-actions">'+btn('export','导出这笔测算','download')+btn('import','导入备份','upload')+btn('legacy','读取旧版测算','archive')+'</div><input class="screen-hide" type="file" accept=".json" id="orderFile">')+'<section id="companyResearch"></section>'+panel('财务与办理待办',taskRows(),btn('newTask','添加待办','plus'))+'</div><div class="stack">'+panel('这笔业务',list([['产品',o.product||'待补'],['企业',o.company||'待补'],['最近保存',date(o.updated)],['采纳方案',HainanAdvice.freightStatus(o).text]])+'<div class="flow-actions">'+btn('report','查看测算明细','receipt')+btn('copy','复制为备选','layers')+(o.adopted?btn('withdraw','撤回采纳','history'):'')+'</div>')+panel('变更记录',historyRows())+'</div></div></div>';}
function aiBody(){
 const o=active(), records=(o.inquiryRecords||[]).filter(r=>r.product===o.product);
 if(inquiriesPending.has(o.id))return '<div class="formresult" role="status">正在调查本单公开资料，返回后自动存入本单。</div>';
 if(!records.length)return '<div class="empty">'+ico('book')+'<p>在线查询尚未发起。结果和来源会随这笔测算保存在当前浏览器。</p></div>';
 const levels={live:'已有可核对的官方引文',partial:'查询未完成 · 缺少可核对引文',offline:'在线查询未发起 · 本地参考',failed:'在线查询未完成',notStarted:'在线查询未发起'};
 function record(r){const z=r.result||{};return tag(levels[z.mode]||'在线查询未完成',z.mode==='live'?'green':'amber')+'<h3>'+e(r.question||r.product)+'</h3><p class="question">'+e(z.answer||z.error||'暂未返回结果')+'</p>'+(z.questions?.length?'<h3>下一步需要核实</h3><ul>'+z.questions.map(q=>'<li>'+e(q)+'</li>').join('')+'</ul>':'')+(z.sources||[]).map(sourceCard).join('')+'<p class="fine">'+e(date(r.at))+'</p>';}
 const latest=records[records.length-1], result=latest.result||{};
 const canReview=result.mode==='live'&&result.answer?.trim()&&result.sources?.length;
 const review=canReview?'<p class="hint">调查结果和来源已保存到这笔测算。</p><a class="textbtn" href="'+e(HainanOrderNavigation.deskUrl('calc',o.id))+'">核对本单加工增值明细 →</a>':'';
 return record(latest)+review+(records.length>1?'<details><summary>查看此前 '+(records.length-1)+' 次询单</summary>'+records.slice(0,-1).reverse().map(r=>'<article>'+record(r)+'</article>').join('')+'</details>':'');
}
function aiView(){const o=active();return head('产品资料','查这款产品有哪些要求，看看这单要准备哪些资料。')+'<div class="wrapper">'+topOrder()+'<div class="split">'+panel('查本单产品','<form id="ask"><div class="formgrid">'+'<label class="field full"><span>产品品名</span><input id="askProduct" required minlength="2" maxlength="200" value="'+e(o.product)+'" placeholder="例如：泵用机械密封件"></label>'+'<label class="field full"><span>可公开检索的产品规格（选填）</span><input id="askSpec" value="'+e(o.publicSpec||'')+'" placeholder="材质、用途或公开型号"></label><label class="field full"><span>想调查的问题</span><textarea id="askQ" placeholder="例如：这类零件在海南加工后卖到内地，需要核对哪些政策和工序？">'+e(o.publicQuestion||'')+'</textarea></label></div><p class="hint">仅发送本表中的产品、公开规格和问题。请勿在此输入私人合同条款、报价、客名或完整 BOM。</p><div class="flow-actions"><button class="btn primary" type="submit" '+(inquiriesPending.has(o.id)?'disabled':'')+'>'+ico('spark')+'调查公开信息</button></div></form>')+panel('本单调查记录','<div id="aiOut">'+aiBody()+'</div>')+'</div></div>';}

function render(){if(!N[view])view='calc';
 const currentUrl=new URL(location.href);
 if(!choosingOrder&&hasOrder()&&currentUrl.searchParams.get('order')!==active().id){
  currentUrl.searchParams.set('order',active().id);history.replaceState(history.state,'',currentUrl);
 }
 window.HainanOrderNavigation?.header(choosingOrder?'orders':view,active(),hasOrder());
 if(choosingOrder){
   document.title='选择一笔测算 · 海南税贸';$('#place').textContent='选择一笔测算';
   const saved=listedOrders();
   $('#page').innerHTML=head('我的测算',linkedOrder?'这个浏览器里找不到这笔测算，请从已保存的记录中选择。':'选择想继续的测算，也可以返回填写一笔新业务。')+
     '<div class="wrapper">'+panel('本机已保存',saved.length?orderPicker(saved):'<p>这个浏览器还没有保存过测算。</p>')+'</div>';
   globalThis.HainanCompanion?.refresh();return;
 }$('#place').textContent=N[view][0];document.title=N[view][0]+' · 海南税贸';$('#sidebarNav').innerHTML=['<div class="navlabel">业务工作区</div>','home','calc','routes','orders','<div class="navlabel">调查与依据</div>','ai','policy','world'].map(k=>N[k]?'<a href="#'+k+'" class="navitem '+(k===view?'active':'')+'" '+(k===view?'aria-current="page"':'')+'>'+ico(N[k][1])+N[k][0]+'</a>':k).join('');$('#page').innerHTML=({home,calc:calcView,routes:routeView,orders:ordersView,ai:aiView,policy:policyView,world:worldView})[view]();if(view==='calc'&&globalThis.HainanGuideUI){HainanGuideUI.mount($('#orderGuide'),guideContext());scheduleQuota();}if(view==='orders'&&globalThis.HainanCompany)HainanCompany.mount($('#companyResearch'),active());if(view==='routes'){
  globalThis.HainanAdvice?.bind($('#customAdvice'),active(),()=>{change();refreshCalc();return active();});
  globalThis.HainanGuideUI?.mountCostEditor?.($('[data-cost-assistant]'),guideContext());
 }
 if(view==='home'&&$('#homeAnswer')){refreshHomeProjects(active());refreshSavedDecision(active());}
 globalThis.HainanCompanion?.refresh();
}
window.HainanClassroomOrder={...window.HainanClassroomOrder,reviewCurrent(){
 const id=hasOrder()?active().id:'';
 if(!id)return {emptyLabel:'选择我的一笔测算',open:()=>nav('orders')};
 return {open(target){
  if(!hasOrder()||active().id!==id||!N[target.desk])return;
  function focusReview(){
   if(!hasOrder()||active().id!==id||location.hash!=='#'+target.desk)return;
   const row=active().materials?.findIndex(m=>m.kind==='import')??-1;
   const materialPath={imported:'amount',origin:'origin',dutyMode:'rate'}[target.field];
   const path=materialPath&&row>=0?'materials.'+row+'.'+materialPath:
    {process:'checks.process',exceptions:'checks.exclusions'}[target.field];
   const field=target.desk==='ai'?$('#askProduct'):path?document.querySelector('[data-bind="'+path+'"]'):null;
   if(field){
    if(field.closest('#draftFormColumn')&&!field.getClientRects().length)window.HainanDraftUI?.mobile('form');
    field.closest('details')?.setAttribute('open','');field.focus();
   }
  }
  const changing=location.hash!=='#'+target.desk;
  if(changing)window.addEventListener('hashchange',focusReview,{once:true});
  nav(target.desk);
  if(!changing)focusReview();
 }};
}};
function nav(v){if(!N[v])return;closeMenu();if(location.hash==='#'+v){view=v;render();window.scrollTo(0,0);}else location.hash=v;}
function closeMenu(){$('#side').classList.remove('open');$('#shade').hidden=true;$('#menu').setAttribute('aria-expanded','false');}
function showDialog(title,html){$('#dialogContent').innerHTML='<h2 id="dialogTitle">'+e(title)+'</h2>'+html;const d=$('#dialog');if(!d.open)d.showModal();}
function closeDialog(){if($('#dialog').open)$('#dialog').close();}
function selectOrder(id){if(!st.orders.some(o=>o.id===id))return;choosingOrder=false;st.active=id;persist(true);
 if(active().openingDraft){location.assign(HainanOrderNavigation.journeyUrl(id));return;}
 const url=new URL(location.href);url.searchParams.set('order',id);
 history.replaceState(history.state,'',url);nav('calc');}
function localLog(title,detail,before=null,after=null){const o=active();o.history.push({at:TIME(),title,detail,before,after});change();}
function newDlg(){showDialog('新建一笔测算','<p>先从产品开始，企业资料和成本可以稍后补充。</p><form id="newForm"><div class="formgrid"><label class="field full"><span>产品名称</span><input id="newName" maxlength="200" placeholder="例如：阀门密封圈" required autofocus></label><label class="field full"><span>企业名称（选填）</span><input maxlength="200" id="newCompany"></label><label class="field full"><span>这笔业务要解决什么问题？</span><textarea id="newQuestion" maxlength="1200" placeholder="例如，同一批货在海南加工后交付到宁波，能节省多少成本？"></textarea></label></div><div class="rowbtns"><button class="btn primary" type="submit">开始测算</button></div></form>');}
function norm(o){if(!o||typeof o!=='object'||Array.isArray(o)||typeof o.product!=='string'||!Array.isArray(o.materials))throw Error('备份中缺少产品名称或有效的料件清单。');const b=blank();const fields=['id','product','company','quantity','sale','businessDate','spec','destination','constraint','question','publicSpec','publicQuestion','updated','receipt','receiptProof','materialMin','materialMax'];fields.forEach(k=>{if(['string','number'].includes(typeof o[k]))b[k]=String(o[k]).slice(0,2400);});['checks','measures','options','route','future'].forEach(k=>{if(o[k]&&typeof o[k]==='object'&&!Array.isArray(o[k]))b[k]={...b[k],...o[k]};});b.route.compareMode=historicalMode(o.route);b.materials=o.materials.map(m=>{if(!m||!['import','domestic'].includes(m.kind))throw Error('有料件缺少有效来源。');return {...m};});for(const key of ['tasks','history'])b[key]=Array.isArray(o[key])?o[key].filter(x=>x&&typeof x==='object').slice(-1200):[];b.demo=o.demo===true;b.noDomestic=o.noDomestic===true;b.id=b.id||uid();if(o.openingDraft&&typeof o.openingDraft.story==='string')b.openingDraft={...o.openingDraft,openingDraftId:b.id};if(o.voyage&&typeof o.voyage==='object')b.voyage={...o.voyage};if(o.voyageProgress&&typeof o.voyageProgress==='object')b.voyageProgress={...o.voyageProgress};if(o.voyageBaseDate)b.voyageBaseDate=o.voyageBaseDate;if(o.adopted?.title)b.adopted=o.adopted;if(o.legacy)b.legacy=o.legacy;if(o.cumulative?.enabled)b.cumulative=o.cumulative;if(Array.isArray(o.businessPlans))b.businessPlans=o.businessPlans;if(o.businessLocks&&typeof o.businessLocks==='object')b.businessLocks=o.businessLocks;if(o.appliedBusinessPlan)b.appliedBusinessPlan=o.appliedBusinessPlan;if(o.guide&&typeof o.guide==='object')b.guide=o.guide;if(o.orderDraft)b.orderDraft=HainanOrderDraft.restoreDraft(o.orderDraft,b.id);if(o.reviewHandoff&&typeof o.reviewHandoff==='object')b.reviewHandoff=o.reviewHandoff;if(o.draftComposer&&typeof o.draftComposer==='object')b.draftComposer=o.draftComposer;if(Array.isArray(o.inquiryRecords))b.inquiryRecords=o.inquiryRecords.filter(r=>r&&typeof r==='object'&&r.result&&typeof r.result==='object');
  if(o.exportQuote!==undefined){
    const quote=o.exportQuote;
    if(!quote||typeof quote!=='object'||Array.isArray(quote)||
      !Object.entries(quote).every(([key,value])=>/^[a-z][a-zA-Z0-9]{0,39}$/.test(key)&&
        !['constructor','prototype'].includes(key)&&typeof value==='string'&&value.length<=400))
      throw Error('出口报价内容不完整，请核对原备份。');
    b.exportQuote={...quote};
  }
  if(o.importOffers!==undefined){
    const issue=window.HainanImportOffersStore?.validate(o.importOffers);
    if(issue!=='' )throw Error(issue||'无法核对进口报价，请刷新后重新导入。');
    b.importOffers={...o.importOffers};
  }
  if(o.exportReceivable!==undefined){
    const result=window.HainanReceivable?.assess(o.exportReceivable);
    if(!result?.ok)throw Error(result?.error||'无法核对回款快照，请刷新后重新导入。');
    b.exportReceivable={...o.exportReceivable};
  }
  return b;
}
function exportOrder(o=active()){const blob=new Blob([JSON.stringify({format:'hainan-trade-workbook',version:'1.6',release:document.documentElement.dataset.release,exported:TIME(),review:HainanOrderDraft.reviewSummary(o),order:o},null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='海南税贸-'+(o.product||o.orderDraft?.subject?.product||'测算记录').replace(/[\\/:*?"<>|]/g,'_')+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);}
function legacyImport(){let raw;try{raw=JSON.parse(localStorage.getItem('vr_workbench_v1')||'null');}catch{}if(!Array.isArray(raw?.tickets)||!raw.tickets.length){toast('这个浏览器没有保存过 1.0 版的测算。');return;}showDialog('读取旧版测算','<p>共找到 '+raw.tickets.length+' 笔测算。原始金额以万元换算为元，旧版资格勾选作为历史自述留档。</p><button class="btn primary" id="doLegacy">复制到新版</button>');$('#doLegacy').onclick=()=>{let count=0;for(const t of raw.tickets){if(!t.id||st.orders.some(x=>x.id==='legacy-'+t.id))continue;const o=blank(t.product||'旧版测算',t.company||'');o.id='legacy-'+t.id;const toY=v=>v==null||v===''||!Number.isFinite(Number(v))?'':String(Math.round(Number(v)*1e6)/100);o.sale=toY(t.sales);o.destination=t.dest||'';o.spec=t.flow||'';o.materials=(t.materials||[]).map(m=>({name:m.name||'',hs:m.code||'',kind:m.type==='C'?'domestic':'import',amount:toY(m.amount)}));o.legacy={ticket:t,scenarios:raw.scenarios?.[t.id]||[],units:'万元'};o.demo=/虚构/.test(o.company);o.history.push({title:'从 1.0 复制',detail:'原始测算、方案和当时填写的说明已保留在导出文件中；请补充当前税率和凭证。',at:TIME()});st.orders.push(o);count++;}persist();closeDialog();render();toast('已复制 '+count+' 笔测算。');};}
function guideReport(order, calculation) {
  const verdict=HainanGuide.assessment(order,calculation);
  const items=value=>Array.isArray(value)?value:[];
  const layers=items(verdict.layers).map(layer=>[layer.label,[layer.state,layer.detail].filter(Boolean).join(' · ')]);
  const records=items(order.history).filter(entry=>['应用助手建议','撤销助手填表','确认待报价料件'].includes(entry?.title));
  const inquiries=items(order.inquiryRecords).filter(record=>record?.product===order.product);
  const guidance=items(order.guide?.messages).filter(message=>message?.product===order.product && message.role!=='user');
  const evidence=new Map();
  for(const record of [...inquiries,...guidance]) {
    for(const source of items(record?.result?.sources || record?.sources)) {
      const href=source?.url && cleanUrl(source.url);
      if(href && !evidence.has(href))evidence.set(href,source);
    }
  }
  let html='<h3>本票进口关税判断</h3>'+list(layers);
  if(verdict.next?.length)html+='<p>'+e(verdict.next.map(item=>typeof item==='string'?item:item.label||item.detail||'').filter(Boolean).join('；'))+'</p>';
  if(records.length) {
    html+='<h3>最近填表记录</h3>'+list(records.slice(-8).map(entry=>{
      const fields=items(entry.after).map(field=>field?.label||field?.path).filter(Boolean);
      return [new Date(entry.at).toLocaleString('zh-CN')+'　'+entry.title,
        [entry.detail,fields.join('、')].filter(Boolean).join(' ')];
    }));
  }
  if(evidence.size) {
    html+='<h3>本单咨询依据</h3>'+Array.from(evidence.values()).slice(-6).map(source=>
      '<p>'+link(source.url,source.title||'查看原文')+(source.detail?'　'+e(String(source.detail).slice(0,240)):'')+'</p>'
    ).join('');
  }
  return html;
}
function draftHandoffReport(order){
  const d=order.orderDraft,summary=HainanOrderDraft.reviewSummary(order);if(!d||!summary)return '';
  const show=v=>v==null||v===''?'待核':typeof v==='object'?(v.name?[v.name,{import:'进口',domestic:'境内采购'}[v.kind]||'来源待核',v.amount===''?'金额待核':v.amount+' 元'].join(' · '):v.min+' 至 '+v.max):String(v);
  const state={suggested:'建议，待复核',chosen:'已选工作假设',confirmed:'已复核',pending:'待查',conflict:'原单已变，请复核'};
  const lines=[['成品',summary.product||'待核'],['企业实录',summary.actualCompany||'未录入'],['建议核实的主体',summary.candidateCompany||'资料不足'],['工作草稿版本',String(summary.revision)],['已复核字段',summary.reviewed+' / '+summary.fieldCount],['核验快照',summary.checkedAt],['条件判断',summary.status]];
  let html='<section aria-label="集团专家复核底稿"><h3>整单预测与专家复核选择</h3>'+list(lines);
  if(d.summary)html+='<p>'+e(d.summary)+'</p>';
  html+=summary.notes.map(n=>'<p>'+e(n)+'</p>').join('');
  html+='<p>在本工作台的「我的测算」导入随附的测算备份（JSON），可沿用以下候选、原文和复核记录逐项选择。纸面复核可圈选候选，填写依据后交回。</p>';
  const citations=new Map();
  const allSources=[...(d.sources||[]),...d.fields.flatMap(f=>f.options.flatMap(v=>v.sources||[])),...(d.audit||[]).flatMap(a=>a.sources||[])];
  for(const s of allSources){const url=cleanUrl(s?.url);if(url&&!citations.has(url))citations.set(url,{...s,url,no:citations.size+1});}
  for(const f of d.fields){
    const choice=f.options.find(o=>o.id===f.selectedId);
    html+='<article><h4>'+e(f.label)+' · '+e([HainanOrderDraft.provenance(f).origin,HainanOrderDraft.provenance(f).review].join(' · '))+'</h4><p>'+e('当前候选：'+show(f.value))+'</p>';
    if(f.confirmation)html+='<p>'+e([f.confirmation.kind,f.confirmation.at,f.confirmation.proof].filter(Boolean).join(' · '))+'</p>';
    if(f.conflict)html+='<p>'+e(f.conflict)+'</p>';
    for(const opt of f.options){
      const refs=(opt.sources||[]).map(s=>citations.get(cleanUrl(s.url))?.no).filter(Boolean);
      html+='<p>'+e((opt.id===choice?.id?'◉ ':'○ ')+(opt.label||show(opt.value))+(opt.reason?' · '+opt.reason:'')+(refs.length?'［依据 '+refs.join('、')+'］':''))+'</p>';
      if(opt.quote)html+='<p>原句　'+e(opt.quote)+'</p>';
    }
    html+='<p>□ 确认　□ 改选　□ 待查　　依据或备注 ____________________</p></article>';
  }
  if(d.questions?.length)html+='<h4>仍需企业回答</h4>'+d.questions.map(x=>'<p>'+e(x)+'</p>').join('');
  if(citations.size)html+='<h4>公开依据与正文</h4>'+[...citations.values()].map(s=>'<p>［'+s.no+'］ '+link(s.url,s.title||'公开资料')+'<br>'+e(s.url)+(s.quote||s.detail?'<br>'+e(s.quote||s.detail):'')+'<br>'+e([s.checkedAt?'记录 '+s.checkedAt:'取证日期待核',s.effectiveFrom?'生效 '+s.effectiveFrom:'生效日期待核',s.scope,s.freshness].filter(Boolean).join(' · '))+'</p>').join('');
  const actions={generate:'生成草稿',refresh:'刷新候选',choose:'选择或调整候选',confirm:'确认',pending:'留待查证',undo:'撤销先前选择'};
  if(d.audit?.length)html+='<h4>专家选择记录</h4>'+list(d.audit.map(a=>[a.at,[a.fieldLabel,actions[a.action]||a.action,a.selected,a.proof].filter(Boolean).join(' · ')]));
  else if(d.history.length)html+='<h4>专家选择记录</h4>'+list(d.history.map(h=>[h.at,h.after.label+' · '+(state[h.after.status]||h.after.status)]));
  return html+'</section>';
}
function openReport(){const o=active(),c=calc(),{fig,conditional,recorded}=comparisonFigures(c);showDialog('测算明细','<p>'+e(o.product)+' · '+e(o.company||'企业待填写')+' · '+(o.demo?'虚构演示数据':'本机保存的测算')+'</p>'+list([['业务日期',o.businessDate||'待填写'],['内销价格',money(o.sale===''?null:Number(o.sale))],['计入料件',money(c.tax.materialTotal)],['增值率',HainanCalc.formatValueAddedRate(c.tax.rate,c.tax.pass)],['比例判断',c.tax.pass==null?'待补资料':c.tax.pass?'达标':'未达标'],['资格依据',c.tax.review],['回执',c.tax.receipt],['比较对象',comparisonModes[selectedMode()]?.label||'待选择'],['成本结果依据',HainanGuide.exampleDuty(o)?'测试假设，税款和资格待核':conditional?'条件试算 · 假设本票获准免关税':recorded?'双方均为用户标记的已发生成本':'按当前数据预计'],['现行方案整批成本',money(fig.baseCost)],['海南方案整批成本',money(fig.hCost)],['整批净节省（负值为多花）',money(fig.costSaving)],['相对现行方案的变动（正值为下降）',fig.costPercent===0&&fig.costSaving?(fig.costSaving<0?'升幅':'降幅')+'小于 0.01%':rate(fig.costPercent)],['规则版本',HainanCalc.ruleVersion]])+'<h3>本单料件</h3>'+list(c.tax.lines.map(m=>[m.name,money(m.amount)]))+'<h3>办理与成本</h3>'+scenarioCards(c.route)+costWarnings(c.route)+costFacts(c)+'<p>'+e([...c.tax.issues,...(c.route.costMissing||[])].join('；')||'当前输入已完成计算，办理请核对原始单证。')+'</p>'+draftHandoffReport(o)+guideReport(o,c)+sourceCard(HainanCalc.sources[0])+'<div class="rowbtns no-print">'+btn('print','打印／另存 PDF','download')+btn('export','导出测算数据','download')+'</div>');}
function offerPageUpdate(serverVersion){
 const current=document.documentElement.dataset.release;
 if(current && /^\d+(?:\.\d+){1,3}$/.test(serverVersion) && serverVersion!==current){
  const box=document.getElementById('pageUpdate');
  box.hidden=false;box.dataset.version=serverVersion;
 }
}
document.getElementById('loadRelease').addEventListener('click',()=>{
 const url=new URL(location.href);
 url.searchParams.set('v',document.getElementById('pageUpdate').dataset.version);
 if(url.href===location.href)location.reload();else location.assign(url.href);
});
async function request(path,body,signal){
 const headers={};
 if(body)headers['Content-Type']='application/json';
 if(path==='draft')headers['X-Hainan-Draft-View']='guidance-v1';
 const res=await fetch('api/'+path,{method:body?'POST':'GET',headers,credentials:'same-origin',cache:'no-store',signal,body:body?JSON.stringify(body):undefined});
 offerPageUpdate(res.headers.get('X-Hainan-Workbench-Version'));
 let data;try{data=await res.json();}catch{throw Object.assign(Error('服务响应不可用，请稍后重试。'),{status:res.status});}
 if(!res.ok||data.ok===false)throw Object.assign(Error(data.error||'请求未完成'),{status:res.status,started:data.started,providerStatus:data.providerStatus});
 return data;
}
async function startPolicyScan(){
 try{const result=await request('policies/refresh',{});closeDialog();toast(result.message||'已安排官网巡检。');}
 catch(err){
  if(err.status!==401){toast(err.message);return;}
  showDialog('管理员巡检','<form id="adminScanAuth"><label class="field"><span>管理员访问码</span><input type="password" id="adminCode" autocomplete="off" required></label><p id="adminErr" role="status"></p><button class="btn primary">验证并发起巡检</button></form>');
 }
}
function queryError(err){if(err instanceof TypeError)return '无法连接查询服务，请检查网络后重试。';if(err.status===401||err.status===403)return '查询请求未获处理，请稍后重试。';return err.message||'服务暂时未返回查询结果。';}
function captureInquiry(publicSend){
 const product=$('#askProduct').value.trim(),spec=$('#askSpec').value.trim(),question=$('#askQ').value.trim();
 if(!product){toast('请先填写产品品名。');return null;}
 if(publicSend){const blocked=HainanGuideUI.publicIssue(active(),[product,spec,question]);if(blocked){toast(blocked);return null;}}
 if(product!==active().product){const created=blank(product);st.orders.unshift(created);st.active=created.id;}
 const o=active();o.publicSpec=spec;o.publicQuestion=question;saveOrder(o);return {o,product,spec,question};
}
async function ask(){
 const entry=captureInquiry(true);if(!entry)return;const {o,product,spec,question}=entry,id=o.id;
 if(inquiriesPending.has(id))return;inquiriesPending.add(id);render();
 let result;try{result=await request('inquire',{product,spec,question});}
 catch(err){result={error:queryError(err),mode:err.status===400||err.started===false?'notStarted':'failed',sources:[]};}
 finally{inquiriesPending.delete(id);}
 const target=byId(id);if(!target)return;(target.inquiryRecords??=[]).push({at:TIME(),product,spec,question,result});saveOrder(target);
 if(active().id===id&&view==='ai'){const button=$('#ask button');if(button)button.disabled=false;if($('#aiOut')&&$('#askProduct')?.value.trim()===product)$('#aiOut').innerHTML=aiBody();}
 if(active().id===id&&view==='calc')HainanGuideUI.refresh();
}
function doAct(a){const o=active();switch(a){
 case 'refreshHome':{const text=homeQuestion(o),mode=selectedMode(o);if(text)submitHome(text,mode,true);break;}
 case 'refreshProjects':{const key=projectLookupKey(o);if(projectLookups.get(key)?.status==='failed')projectLookups.delete(key);refreshHomeProjects(o);break;}
case 'showDemo':{
 const existing=st.orders.find(v=>v.id==='v16-example');
 const demo=existing||example();if(!existing)st.orders.push(demo);
 st.active=demo.id;persist();nav('routes');break;}
case 'startOrderDraft':startRealDraft();break;case 'goAdvice':$('#customAdvice')?.scrollIntoView({behavior:'smooth',block:'start'});break;case 'new':newDlg();break;case 'adminScan':startPolicyScan();break;case 'addMat':o.materials.push({kind:'import',name:'',amount:'',rate:''});change();render();break;
case 'addUp':{const j=o.cumulative;if(!j.materials)j.materials=[];j.materials.push({kind:'import',name:'',amount:''});change();render();break;}
case 'matFile':$('#matFile').click();break;case 'import':$('#orderFile').click();break;case 'legacy':legacyImport();break;case 'export':exportOrder();break;case 'report':openReport();break;case 'print':window.print();break;
case 'copy':{const j=norm(JSON.parse(JSON.stringify(o)));j.id=uid();j.product=(o.product||'产品')+'（备选）';j.adopted=null;delete j.guide;delete j.orderDraft;delete j.draftComposer;delete j.inquiryRecords;delete j.publicSpec;delete j.publicQuestion;j.updated=TIME();j.history.push({at:TIME(),title:'复制为备选',detail:'来源：'+o.product});st.orders.unshift(j);selectOrder(j.id);toast('已将备选方案另存为一笔测算。');break;}
case 'newTask':showDialog('添加办理待办','<p>'+e(o.product)+'</p><form id="taskForm"><div class="formgrid"><label class="field full"><span>待补材料或行动</span><input id="taskTitle" maxlength="400" required></label><label class="field full"><span>负责人</span><input id="taskOwner" maxlength="100" placeholder="例如：财务"></label></div><div class="rowbtns"><button class="btn primary">保存待办</button></div></form>');break;
case 'adopt':{
 const c=calc();
 if(o.options?.consolidateAllowed!==true||c.action.delta==null){toast('请核实合运许可并补齐费用。');break;}
 if(HainanAdvice.freightStatus(o).fresh)break;
 const before=o.adopted||null;
 const after={title:c.action.title,at:TIME(),result:c.action.delta,ruleVersion:HainanCalc.ruleVersion,
   route:JSON.parse(JSON.stringify(o.route||{})),options:{...o.options},freightBasis:HainanAdvice.freightBasis(o)};
 o.adopted=after;
 localLog('采纳方案',after.title+' · 合运相对分运差额 '+money(after.result),before,after);
 updateTransport();toast('已将采纳依据保存在变更记录中。');break;
}
case 'withdraw':{const before=o.adopted;if(!before)break;o.adopted=null;localLog('撤回采纳',before.title,before,null);if(view==='routes')updateTransport();else render();break;}
case 'refreshPolicy':refreshPolicy();break;
}}
async function readPolicies(announce=false){
 const ticket=++policyRead;lastPolicyRead=Date.now();
 try{
  const response=await request('policies');if(ticket!==policyRead)return;
  policies=response;policyUnavailable=false;officialRule=response.monitor?.ruleEvidence||{status:'unverified',detail:'此记录缺少规则附件的核验状态。'};
  if(announce)toast('已读取服务端规则核查记录。');
 }catch(err){
  if(ticket!==policyRead)return;policyUnavailable=true;officialRule={status:'unverified',detail:'当前未能读取规则附件的官网核验状态。最近记录可供复核。'};if(announce)toast(err.message);
 }
 HainanCalc.setRuleEvidence?.(officialRule);
 if(view==='policy')render();else if(view==='home'){updateHomeAnswer(active().id);refreshHomeProjects(active());}else if(view==='calc'||view==='routes')refreshCalc();
}
function refreshPolicy(){return readPolicies(true);}
async function importFile(input){const f=input.files?.[0];if(!f)return;const id=st.active;try{const workbook=input.id==='orderFile';
 const limit=workbook?24:6;if(f.size>limit*1024*1024)throw Error('文件超过 '+limit+' MB，请分批导入。');
 if(workbook){
   const data=JSON.parse(await f.text());
   if(data.format!=='hainan-trade-workbook'||!['1.1','1.2','1.3','1.4','1.5','1.5.1','1.6'].includes(data.version))throw Error('请选择本工作台导出的测算备份（JSON）。');
   const o=norm(data.order),existing=st.orders.find(t=>t.id===o.id),review=o.orderDraft;
   const stable=(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v;
   if(existing&&JSON.stringify(norm(existing),stable)===JSON.stringify(o,stable)){
     selectOrder(existing.id);if(review)nav('calc');toast('此备份与已保存的测算一致，已打开原记录。');return;
   }
   const name=o.product||review?.subject?.product||'未命名测算';
   const detail=review?' · '+review.fields.length+' 项复核字段 · 草稿版本 '+review.revision:'';
   showDialog(existing?'导入这笔测算的复核副本':'导入测算备份','<p>'+e(name)+' · '+o.materials.length+' 项实录料件'+e(detail)+'</p>'+(existing?'<p>这个浏览器已保存过这笔测算。创建独立复核副本将保留双方的实录、候选和选择。</p>':'')+'<button class="btn primary" id="okImport">'+(existing?'导入为独立复核副本':'确认导入')+'</button>');
   $('#okImport').onclick=()=>{
     if(st.orders.some(t=>t.id===o.id)){
       const original=o.id;o.id=uid();
       if(o.orderDraft)o.orderDraft=HainanOrderDraft.restoreDraft(o.orderDraft,original,o.id);
       for(const proposal of o.guide?.proposals||[])if(proposal.orderId===original)proposal.orderId=o.id;
       if(o.guide?.undo?.orderId===original)o.guide.undo.orderId=o.id;
       o.reviewHandoff={sourceOrderId:original,exportedAt:data.exported||'',receivedAt:TIME()};
     }
     st.orders.push(o);closeDialog();selectOrder(o.id);if(o.orderDraft){nav('calc');toast('已导入复核草稿，可继续逐项选择。');}else toast('已导入测算记录。');
   };
 }
else{if(!globalThis.HainanImport)throw Error('导入组件未加载，请刷新或手工录入。');const rows=await HainanImport.readMaterials(f);if(!Array.isArray(rows)||!rows.length)throw Error('没有可录入的料件行。');if(id!==st.active)return;showDialog('核对导入料件','<p>将 '+rows.length+' 项料件追加到“'+e(active().product)+'”。请先核对金额单位与来源。</p>'+list(rows.map(r=>[(r.kind==='import'?'进口 · ':'境内 · ')+(r.name||'未命名'),(r.amount==null||String(r.amount).trim()===''?'待填':money(Number(r.amount)))]))+'<div class="flow-actions"><button class="btn primary" id="okImport">核对并追加</button></div>');$('#okImport').onclick=()=>{if(id!==st.active)return;for(const item of rows)if(item.kind==='domestic'&&!item.taxBasis)item.taxBasis=String(item.vatRate??'').trim()?'gross':'unknown';active().materials.push(...rows);change();closeDialog();render();toast('已追加料件，可继续核对与修正。');};}}catch(err){toast(err.message||'无法读取文件');}finally{input.value='';}}
document.addEventListener('click',ev=>{const el=ev.target.closest('button,a');if(!el)return;if(el.dataset.nav){nav(el.dataset.nav);return;}if(el.dataset.act){doAct(el.dataset.act);return;}if(el.dataset.order){selectOrder(el.dataset.order);return;}if(el.dataset.transitQuestion){window.HainanCompanion?.open(el.dataset.transitQuestion);return;}if(el.dataset.remove!==undefined){const i=Number(el.dataset.remove);const container=val(el.dataset.array==='cumulative.materials'?'cumulative.materials':'materials');const row=container[i];if(!row)return;if(row.name||row.amount){showDialog('移除本行料件','<p>从这批货的料件中移除 '+e(row.name||'该行料件')+'？</p><button id="removeRow" class="btn primary">确认移除</button>');$('#removeRow').onclick=()=>{container.splice(i,1);change();closeDialog();render();};}else{container.splice(i,1);change();render();}return;}if(el.dataset.task!==undefined){const task=active().tasks[Number(el.dataset.task)];if(!task)return;const old=task.done;task.done=!old;localLog('更新待办',task.title+' · '+(task.done?'已完成':'待办理'),old,task.done);render();}});
document.addEventListener('input',ev=>{const el=ev.target;if(el.id==='homeScenario'){
 homeDraft.text=el.value;
 if(!homeDraft.manual){homeDraft.mode=globalThis.HainanGuide?.suggestCompareMode?.(el.value)||'';
  document.querySelectorAll('input[name="homeCompare"]').forEach(r=>r.checked=r.value===homeDraft.mode);}
 return;
}if(el.id==='orderSearch'){$('#orderItems').innerHTML=orderRows(listedOrders(el.value))||'<div class="empty">没有找到符合条件的测算。</div>';return;}if(el.id==='askProduct'){const changed=el.value.trim()!==active().product;if(changed&&!el.dataset.different){$('#askSpec').value='';$('#askQ').value='';}if(!changed&&el.dataset.different){$('#askSpec').value=active().publicSpec||'';$('#askQ').value=active().publicQuestion||'';}el.dataset.different=changed?'1':'';$('#ask button').disabled=!changed&&inquiriesPending.has(active().id);$('#aiOut').innerHTML=changed?'<p class="hint">提交后会为这个产品另开一笔测算。</p>':aiBody();return;}if(el.dataset.bind==='product')return;if(!el.dataset.bind||el.tagName==='SELECT'||el.type==='checkbox')return;
 const costKey=/^route\.((?:base|h)(?:Material|Processing|Logistics|Other|Duty))$/.exec(el.dataset.bind);
 if(costKey&&active().route.costBasis?.[costKey[1]]){
  delete active().route.costBasis[costKey[1]];
  const source=el.closest('.cost-entry')?.querySelector('select');if(source)source.value='';
 }
 prepareDomesticChange(el.dataset.bind,el.value);prepareExclusionChange(el);set(el.dataset.bind,el.value);
 if(el.dataset.bind.startsWith('options.')||['quantity','destination','constraint','sale'].includes(el.dataset.bind)){
  globalThis.HainanAdvice?.reviewSelections(active());
  if(!el.dataset.bind.startsWith('options.'))globalThis.HainanAdvice?.refresh($('#customAdvice'),active());
 }
 change();refreshCalc();});
function refreshCalc(){
 globalThis.HainanCompanion?.refresh();
 refreshExclusions();
 if($('#liveTax'))refreshDomesticRows();
 document.querySelectorAll('[data-line-quota]').forEach(button=>{const m=val(button.dataset.lineQuota),look=m?.quotaLookup;if(look&&(look.date!==active().businessDate||look.hs!==String(m.hs||'').trim()))button.nextElementSibling.textContent='税号或日期已变，请重新核查。';});if($('#freightOptionResult'))$('#freightOptionResult').innerHTML=logisticsResult();if($('#liveRoutes'))$('#liveRoutes').innerHTML=routeSummary();if($('#calcBatchCost'))$('#calcBatchCost').innerHTML=calcPageCosts(calc());if($('#liveTax')){$('#liveTax').innerHTML=calcSummary();HainanGuideUI.update();}if($('#futureSum'))$('#futureSum').innerHTML=futureSum();}
document.addEventListener('change',ev=>{const el=ev.target;if(el.name==='homeCompare'){
 homeDraft.mode=el.value;homeDraft.manual=true;return;
}if(el.name==='routeCompare'){
 switchMode(active(),el.value);change();render();return;
}if(el.dataset.bind==='product'){
 const product=el.value.trim(),old=active();if(!product){el.value=old.product;toast('请填写实际产品名称。');return;}
 if(product!==old.product){const created=blank(product);st.orders.unshift(created);st.active=created.id;persist();render();toast('已为新产品另开一笔测算，原产品和调查记录可在「我的测算」中找到。');}return;
}if(el.type==='file'){importFile(el);return;}if(el.id==='allowCombine'){
 active().options.consolidateAllowed=el.value===''?null:el.value==='yes';
 HainanAdvice.reviewSelections(active());change();
 $('#freightInputs').innerHTML=logisticsInputs(active());
 refreshCalc();return;
}if(el.dataset.bind&&(el.tagName==='SELECT'||el.type==='checkbox')){prepareDomesticChange(el.dataset.bind,el.type==='checkbox'?el.checked:el.value);prepareExclusionChange(el);set(el.dataset.bind,el.type==='checkbox'?el.checked:el.value);change();if(el.dataset.bind.endsWith('.kind')||el.dataset.bind==='route.useRates'||el.dataset.bind==='cumulative.enabled')render();else refreshCalc();}});
document.addEventListener('submit',async ev=>{const f=ev.target;if(f.id==='homeInquiry'){
 ev.preventDefault();const raw=$('#homeScenario').value.trim();
 if(!raw){$('#homeScenario').focus();return;}
 if(!homeDraft.mode){const first=f.querySelector('input[name="homeCompare"]');first.focus();toast('请选择要比较的两种方案。');return;}
 submitHome(raw,homeDraft.mode);return;
}if(f.id==='newForm'){ev.preventDefault();const p=$('#newName').value.trim();if(!p)return;const o=blank(p,$('#newCompany').value.trim());o.question=$('#newQuestion').value.trim();st.orders.unshift(o);st.active=o.id;persist();closeDialog();nav('calc');toast('这笔测算已保存在当前浏览器。');}else if(f.id==='taskForm'){ev.preventDefault();const title=$('#taskTitle').value.trim();if(!title)return;const owner=$('#taskOwner').value.trim();active().tasks.push({title,owner,done:false,at:TIME()});localLog('新增办理待办',title+' · '+(owner||'待指派'));closeDialog();render();}else if(f.id==='adminScanAuth'){ev.preventDefault();const button=f.querySelector('button');button.disabled=true;try{await request('session',{code:$('#adminCode').value});await startPolicyScan();}catch(err){if($('#adminErr'))$('#adminErr').textContent=err.message;}finally{button.disabled=false;}}else if(f.id==='ask'){ev.preventDefault();ask();}});
$('#menu').onclick=()=>{const visible=!$('#side').classList.contains('open');$('#side').classList.toggle('open',visible);$('#shade').hidden=!visible;$('#menu').setAttribute('aria-expanded',String(visible));};$('#shade').onclick=closeMenu;
$('#dialog').addEventListener('click',ev=>{const d=$('#dialog'),b=d.getBoundingClientRect();if(ev.target===d&&(ev.clientX<b.left||ev.clientX>b.right||ev.clientY<b.top||ev.clientY>b.bottom))closeDialog();});
document.addEventListener('keydown',ev=>{if(ev.key==='Escape')closeMenu();});window.addEventListener('hashchange',()=>{view=location.hash.slice(1)||'calc';closeMenu();render();window.scrollTo(0,0);if(view==='policy'&&Date.now()-lastPolicyRead>60000)readPolicies();});
view=location.hash.slice(1)||'calc';hydrate();HainanGuideUI.connectDesk(guideContext());render();readPolicies();
if(view==='calc'&&linkedOrder&&new URL(location.href).searchParams.get('review')==='chain'){
 requestAnimationFrame(()=>{
  if(view!=='calc'||!hasOrder()||active().id!==linkedOrder||!active().cumulative?.enabled)return;
  const first=calc().tax.chainPending?.[0];
  const path=first==='保税累计适用范围'?'eligible':first==='上游累计码'?'carryCode':'jointFiling';
  const field=document.querySelector('[data-bind="cumulative.'+path+'"]');
  if(!field)return;
  if(!field.getClientRects().length)window.HainanDraftUI?.mobile('form');
  field.closest('details')?.setAttribute('open','');
  field.focus({preventScroll:true});field.scrollIntoView({block:'center',behavior:'instant'});
 });
}
const checkPolicyAge=()=>{if(document.hidden)return;if(Date.now()-lastPolicyRead>15*60000)readPolicies();if(view==='home')refreshHomeProjects(active());};
window.addEventListener('focus',checkPolicyAge);document.addEventListener('visibilitychange',checkPolicyAge);setInterval(checkPolicyAge,60000);
})();
