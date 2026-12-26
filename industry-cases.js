/* Role prompts share the ordinary shipment journey. Prices are optional simulated inputs. */
(() => {
  'use strict';
  const prefix = '模拟询单｜';
  const quotePages = {2:'imported', 3:'domestic', 4:'sale'};
  // Journey pages after the price pages: the six conditions share one page, then cost and report.
  const conditionsStep = 6, costStep = 7, reportStep = 8;
  const money = value => new Intl.NumberFormat('zh-CN').format(value) + ' 元';
  let book, request, renderId = 0;
  let archived = [];
  let openOnEntry = typeof location !== 'undefined' && new URLSearchParams(location.search).get('cases') === '1';

  function node(tag, text, cls) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
  }
  function action(label, callback) {
    const b = node('button',label,'role-action');
    b.type = 'button';
    b.addEventListener('click',callback);
    return b;
  }
  function stamp(role) { return prefix + role.story; }

  async function load() {
    if (book) return book;
    if (!request) request = (async () => {
      const response = await fetch('industry-cases.json',{credentials:'same-origin',cache:'no-cache',signal:AbortSignal.timeout(9000)});
      if (!response.ok) throw Error('role source unavailable');
      const {cases, archivedCases = []} = await response.json();
      if (!Array.isArray(cases) || !cases.length || cases.some(r => !r.id || !r.story || !r.role || !r.quotes || !r.sources?.length || !Array.isArray(r.terms) || !r.customerHints)) throw Error('invalid roles');
      archived = archivedCases;
      book = cases;
      document.dispatchEvent(new Event('hainan-role-sources-ready'));
      return cases;
    })().finally(() => { request = null; });
    return request;
  }

  function sourceDetails(item) {
    const details = node('details','','role-source');
    details.append(node('summary','这笔业务取材于哪里？'),node('p',item.prototype+' 示例生产方为虚构企业，示例报价和办理情况为练习设定。'));
    for (const s of item.sources) {
      const url = new URL(s.url);
      if (url.protocol !== 'https:' || url.username || url.password) continue;
      const link = node('a',s.title+' ↗');
      link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
      details.append(link);
    }
    return details;
  }

  const quoteKeys = ['imported','domestic','sale'];
  const answerFields = {legal:'legal', industry:'industry', filing:'filingStatus', process:'process', exceptions:'exceptions', regime:'regime'};
  const figure = value => String(Math.round(value * 100) / 100);

  // 一个示例带入各页的全部数：三个金额、六项条件、成本页各栏。报价表三栏由已有的数推出，不另存一份。
  function presetValues(role) {
    if (!role) return {};
    const out = {flow:'mainland'}, cost = role.cost || {};
    for (const k of quoteKeys) {
      const value = role?.quotes?.[k]?.value;
      if (Number.isFinite(value)) out[k] = figure(value);
    }
    if (out.sale) out.saleBasis = 'agreed';
    // 各页的说明栏：生产方、成品、料件、原产地、工序、规格。生产方都是虚构的，名字里写明。
    if (role?.company) out.company = role.company;
    for (const k of ['product','material','origin','processDetail','publicSpec']) if (role?.public?.[k]) out[k] = role.public[k];
    for (const [name,field] of Object.entries(answerFields)) if (role?.answers?.[name]) out[field] = role.answers[name];
    if (!['mainland','island'].includes(cost.mode)) return out;
    out.compareMode = cost.mode;
    const imported = role.quotes?.imported?.value;
    const duty = cost.mode === 'island' ? cost.paid : Number.isFinite(cost.rate) && Number.isFinite(imported) ? Math.round(imported * cost.rate) / 100 : NaN;
    if (cost.mode === 'island' && Number.isFinite(cost.paid)) out.paid = figure(cost.paid);
    if (cost.mode === 'mainland' && Number.isFinite(cost.rate)) out.rate = String(cost.rate);
    if (Number.isFinite(cost.extra)) { out.extra = figure(cost.extra); out.quoteReliefCost = out.extra; }
    if (Number.isFinite(cost.baseline)) out.baseline = figure(cost.baseline);
    if (Number.isFinite(duty)) {
      out.quoteOrdinaryDuty = figure(duty);
      if (Number.isFinite(cost.baseline)) out.quoteCommonCost = figure(cost.baseline - duty);
    }
    return out;
  }
  function groupsOf(roles) {
    const order = ['行业示例'], groups = new Map(order.map(label => [label,[]]));
    for (const role of roles) {
      const label = role.group || '其他示例';
      if (!groups.has(label)) groups.set(label,[]);
      groups.get(label).push(role);
    }
    return [...groups].filter(([,items]) => items.length).map(([label,items]) => ({label,items}));
  }
  const optionLabel = role => role.role + (role.shows ? ' · ' + role.shows : '');

  function installStarters(host, state, roles, chooseExample) {
    const story = host.querySelector('#story');
    if (!story) return;
    const box = node('div','','role-starters');
    box.dataset.roleStarters = '';
    const trigger = node('button','','role-trigger');
    trigger.type = 'button';
    trigger.id = 'role-select';
    trigger.dataset.roleSelect = '';
    trigger.setAttribute('aria-controls','role-options');
    trigger.setAttribute('aria-expanded','false');
    const panel = node('div','','role-options');
    panel.id = 'role-options';
    panel.hidden = true;
    const buttons = [];
    for (const group of groupsOf(roles)) {
      const section = node('div','','role-group');
      section.setAttribute('role','group');
      section.setAttribute('aria-label',group.label);
      section.append(node('div',group.label,'role-group-title'));
      for (const role of group.items) {
        const item = node('button','','role-case');
        item.type = 'button';
        item.dataset.roleCase = role.id;
        item.append(node('strong',role.role),node('span',role.shows));
        item.addEventListener('click',() => {
          if (chooseExample(role) === false) return;
          if (box.isConnected) { toggle(false); selected(); }
          // The journey can repaint the opening form while selecting a case.
          const current = host.querySelector('#role-select');
          current?.focus({preventScroll:true});
          // On narrow screens the tender board above the form is repainted in a microtask.
          requestAnimationFrame(() => {
            const input = host.querySelector('#story');
            if (!input || document.activeElement !== current) return;
            const bounds = input.getBoundingClientRect();
            if (bounds.top < 0 || bounds.bottom > window.innerHeight) input.scrollIntoView({block:'center',behavior:'instant'});
          });
        });
        section.append(item);
        buttons.push(item);
      }
      panel.append(section);
    }
    const status = node('div','','role-picker-status');
    status.setAttribute('aria-live','polite');
    function selected() {
      const chosen = referenceFor(story.value.trim());
      trigger.textContent = chosen ? '换个案例 · ' + chosen.role : '选个案例试算';
      for (const item of buttons) {
        if (roles.includes(chosen) && item.dataset.roleCase === chosen.id) item.setAttribute('aria-current','true');
        else item.removeAttribute('aria-current');
      }
      status.replaceChildren();
      if (!chosen) return;
      const ready = state.exampleDone === '1' && state.acceptedStory === stamp(chosen);
      status.append(node('p',ready ? '已填入案例数据，可逐页修改。' : '已识别此案例，开始测算时带入各页数据。'),sourceDetails(chosen));
    }
    function toggle(open) {
      trigger.setAttribute('aria-expanded',String(open));
      panel.hidden = !open;
      if (open) {
        const item = panel.querySelector('[aria-current="true"]') || buttons[0];
        item.focus({preventScroll:true});
        item.scrollIntoView({block:'nearest'});
        panel.scrollIntoView({block:'nearest'});
      }
    }
    trigger.addEventListener('click',() => toggle(panel.hidden));
    box.addEventListener('keydown',event => {
      if (event.target === trigger && event.key === 'ArrowDown') {
        event.preventDefault();
        toggle(true);
        return;
      }
      if (panel.hidden) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        toggle(false);
        trigger.focus();
        return;
      }
      const index = buttons.indexOf(event.target);
      if (index < 0) return;
      const next = {ArrowDown:index+1,ArrowUp:index-1,Home:0,End:buttons.length-1}[event.key];
      if (next === undefined) return;
      event.preventDefault();
      buttons[Math.max(0,Math.min(buttons.length-1,next))].focus();
    });
    box.addEventListener('focusout',event => {
      if (!panel.hidden && event.relatedTarget && !box.contains(event.relatedTarget)) toggle(false);
    });
    selected();
    story.addEventListener('input',selected);
    box.append(trigger,panel,status);
    host.append(box);
    if (openOnEntry) { openOnEntry = false; consumeCaseLink(); toggle(true); }
  }

  function consumeCaseLink() {
    const url = new URL(location.href);
    if (!url.searchParams.has('cases')) return;
    url.searchParams.delete('cases');
    history.replaceState(history.state,'',url);
  }

  function conditionNote(rows) {
    if (!rows?.length) return '请按上方清单核对本次选择。';
    const failed=rows.filter(row=>row.fail).map(row=>row.label);
    const pending=rows.filter(row=>row.unknown && !row.fail).map(row=>row.label);
    const notes=[];
    if (failed.length) notes.push(failed.length+' 项不符（'+failed.join('、')+'），本次不计关税减免。');
    if (pending.length) notes.push(pending.length+' 项待核（'+pending.join('、')+'）。');
    if (!rows.some(row=>row.rule==='regime')) notes.push('进口料件金额为 0，请先核对计价。');
    return notes.join('') || '按当前选择，'+rows.length+' 项条件均符合。还需核对增值率和本批凭证。';
  }

  function noteFor(role,step,rows) {
    if (step===1) return role.route;
    if (quotePages[step]) {
      const quote=role.quotes[quotePages[step]];
      return Number.isFinite(quote.value)?quote.label+'为 '+money(quote.value)+'。':quote.label;
    }
    if (step===5) return role.expect;
    if (step===conditionsStep) return conditionNote(rows);
    if (step===costStep) return role.costNote;
    if (step===reportStep) return '这份报告按你在各页选用的条件与报价生成。实际申报时，请换成本批单证和真实报价。';
    return '';
  }

  // On the conditions page each row carries its own simulated answer; it opens with the row being answered.
  function rowNotes(host,role) {
    for (const row of host.querySelectorAll('[data-condition-row]')) {
      const text=role.conditions?.[row.dataset.conditionRow];
      const more=row.querySelector('.condition-more');
      if (!text || !more) continue;
      const note=node('p','原始示例 · '+text,'journey-notes role-row-note');
      note.dataset.roleRowNote=row.dataset.conditionRow;
      more.prepend(note);
    }
  }

  function originalNote(title,text) {
    const original=node('details','','role-source');
    original.append(node('summary',title),node('p',text));
    return original;
  }

  function installCue(host,state,role,apply,rows) {
    const step=state.step, text=noteFor(role,step,rows);
    if (!text) return;
    const cue=node('aside','','role-cue');
    cue.dataset.roleCue=role.id;
    cue.setAttribute('aria-label','本页模拟业务');
    if (step===costStep) {
      cue.append(originalNote('查看原始示例费用 · '+role.role,text));
    } else {
      const label=step===conditionsStep?'当前试算 · ':step===5?'原始报价对照 · ':'模拟询单 · ';
      cue.append(node('strong',label+role.role),node('p',text));
      // 行业示例保留原始业务背景。验证案例的原始结论不能替代当前条件。
      if (step===conditionsStep && role.kind!=='verified' && role.conditions?.overview) {
        cue.append(originalNote('查看原始示例说明',role.conditions.overview));
      }
    }
    if (step===1) {
      const company=host.querySelector('[data-public="company"]');
      if (company && !state.company && role.company) {
        const b=action('用'+role.company+'作模拟生产方',() => {
          if (state.company) return;
          company.value=role.company;
          company.dispatchEvent(new Event('input',{bubbles:true}));
          company.dispatchEvent(new Event('change',{bubbles:true}));
          b.remove();
          company.focus({preventScroll:true});
        });
        b.dataset.roleCompany='';
        cue.append(b);
      }
    }
    const values={};
    if (quotePages[step]) {
      const k=quotePages[step],value=role.quotes[k].value;
      if (Number.isFinite(value) && !String(state[k] ?? '').trim()) values[k]=value;
    }
    if (step===conditionsStep) rowNotes(host,role);
    if (step===costStep) {
      const mode=host.querySelector('[data-compare-mode]')?.value;
      if (mode===role.cost.mode) {
        for (const k of ['extra','baseline','paid']) {
          if (Number.isFinite(role.cost[k]) && !String(state[k] ?? '').trim() && host.querySelector('[data-value="'+k+'"]')) values[k]=role.cost[k];
        }
      } else {
        cue.append(node('p',role.cost.mode==='island'?'要试用这组金额，比较对象选「已在海南生产」。':'要试用这组金额，比较对象选「拟在海南设厂」。'));
      }
    }
    if (Object.keys(values).length && typeof apply==='function') {
      const b=action(step===costStep?'填入模拟费用':'填入这个模拟金额',() => apply(values));
      b.dataset.roleQuote=''; cue.append(b);
    }
    if (step===1 || step===reportStep) cue.append(sourceDetails(role));
    const checklist=step===conditionsStep && host.querySelector('[data-condition-jump]');
    if (checklist) checklist.before(cue);
    else host.append(cue);
  }

  function ownOrderCue(host,state,roles) {
    const step=state.step;
    if (![1,2,3,4,conditionsStep,costStep,reportStep].includes(step)) return;
    const description=state.product || state.acceptedStory;
    const matches=roles.filter(r=>r.terms.some(term=>description.includes(term)));
    if (matches.length!==1) return;
    const role=matches[0], hint=role.customerHints[step];
    if (!hint) return;
    const block=node('details','','role-source role-live-hint');
    block.dataset.roleHint=role.id;
    block.append(node('summary',role.topic+'，这一步看什么？'),node('p',hint));
    if (step===1 || step===reportStep) {
      const link=node('a','查看同类业务公开出处 ↗');
      const url=new URL(role.sources[0].url);
      if (url.protocol==='https:' && !url.username && !url.password) {
        link.href=url.href; link.target='_blank';link.rel='noopener noreferrer';block.append(link);
      }
    }
    host.append(block);
  }

  function mount(host,state,apply,chooseExample,rows) {
    const token=++renderId;
    // Deep links to the former case gallery lead to the opening question without touching saved orders.
    if (openOnEntry && state.step>0) {
      const note=node('aside','','role-cue');
      const go=action('到第一步选择业务描述',() => {
        host.ownerDocument.querySelector('#progress [data-step="0"]')?.click();
      });
      const keep=action('继续这次测算',()=>{openOnEntry=false;consumeCaseLink();note.remove();});
      note.append(node('p','上次测算填到了「'+(document.body.dataset.stage||'当前问题')+'」。'),go,keep);
      host.append(note);
    }
    function render(roles) {
      if (token!==renderId || !host.isConnected) return;
      if (state.step===0) installStarters(host,state,roles,chooseExample);
      else {
        const role=referenceFor(state.acceptedStory);
        if (role) installCue(host,state,role,apply,rows);
        else ownOrderCue(host,state,roles);
      }
    }
    if (book) {render(book);return;}
    load().then(render).catch(()=>{
      if (token!==renderId || state.step!==0) return;
      const retry=action('重新载入业务描述',()=>{retry.remove();mount(host,state,apply,chooseExample);});
      host.append(retry);
    });
  }
  function referenceFor(story) {return book?.find(role=>stamp(role)===story) || archived.find(role=>stamp(role)===story);}
  const api={mount,load,referenceFor,presetValues,groupsOf,optionLabel};
  if (typeof module !== 'undefined' && module.exports) module.exports = {...api,conditionNote};
  if (typeof window !== 'undefined') window.HainanRoleJourney = api;
})();

