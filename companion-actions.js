/* Resolve assistant actions against the visitor's current page at execution time.
   Values and commands stay in this tab. Page handlers own validation and saving. */
window.HainanPageActions = (() => {
  'use strict';
  const fields='input:not([type=hidden],[type=file],[type=password],[type=submit],[type=button],[type=reset],[type=image]),textarea,select';
  const selectable='[data-course-setting],[data-course-open],[data-threshold-case],[data-duty-mode],[data-compare-pick],[data-flow],[data-condition][data-answer],[data-triage-process],[data-process],[data-document-mode],[data-role-case],#goods button[data-id],#rates button,[data-course-lesson]';
  const navigation='[data-dview],[data-guide-menu],[data-action="add-line"],[data-action="add-duty"],[data-act="addMat"],[data-act="addUp"],[data-act="goAdvice"],[data-course-action="explore"],[data-course-action="exercise"],[data-course-action="check"],[data-course-action="practice"],[data-step],[data-nav],[data-trade-launch],[data-classroom-launch],[data-role-select],[data-lead-all],[data-lead-detail],[data-lead-quote],[data-lead-supply],[data-lead-route],[data-course-action="map"],[data-course-action="next"],[data-course-action="close"],[data-lead-close],[data-trade-close],[data-action="back"],[data-action="next"]';
  const exclude='#tariff-companion,[data-companion-exclude],[inert],[hidden],[aria-hidden=true]';
  const readable='h1,h2,h3,h4,legend,summary,[role=heading],.question-help-trigger';
  const compact=s=>String(s||'').normalize('NFKC').trim().replace(/\s+/gu,' ');
  const norm=s=>compact(s).toLowerCase().replace(/[\s，。！？?：:“”「」·/（）()、%→↓↗]/gu,'');
  const text=el=>compact(el?.textContent);
  const short=(s,n)=>s.length>n?s.slice(0,n)+'…':s;
  const journeys=['业务描述','销售去向与加工工序','进口料件','境内采购','整批内销价','加工增值率','享惠条件核对','整批成本与报价','本批测算报告'];
  const pages=[
    ['story','主测算','业务描述 自己的订单 销售去向 进口料件 境内采购 生产企业 备案 加工工序'],
    ['routes','路线比较','进口料件金额 境内采购金额 内销成交价 内地进口税率 运输 仓储 一次性投入 年批次 资金利率'],
    ['compare','采购项目两条送货路线','直达 经海南 项目路线 假设减免'],
    ['leads','采购公告','招标 供应商 厂家 毛利 交付 运费 询价'],
    ['trade','商品税则与监管','商品编码 税号 HS 归类 原产地 查询方向 许可证'],
    ['classroom','关税小课堂','课程 练习 课堂 选项 答题'],
    ['evolution','资料更新与复核','政策来源 档案 更新记录 复核回执'],
    ['desk:home','专业台 · 测算摘要','本单摘要'],
    ['desk:calc','专业台 · 加工增值测算','成品 生产企业 料件 单价 数量 税率'],
    ['desk:routes','专业台 · 整批成本比较','现行方案 海南方案 物流 加工费 运费'],
    ['desk:orders','我的测算','已保存的订单 草稿'],
    ['desk:ai','专业台 · 产品资料','品名 规格 型号 调查'],
    ['desk:policy','专业台 · 政策依据','原文 证据 适用条件'],
    ['desk:world','专业台 · 新加坡转运与提货','新加坡 海关 目的地']
  ];
  function shown(el){
    if(!el.isConnected||el.closest(exclude))return false;
    if(el.matches('input') && /password|one-time-code|cc-|auth|token|secret|api.?key/i.test([el.autocomplete,el.name,el.id].join(' ')))return false;
    if(el.getClientRects().length && getComputedStyle(el).visibility!=='hidden')return true;
    // Closed details still have a rendered summary. Other hidden branches are unavailable.
    const folded=el.closest('details:not([open])');
    if(!folded)return false;
    for(let node=el;node;node=node.parentElement){
      const style=getComputedStyle(node);
      if(style.display==='none'||style.visibility==='hidden')return false;
    }
    return true;
  }
  function caption(el) {
    if(!el)return '';
    const copy=el.cloneNode(true);
    copy.querySelectorAll('input,select,textarea,button,svg,small,details').forEach(n=>n.remove());
    return text(copy);
  }
  function label(el,spec) {
    return compact(el.getAttribute('aria-label')||el.dataset.quoteLabel||caption(el.labels?.[0])||
      spec?.title||el.getAttribute('placeholder')||caption(el)||el.title||'');
  }
  function owned(scope){
    return scope?.startsWith('order:') && !scope.startsWith('order:procurement-preview:') ? scope.slice(6) : '';
  }
  function locationFor(id,scope){
    const order=owned(scope);
    const url=new URL(id.startsWith('desk:')?'desk.html':id==='routes'?'routes.html':'./',location.href);
    if(order)url.searchParams.set('order',order);
    if(id.startsWith('desk:'))url.hash=id.slice(5);
    else if(id==='leads')url.hash='lead-title';
    else if(id!=='routes'){
      url.searchParams.set(({classroom:'classroom',trade:'lookup',evolution:'evolution'})[id]||'journey','1');
    }
    return url;
  }
  function readControls(host,view){
    const rows=[];
    for(const el of host.querySelectorAll([fields,selectable,navigation,readable,'button,a[href]'].join(','))){
      if(!shown(el))continue;
      const field=el.matches(fields);
      const spec=(field && view?.adapter?.fieldSpec?.(el))||window.HainanQuestionHelp?.forElement?.(el);
      const title=label(el,spec);
      if(!title)continue;
      const group=el.closest('fieldset,[role=group],[data-condition-row],.lead-detail,.lead-card,.matrow');
      const groupTitle=compact(group?.getAttribute('aria-label')||text(group?.querySelector('legend,h3,h2,.mathead strong')));
      const row=el.dataset.lineNum;
      const path=[groupTitle!==title?groupTitle:'',row===undefined?'':'第'+(Number(row)+1)+'行'].filter(Boolean).join(' · ');
      const kind=field?'field':el.matches(selectable)?'choice':el.matches(navigation)?'control':'read';
      const options=el.tagName==='SELECT' ? [...el.options].map(o=>o.label) : [];
      const tip=compact(spec?.tip||el.dataset.quoteTip||el.getAttribute('title')||
        el.getAttribute('aria-describedby')?.split(/\s+/).map(id=>text(document.getElementById(id))).join(' ')||
        (el.tagName==='SUMMARY'?caption(el.parentElement?.querySelector('p')):''));
      rows.push({el,title,path,kind,options,tip,keys:spec?.title||'',example:spec?.example});
    }
    const totals=new Map(),counts=new Map();
    for(const r of rows){const k=r.path+'|'+r.kind+'|'+r.title;totals.set(k,(totals.get(k)||0)+1);}
    for(const r of rows){
      const k=r.path+'|'+r.kind+'|'+r.title;
      if(totals.get(k)>1){const n=(counts.get(k)||0)+1;counts.set(k,n);r.path=[r.path,'第'+n+'处'].filter(Boolean).join(' · ');}
    }
    return rows;
  }
  function score(row,query){
    const q=norm(query), name=norm(row.title), path=norm(row.path), aliases=norm(row.keys);
    if(!q)return 1;
    if(name===q)return 100;
    if(aliases===q)return 96;
    if((path+name)===q)return 99;
    if(name.includes(q))return 80;
    if(path && (path+name).includes(q))return 70;
    if(row.options?.some(o=>norm(o).includes(q)))return 58;
    if(aliases.includes(q))return 54;
    const words=compact(query).split(/\s+/);
    if(words.length>1 && words.every(part=>(path+name+aliases).includes(norm(part))))return 50;
    return row.kind!=='field' && norm(row.tip).includes(q)?22:0;
  }
  function reveal(el){
    for(let p=el.parentElement;p;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true;
    el.scrollIntoView({block:'center',behavior:'instant'});
    if(!el.matches('a,button,input,textarea,select,summary,[tabindex]'))el.tabIndex=-1;
    el.focus({preventScroll:true});
    el.animate?.([{outline:'3px solid #38bfa0',outlineOffset:'3px'},{outlineColor:'transparent'}],
      {duration:matchMedia('(prefers-reduced-motion: reduce)').matches?0:900});
  }
  const statusOf=el=>el.matches(':disabled,[aria-disabled=true],[aria-readonly=true]')||el.readOnly;
  const valueOf=el=>el.matches('[type=radio],[type=checkbox]')?(el.checked?'已选':'未选'):
    el.tagName==='SELECT'?el.selectedOptions[0]?.label||'':el.value;
  function fill(row,raw,view) {
    const el=row.el, before=valueOf(el);
    if(statusOf(el))return '“'+row.title+'”当前只读或尚未解锁。';

    if(el.matches('[type=radio],[type=checkbox]')){
      if(!/^(选中|勾选|是|取消勾选|取消选择|否)$/.test(raw))return '请指明选中或取消勾选。';
      const want=!/取消|否/.test(raw);
      if(el.type==='radio'&&!want)return '请选择同组里的另一项。';
      if(el.checked!==want)el.click();
      if(!el.isConnected)return '页面已重新渲染，请核对“'+row.title+'”当前显示的选择。';
      if(el.checked!==want)return '页面未接受这次选择。';
      return '“'+row.title+'”'+(want?'已选中。':'已取消勾选。');
    }
    const isSelect=el.tagName==='SELECT';
    let value=raw;
    if(isSelect){
      const matches=[...el.options].filter(o=>norm(o.label)===norm(raw)&&!o.disabled&&!o.closest('optgroup:disabled'));
      if(matches.length!==1)return '可选值为“'+row.options.join('”、“')+'”。请使用完整选项名称。';
      value=matches[0].value;
    }else{
      if(el.maxLength>=0 && raw.length>el.maxLength)return '这一栏最多允许 '+el.maxLength+' 个字符。';
      const numeric=el.type==='number'||['decimal','numeric'].includes(el.inputMode);
      // Unsupported currency strings must never be silently converted into another unit.
      if(numeric && /[元%％]$/.test(value)){
        const unit=compact(el.parentElement?.querySelector(':scope > span:last-child')?.textContent || '');
        if((/元$/.test(value)&&(/人民币元|（元|\(元/.test(row.title)||unit==='元'))||
           (/[％%]$/.test(value)&&(unit==='%'||/[%％]/.test(row.title))))value=value.slice(0,-1).trim();
      }
      if(numeric && !/^-?\d+(?:\.\d+)?$/.test(value))return '请按该栏单位输入数字，金额和币种分开填写。';
      const probe=el.cloneNode();
      probe.value=value;
      if(probe.value!==value || !probe.validity.valid)return '这个值不符合“'+row.title+'”的填写要求。'+probe.validationMessage;
      const issue=view?.adapter?.inputIssue?.(el,value);
      if(issue)return issue;
    }
    if(before!==(isSelect?raw:value)){
      el.value=value;
      el.dispatchEvent(new Event('input',{bubbles:true}));
      if(el.isConnected)el.dispatchEvent(new Event('change',{bubbles:true}));
    }
    if(!el.isConnected)return '已向页面提交“'+row.title+'”的修改，请以刷新后的表单为准。';
    if(el.getAttribute('aria-invalid')==='true'||!el.validity.valid)return '页面提示该值无效，请按字段说明核对。';
    if(el.value!==value)return '页面采用的值为“'+valueOf(el)+'”。请核对该栏的计量单位。';
    return '“'+row.title+'”由“'+(before||'空白')+'”改为“'+raw+'”。';
  }
  function parse(raw){
    // Hypothetical questions and negated requests belong to normal conversation.
    const s=raw.trim().replace(/[。！!]+$/,'').replace(/^(?:请|帮我|请帮我|麻烦)(?:帮我)?/,'');
    if(/(?:如果|假如|假设|要是)|(?:不要|先别|不用|别)(?:动|改|写|填|选|勾)|会怎样|会怎么样|再决定/.test(s))return null;
    let direct=s.match(/^(?:请问)?(.{1,48}?)(?:这一栏|这个选项)?(?:怎么填|怎么选|是什么意思)[？?]?$/u);
    if(direct && !['这里','这格','这一栏','这个','这一步'].includes(direct[1]))return {op:'fieldHelp',key:direct[1]};
    if(/[？?]|(?:怎么|怎样|如何|能否|可以吗|是否)/.test(s))return null;
    if(s==='下一步'||s==='上一步')return {op:'stepMove',key:s};
    let m=s.match(/^(?:把|将)?(.{1,75}?)(?:这一栏|一栏)?(?:改为|改成|填为|填入|填写为|设为|设置为|选为|选成)\s*(.+)$/u);
    if(m)return {op:'fill',key:m[1],value:m[2].trim()};
    m=s.match(/^(勾选|取消勾选|选中|选择)\s*(.+)$/u);
    if(m)return {op:'choose',key:m[2],value:m[1]};
    m=s.match(/^(全站搜索|搜索字段|搜索|查找|定位|打开页面|跳到|打开|解释字段|解释选项)\s*(.+)$/u);
    if(m)return {op:/解释/.test(m[1])?'help':/打开|跳到/.test(m[1])?'open':m[1]==='定位'?'locate':'search',key:m[2]};
    return null;
  }
  function mount({root,current,scope,open,close,ask}){
    const panel=root.querySelector('#companion-panel');
    const box=document.createElement('section');
    box.className='companion-actions';
    box.innerHTML='<button type="button" data-site-toggle aria-expanded="false" aria-controls="assistant-site-tools">全站查找与操作</button><div id="assistant-site-tools" hidden><label>查页面、字段或选项<input type="search" autocomplete="off" placeholder="例如：运费、原产地、关税小课堂"></label><div data-site-results></div><p data-site-status role="status"></p></div>';
    panel.querySelector('[data-companion-scroll]').after(box);
    const toggle=box.firstElementChild, area=toggle.nextElementSibling;
    const search=area.querySelector('input'), list=area.querySelector('[data-site-results]'), status=area.lastElementChild;
    area.insertBefore(status,list);
    const host=()=>root.closest('dialog')||document;
    let library=[], loading, pending, refreshFrame;
    const button=(name,run)=>{
      const b=document.createElement('button');b.type='button';b.textContent=name;b.addEventListener('click',run);return b;
    };
    const local=()=>readControls(host(),current());
    const identity=()=>[scope(),location.pathname,location.search,location.hash,document.body.dataset.page,root.parentElement?.id].join('|');
    function loadLibrary(){
      if(!loading)loading=fetch('assistant-site-index.json').then(r=>{
        if(!r.ok)throw Error(String(r.status));return r.json();
      }).then(index=>{
        library=index.map(row=>({...row,kind:'reference'}));
        if(!area.hidden&&!pending&&!list.contains(document.activeElement))render(search.value);
      }).catch(()=>{loading=null;status.textContent='跨页字段目录暂未载入，仍可查本页。';});
    }
    function catalog(){
      return [...pages.map(([id,title,keys])=>({kind:'page',id,title,keys,path:'站内入口'})),
        ...journeys.map((title,step)=>({kind:'step',id:'story',title,path:'主测算 · 第'+(step+1)+'页',step})),...library];
    }
    function matches(q,all=true){
      const entries=local();
      if(all && q)entries.push(...catalog());
      const sorted=entries.map(row=>({row,s:score(row,q)})).filter(x=>x.s>0).sort((a,b)=>b.s-a.s);
      const seen=new Set();
      return sorted.filter(({row})=>{
        if(row.kind!=='reference')return true;
        const k=row.id+'|'+row.title+'|'+row.path;
        if(seen.has(k))return false; seen.add(k);return true;
      }).map(x=>x.row);
    }
    function help(row) {
      const el=row.el;
      const value=el?.matches(fields) ? valueOf(el) : '';
      const constraints=el?.matches(fields)?[
        el.required?'这是必填项。':'',el.min?'下限 '+el.min+'。':'',el.max?'上限 '+el.max+'。':'',
        el.type==='date'?'按该项业务日期填写。':'',el.getAttribute('placeholder')?'填写提示：'+el.placeholder:''
      ].filter(Boolean).join(' '):'';
      const authored=row.el?.name==='course-choice' && library.find(r=>r.id==='classroom' && r.tip && norm(row.title).endsWith(norm(r.title)));
      const advice=row.tip || authored?.tip || constraints || (row.kind==='page'?'可在这里查找'+row.keys+'。':row.kind==='step'?'这是主测算的第 '+(row.step+1)+' 页。':row.kind==='choice'?'这是页面提供的可选项。':el?.matches(fields)?'按本单实际情况填写。':'可定位到页面查看原文。');
      return [row.title,advice,row.example?'例如，'+row.example:'',row.options?.length?'可选：'+row.options.join('、'):'',
        value?'当前：'+value:'',el&&statusOf(el)?'此项当前不可更改。':''].filter(Boolean).join('\n');
    }
    function show(query,focus=true){
      open();area.hidden=false;toggle.setAttribute('aria-expanded','true');
      search.value=query;status.textContent='';pending=null;
      render(query);loadLibrary();
      if(focus)search.focus({preventScroll:true});
    }
    function note(message){
      if(area.hidden)show('',false);
      status.textContent=message;
    }
    function locate(row){
      if(row.el){
        if(!host().contains(row.el)||!shown(row.el)){status.textContent='页面已更新，请重新查找。';return;}
        close();reveal(row.el);return;
      }
      if(row.step!=null && document.getElementById('progress') && !root.closest('dialog')){
        const step=document.querySelector('#progress [data-step="'+row.step+'"]');
        if(step?.disabled && !step.hasAttribute('aria-current')){note('这一步尚未解锁。请先完成当前页，再进入“'+journeys[row.step]+'”。');return;}
        if(step){if(!step.disabled)step.click();close();if(row.kind==='reference')show(row.title);return;}
      }
      if(row.id==='compare' && !window.HainanLeads?.currentProject?.()){
        note('项目路线按采购公告打开。请选中具体项目后点“比较路线”。');return;
      }
      const url=locationFor(row.id,scope());
      if(row.id==='compare'){url.pathname=new URL('compare.html',location.href).pathname;url.searchParams.set('lead',window.HainanLeads.currentProject());}
      if(row.lesson)url.searchParams.set('lesson',row.lesson);
      if(row.projectView){
        const active=window.HainanLeads?.currentProject?.();
        if(active){url.searchParams.set('bid',active);url.searchParams.set('view',row.projectView);}
        else{note('先选择要核对的采购项目，再打开“'+row.path+'”。');
          const link=document.createElement('a');link.href=locationFor('leads',scope());link.textContent='去选择采购项目';
          status.append(' ',link);return;}
      }
      if(row.id==='leads' && !row.projectView && document.getElementById('lead-title')&&!root.closest('dialog')){close();reveal(document.getElementById('lead-title'));return;}
      if(row.kind==='reference'||row.kind==='step'){
        url.searchParams.set('assistantFind',row.title);
        if(row.step!=null)url.searchParams.set('assistantStep',row.step);
      }
      location.assign(url.href);
    }
    function activeRow(row,stamp){
      return stamp===identity() && row.el && host().contains(row.el) && shown(row.el);
    }
    function act(row,cmd,stamp){
      if(!activeRow(row,stamp))return '当前页面或订单已变化。请重新查找后再操作。';
      if(statusOf(row.el))return '“'+row.title+'”当前不可更改。';
      if(cmd.op==='fill' && row.kind==='field'){
        if(row.el.matches('[data-bind=product]')){locate(row);return '修改产品名称会另建测算，请在专业台确认。';}
        return fill(row,cmd.value,current());
      }
      if(cmd.op==='choose' && row.kind==='field'){
        if(row.el.tagName==='SELECT'){
          const opt=row.options.filter(o=>norm(o)===norm(cmd.key));
          return opt.length===1?fill(row,opt[0],current()):'请写“把'+row.title+'选为…”并带上完整选项。';
        }
        return fill(row,cmd.value==='取消勾选'?cmd.value:'选中',current());
      }
      if(row.kind==='choice'||row.kind==='control'){
        const label=row.title;
        row.el.click();
        return '已操作“'+label+'”。';
      }
      return '可在这里查看填写说明或定位到页面。';
    }
    function render(query,subset){
      list.replaceChildren();
      const stamp=identity(), found=subset||matches(query);
      if(!found.length){status.textContent='没有匹配项。可换一个页面名、字段名或选项文字。';return;}
      const batch=24;
      function append(start){
        for(const row of found.slice(start,start+batch)){
          const item=document.createElement('div');item.className='site-action-row';
          const title=document.createElement('strong');title.textContent=short(row.title,90);
          const group=document.createElement('small');
          group.textContent=short(row.path||(row.el?'当前页':'站内入口'),85);
          item.append(title,group);
          const actions=document.createElement('div');
          if(pending && row.el){
            const command=pending;
            actions.append(button(command.op==='fill'?'填入这一项':'选择这一项',()=>{
              if(pending!==command)return;
              pending=null;
              const result=act(row,command,stamp);render(search.value);status.textContent=result;
            }));
          }else{
            actions.append(button('说明',()=>{
              status.textContent=help(row);
              if(!row.el || !activeRow(row,stamp))return;
              status.append(document.createElement('br'),button('继续问助手',()=>{
                if(!activeRow(row,stamp)){status.textContent='页面已变化，请重新选择。';return;}
                area.hidden=true;toggle.setAttribute('aria-expanded','false');
                if(row.el.matches(fields))row.el.focus({preventScroll:true});
                ask((row.title+'该怎么理解？').slice(0,250),{suggested:true});
              }));
            }));
            actions.append(button(row.el?'定位':'打开',()=>locate(row)));
            if(row.kind==='field' && !statusOf(row.el)){
              actions.append(button('填写',()=>{
                if(!activeRow(row,stamp)){status.textContent='页面已更新，请重新查找。';return;}
                const key=identity();
                const choice=row.el.tagName==='SELECT'||row.el.matches('input[type=radio],input[type=checkbox]');
                const edit=document.createElement(choice?'select':'input');
                edit.setAttribute('aria-label','填写'+row.title);
                if(choice){
                  const values=row.el.tagName==='SELECT'?[...row.el.options].filter(o=>!o.disabled&&!o.closest('optgroup:disabled')).map(o=>o.label):
                    row.el.type==='radio'?['选中']:['选中','取消勾选'];
                  for(const value of values)edit.add(new Option(value,value));
                }
                edit.value=valueOf(row.el);
                const save=()=>{
                  if(edit.value===''&&!choice){status.textContent='请先输入要填写的值。';return;}
                  const msg=act(row,{op:'fill',value:edit.value},key);
                  render(search.value);status.textContent=msg;
                };
                const apply=button('应用',save);
                edit.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();e.stopPropagation();save();}});
                actions.replaceChildren(edit,apply); edit.focus();
              }));
            }
            if(row.kind==='choice'||row.kind==='control')actions.append(button('使用',()=>{
              status.textContent=act(row,{op:'choose'},stamp);
            }));
          }
          item.append(actions);list.append(item);
        }
        if(found.length>start+batch){
          const more=button('更多结果',()=>{more.remove();append(start+batch);});
          list.append(more);
        }
      }
      append(0);
    }
    function perform(raw){
      if(/^(?:请|帮我|请帮我)?(?:删除|清空所有|对外提交|发送给|发给供应商|发布到)/.test(raw.trim()))
        return '请在原页面核对要删除的记录或要发送的内容、接收方，再确认执行。';
      const command=parse(raw);
      if(!command)return null;
      const key=command.key.trim(), stamp=identity();
      if(command.op==='stepMove'){
        const forward=key==='下一步';
        const selector=forward?'#controls [data-action=next],[data-course-action=next]':'#controls [data-action=back]';
        const candidate=local().filter(r=>r.el.matches(selector)&&!statusOf(r.el));
        return candidate.length===1?act(candidate[0],command,stamp):null;
      }
      if(command.op==='fill'){
        const buttons=local().filter(r=>r.kind==='choice' && norm(r.title)===norm(command.value) && norm(r.path).includes(norm(key)));
        if(buttons.length===1)return act(buttons[0],command,stamp);
      }
      if(command.op==='fieldHelp'){
        const named=local().filter(r=>r.kind==='field' && [r.title,r.keys].some(v=>norm(v)===norm(key)));
        return named.length===1?help(named[0]):null;
      }
      if(command.op==='search'){
        // Unqualified searches for notices, public policy or companies belong
        // to their respective tools. Only UI targets belong in the site index.
        const explicit=/(?:全站搜索|搜索字段)/.test(raw);
        if(!explicit && (!matches(key).some(r=>[r.title,r.keys].some(v=>norm(v)===norm(key))) ||
            /公告|招标|商机|供应商|海关编码|政策依据/.test(key)))return null;
        show(key,false);return '已打开站内搜索，查询“'+key+'”。';
      }
      const editing=command.op==='fill'||command.op==='choose';
      const eligible=row=>command.op==='fill'?row.kind==='field':command.op==='choose'?
        row.kind==='choice'||row.el?.matches('input[type=checkbox],input[type=radio],select'):true;
      let found=matches(key,!editing).filter(eligible);
      if(editing){
        // Prose in help text must never identify a write target.
        found=found.filter(r=>[r.title,r.keys||'',r.path+r.title,...(command.op==='choose'?r.options:[])].some(v=>norm(v).includes(norm(key))));
      }
      const exact=found.filter(r=>[r.title,r.keys||'',r.path+r.title,...(command.op==='choose'?r.options||[]:[])].some(v=>norm(v)===norm(key)));
      if(exact.length)found=exact;
      if(!editing && found.some(r=>r.el&&norm(r.title)===norm(key)))found=found.filter(r=>r.kind!=='reference');
      if(command.op==='open'){
        const pagesOnly=found.filter(r=>r.kind==='page' && norm(r.title)===norm(key));
        const here=found.filter(r=>r.kind==='control' && norm(r.title)===norm(key));
        if(here.length)found=here;else if(pagesOnly.length)found=pagesOnly;
        const canOpen=found.filter(r=>['page','step','reference','control','choice'].includes(r.kind));
        if(canOpen.length)found=canOpen;
      }
      if(!found.length){
        if(!editing && !['search','locate','help'].includes(command.op))return null;
        show(key,false);
        return '当前页面没有可直接'+(editing?'修改':'定位')+'的“'+key+'”。可以从站内结果进入对应页面。';
      }
      if(found.length>1){
        show(key,false);pending=editing?command:null;render(key,found);
        return '找到 '+found.length+' 个匹配项，请按页面或行号选一项。';
      }
      const row=found[0];
      if(editing)return act(row,command,stamp);
      if(command.op==='help')return help(row);
      if(command.op==='open'&&row.kind==='control')return act(row,command,stamp);
      // Let the conversation save its reply before a cross-document navigation.
      setTimeout(()=>{if(stamp===identity())locate(row);},0);
      return '已找到“'+row.title+'”。';
    }
    toggle.addEventListener('click',()=>{
      if(area.hidden)show('');
      else{area.hidden=true;pending=null;toggle.setAttribute('aria-expanded','false');}
    });
    search.addEventListener('input',()=>{
      pending=null;status.textContent='';cancelAnimationFrame(refreshFrame);
      refreshFrame=requestAnimationFrame(()=>render(search.value));
    });
    function restore(){
      const url=new URL(location.href),query=url.searchParams.get('assistantFind');
      if(!query)return;
      const requested=url.searchParams.get('assistantStep');
      url.searchParams.delete('assistantFind');url.searchParams.delete('assistantStep');
      history.replaceState(history.state,'',url);
      const step=requested!==null && /^\d$/.test(requested) && document.querySelector('#progress [data-step="'+requested+'"]');
      if(step&&!step.disabled)step.click();
      if(location.pathname.endsWith('/desk.html') && location.hash==='#calc'){
        const tab=document.querySelector('[data-dview="form"]');
        if(tab?.getClientRects().length && !document.querySelector('#draftFormColumn')?.getClientRects().length)tab.click();
      }
      show(query,false);
      if(step?.disabled&&!step.hasAttribute('aria-current'))status.textContent='目标步骤尚未解锁，请先完成当前步骤。';
    }
    window.addEventListener('load',restore,{once:true});
    function sceneChanged(){
      pending=null;
      if(area.hidden)return;
      cancelAnimationFrame(refreshFrame);
      refreshFrame=requestAnimationFrame(()=>{status.textContent='';render(search.value);});
    }
    return {perform,show,sceneChanged,snapshot:()=>local().filter(r=>r.kind==='field'||r.kind==='choice'||r.el.matches('h1,h2,summary,legend')).map(({title,options,tip,path})=>({title,options,tip,path}))};
  }
  return {mount};
})();
