(() => {
  'use strict';
  // The examples never read a user's sailing table, quotes, order or assistant conversation.
  const cases = window.YangpuPracticeData?.cases;
  const get = id => document.getElementById(id);
  const entry = get('call-practice');
  const dialog = get('ship-practice');
  const select = get('practice-case');
  const answer = get('practice-answer');
  if (!entry || !dialog || !select || !answer || !cases?.length || !dialog.showModal) return;

  function text(tag, value, style) {
    const el = document.createElement(tag);
    el.textContent = value;
    if (style) el.className = style;
    return el;
  }
  function reply(offer) {
    const card = document.createElement('article');
    const list = document.createElement('dl');
    for (const [key,label] of [['stock','舱位'],['rate','运费'],['validity','运价期限'],['cutoff','订舱截止']]) {
      list.append(text('dt',label),text('dd',offer[key]));
    }
    card.append(text('h4',offer.name),list,text('p',offer.detail,'practice-note'));
    return card;
  }
  function present(i) {
    const ex = cases[i];
    const [trip, question] = ex.scenario.split('。');
    select.value = ex.id;
    dialog.querySelector('.practice-caption').textContent = trip;
    const headline = document.createElement('div');
    headline.className = 'practice-lesson';
    headline.append(text('h3',question),text('p',ex.lesson));
    answer.replaceChildren(headline, ...ex.offers.map(reply));
    get('practice-position').textContent = (i+1)+' / '+cases.length;
    get('practice-previous').disabled = i === 0;
    get('practice-next').textContent = i === cases.length-1 ? '回到第一例' : '下一例';
    dialog.querySelector('.practice-body').scrollTop = 0;
  }

  const groups = new Map();
  for (const ex of cases) {
    const name = ex.offers.length > 1 ? '收到两份回复' :
      ['missDeadline','missClosing','onlyCapacity','zeroNoPrice'].includes(ex.id) ? '资料没给全' : '常见情况';
    if (!groups.has(name)) {
      const group = document.createElement('optgroup');
      group.label = name;
      groups.set(name,group);
      select.append(group);
    }
    groups.get(name).append(new Option(ex.label,ex.id));
  }
  let position = 0;
  function choose(index) {
    position = (index + cases.length) % cases.length;
    present(position);
  }
  select.onchange = () => choose(cases.findIndex(ex => ex.id === select.value));
  get('practice-previous').onclick = () => choose(position-1);
  get('practice-next').onclick = () => choose(position+1);
  get('practice-close').onclick = () => dialog.close();
  entry.onclick = () => {
    present(position);
    dialog.showModal();
  };
  entry.hidden = false;
})();
