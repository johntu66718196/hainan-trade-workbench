/* Role prompts share the ordinary shipment journey. Prices are optional simulated inputs. */
(() => {
  'use strict';
  const prefix = '模拟询单｜';
  const quotePages = {2:'imported', 3:'domestic', 4:'sale'};
  // Journey pages after the price pages: the six conditions share one page, then cost and report.
  const conditionsStep = 6, costStep = 7, reportStep = 8;
  const money = value => new Intl.NumberFormat('zh-CN').format(value) + ' 元';
  let book, request, renderId = 0;
  let openOnEntry = new URLSearchParams(location.search).get('cases') === '1';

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
      const {cases} = await response.json();
      if (!Array.isArray(cases) || !cases.length || cases.some(r => !r.id || !r.story || !r.role || !r.quotes || !r.sources?.length || !Array.isArray(r.terms) || !r.customerHints)) throw Error('invalid roles');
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

  const quoteValues = role => Object.fromEntries(Object.entries(role.quotes).map(([k,q]) => [k,q.value]));

  function installStarters(host,state,roles,start) {
    const story = host.querySelector('#story');
    if (!story) return;
    // The opening page asks one question. Practice cases and sample descriptions wait behind one button;
    // a practice case still takes one click to accept the description and show the answer.
    const group = label => { const el = node('div','','role-picks'); el.setAttribute('role','group'); el.setAttribute('aria-label',label); return el; };
    const live = () => { const el = node('div','','role-picker-status'); el.setAttribute('aria-live','polite'); return el; };
    const drillList = group('比赛练习题'), drillStatus = live();
    const list = group('选择一笔模拟业务'), status = live();
    const details = node('details','','role-starters');
    details.dataset.roleStarters = '';
    details.append(node('summary','示例和练习题'));
    function pick(role) {
      story.value = stamp(role);
      story.dispatchEvent(new Event('input',{bubbles:true}));
      setSelected();
      if (role.kind === 'practice' && typeof start === 'function' && start(quoteValues(role))) return;
      // A practice case that could not open its answer leaves the panel open, so the note on what to do next stays in view.
      if (role.kind !== 'practice') details.open = false;
      story.focus({preventScroll:true});
    }
    function setSelected() {
      const chosen = roles.find(r => stamp(r) === story.value.trim());
      for (const b of [...drillList.children,...list.children]) b.setAttribute('aria-pressed',String(b.dataset.roleId === chosen?.id));
      status.replaceChildren(); drillStatus.replaceChildren();
      if (!chosen) return;
      if (chosen.kind === 'practice') drillStatus.append(node('p','已选练习题，数字来自比赛数据包。再点题号看结果，回车则从第一步走。'),sourceDetails(chosen));
      else status.append(node('p','已选模拟业务。回车开始，可逐页改成自己的数据。'),sourceDetails(chosen));
    }
    for (const role of roles) {
      const practice = role.kind === 'practice', notice = practice ? drillStatus : status;
      const b = action(role.role,() => {
        const value = story.value.trim();
        if (!value || roles.some(r=>stamp(r) === value) && !state.orderId) {pick(role);return;}
        // Moving between practice cases never asks: each run is kept as its own saved order.
        if (practice && roles.some(r=>r.kind === 'practice' && stamp(r) === value)) {pick(role);return;}
        if (value === stamp(role)) {details.open=false;story.focus();return;}
        const keep = action('保留当前描述',() => {setSelected();story.focus();});
        const replace = action(practice?'换成这道练习题':'使用该描述',() => pick(role));
        const text = state.orderId?(practice?'这次测算已保存。换成练习题会另算一批货。':'这次测算已保存。换成下面的描述后，按回车就能另算一批货。'):'输入框已有内容。要换成这段模拟描述吗？';
        notice.replaceChildren(node('p',text),keep,replace);
        keep.focus();
      });
      b.dataset.roleId = role.id;
      // Says what the example ends in, so a reader can pick a shipment that does not pass.
      if (role.shows) b.append(node('small','· '+role.shows,'role-shows'));
      (practice ? drillList : list).append(b);
    }
    setSelected();
    story.addEventListener('input',setSelected);
    if (drillList.childElementCount) details.append(node('p','比赛练习题，点一下直接看结果','role-picks-title'),drillList,drillStatus);
    details.append(node('p','模拟业务，点一下填入描述','role-picks-title'),list,status);
    host.append(details);
    if (openOnEntry) {details.open=true;openOnEntry=false;consumeCaseLink();}
  }

  function consumeCaseLink() {
    const url = new URL(location.href);
    if (!url.searchParams.has('cases')) return;
    url.searchParams.delete('cases');
    history.replaceState(history.state,'',url);
  }

  function noteFor(role,step) {
    if (step===1) return role.route;
    if (quotePages[step]) {
      const quote=role.quotes[quotePages[step]];
      return Number.isFinite(quote.value)?quote.label+'为 '+money(quote.value)+'。':quote.label;
    }
    if (step===5) return role.expect;
    if (step===conditionsStep) return role.conditions?.overview || '';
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
      const note=node('p','模拟询单 · '+text,'journey-notes role-row-note');
      note.dataset.roleRowNote=row.dataset.conditionRow;
      more.prepend(note);
    }
  }

  function installCue(host,state,role,apply) {
    const step=state.step, text=noteFor(role,step);
    if (!text) return;
    const cue=node('aside','','role-cue');
    cue.dataset.roleCue=role.id;
    cue.setAttribute('aria-label','本页模拟业务');
    cue.append(node('strong',(step===5?'原始报价对照 · ':'模拟询单 · ')+role.role),node('p',text));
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
    host.append(cue);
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

  function mount(host,state,apply,start) {
    const token=++renderId;
    // Deep links to the former case gallery lead to the opening question without touching saved orders.
    if (openOnEntry && state.step>0) {
      const note=node('aside','','role-cue');
      const go=action('到第一步选择业务描述',() => {
        host.ownerDocument.querySelector('#progress [data-step="0"]')?.click();
      });
      const keep=action('继续这次测算',()=>{openOnEntry=false;consumeCaseLink();note.remove();});
      note.append(node('p','上次测算填到了「'+(document.getElementById('chapter')?.textContent||'当前问题')+'」。'),go,keep);
      host.append(note);
    }
    function render(roles) {
      if (token!==renderId || !host.isConnected) return;
      if (state.step===0) installStarters(host,state,roles,start);
      else {
        const role=roles.find(r=>stamp(r)===state.acceptedStory);
        if (role) installCue(host,state,role,apply);
        else ownOrderCue(host,state,roles);
      }
    }
    if (book) {render(book);return;}
    load().then(render).catch(()=>{
      if (token!==renderId || state.step!==0) return;
      const retry=action('重新载入业务描述',()=>{retry.remove();mount(host,state,apply,start);});
      host.append(retry);
    });
  }
  function referenceFor(story) {return book?.find(role=>stamp(role)===story);}
  window.HainanRoleJourney={mount,referenceFor};
})();

