(() => {
  'use strict';

  // 两票虚构样表。作业用时只是估计，接收时刻必须另有回执。
  const stories = {
    north: [
      {
        id:'vietnam', name:'盖梅', date:'6月1日', title:'本批装船 12 标箱',
        rows:[
          ['离港','预计 04:00，实际 04:10'],
          ['船舶','额定 3,000 标箱，不能据此推算余舱。']
        ],
        ask:'向洋浦接货方问清最晚交接时间和转场要多久。',
        record:'示例甲海一 · 船公司通知。国际段只列两端，中间挂港省略。'
      },
      {
        id:'yangpu', name:'洋浦', date:'6月3日', title:'境内船在截收前 15 分钟接货',
        rows:[
          ['到港','预计 06:00，实际 06:05'],
          ['可交','预计 07:30，重估 07:35'],
          ['接收','回执 07:45，最晚 08:00'],
          ['离港','实际 09:10，境内船额定 800 标箱，本批实装 12 标箱。']
        ],
        ask:'请船公司核对同批装船回执，再问钦州场站何时转铁路。',
        record:'示例甲海一到港见港口或场站记录。按 90 分钟估算，原计划余 30 分钟，按实到重估余 25 分钟。模拟甲洋浦回执已核对同批。示例甲海二预计 09:00 离港，实际以船公司通知为准。'
      },
      {
        id:'qinzhou', name:'广西钦州', date:'6月3日', title:'铁路在截收前 10 分钟接货',
        rows:[
          ['到港','预计 19:00，实际 19:20'],
          ['可交','预计 20:20，重估 20:40'],
          ['接收','回执 20:50，最晚 21:00'],
          ['发车','实际 22:10，同批实装 12 标箱']
        ],
        ask:'请铁路场站用交接回执核对车次和到站安排。',
        record:'示例甲海二到港见港口或场站记录。按 80 分钟估算，原计划余 40 分钟，按实到重估余 20 分钟。模拟甲钦州回执已核对同批。示例甲铁路预计 22:00 发车，铁路回执显示到港至发车相隔 2 小时 50 分钟。'
      },
      {
        id:'chongqing', name:'重庆', date:'6月4日', title:'有到站回执，签收待核',
        rows:[
          ['到站','预计 22:00，实际 22:10'],
          ['境内段','洋浦离港至重庆到站共 37 小时。']
        ],
        ask:'向收货人核对提货和签收凭证。到站回执只能证明列车到站。',
        record:'示例甲铁路 · 铁路回执。钦州已核对同批，三程实装的都是这 12 标箱，不能相加。'
      }
    ],
    south: [
      {
        id:'chongqing', name:'重庆', date:'6月5日', title:'本批装车 8 标箱',
        rows:[
          ['发车','预计 02:00，实际 02:00'],
          ['下一程','到钦州后需从铁路转驳船。']
        ],
        ask:'向钦州场站核对车次、驳船航次和同批交接凭证。',
        record:'示例乙铁路 · 铁路回执。8 标箱是本批装车量，不代表驳船已接货。'
      },
      {
        id:'qinzhou', name:'广西钦州', date:'6月6日', title:'驳船在截收前 30 分钟接货',
        rows:[
          ['到站','预计 02:00，实际 02:10'],
          ['可交','预计 03:15，重估 03:25'],
          ['接收','回执 03:30，最晚 04:00'],
          ['离港','实际 05:05，驳船额定 600 标箱，本批实装 8 标箱。']
        ],
        ask:'问洋浦接货方转场要多久，国际船何时截收。',
        record:'示例乙铁路到站见铁路回执。按 75 分钟估算，原计划余 45 分钟，按实到重估余 35 分钟。模拟乙钦州回执已核对同批。示例乙驳船预计 05:00 离港，实际见船公司通知。到站至离港相隔 2 小时 55 分钟。'
      },
      {
        id:'yangpu', name:'洋浦', date:'6月6日', title:'按实到重估，晚 25 分钟', risk:true,
        rows:[
          ['到港','预计 15:00，实际 15:10'],
          ['可交','预计 17:00，重估 17:10'],
          ['截收','最晚 16:45，同批接收待核。'],
          ['备选船','预计 20:00 离港，不代表可以晚交。']
        ],
        ask:'请货代查国际船是否接收了本批货。如未接收，问能否改配下一班。',
        record:'示例乙驳船到港见港口或场站记录。重庆发车至洋浦到港共 37 小时 10 分钟。按 120 分钟估算，原计划已差 15 分钟。至 17:15，假设乙国际船仍缺同批交接凭证和装船回执。'
      },
      {
        id:'thai-in', name:'林查班', date:'6月9日（预计）', title:'备选终点，本批未确认发运', risk:true,
        rows:[
          ['预计到港','6月9日 20:00'],
          ['额定箱位','国际船 3,500 标箱'],
          ['本批实装','未知。接收、装船和到港均待核。']
        ],
        ask:'请货代查接收与装船回执，请港口查到港。缺回执不代表整船未开。',
        record:'假设乙国际船 · 记录截至 6月6日 17:15。预计 6月6日 20:00 离开洋浦，实际离港待核。中间挂港省略。不能从额定箱位推算余舱或把驳船实装的 8 标箱计入国际段。'
      }
    ]
  };

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function mount(host, direction, onStep, onLeave) {
    if (direction !== 'north' && direction !== 'south') throw new TypeError('请选择北向或南向联运。');
    if (typeof onStep !== 'function' || typeof onLeave !== 'function') throw new TypeError('请提供切站及返回线路操作。');

    const steps = stories[direction];
    const name = direction === 'north' ? '例甲 · 北向' : '例乙 · 南向';
    const panel = element('section', 'ship-story');
    panel.setAttribute('aria-label', name + '联运演练');
    panel.setAttribute('data-companion-exclude', '');
    const screen = element('div', 'story-screen');
    screen.setAttribute('aria-live', 'polite');
    screen.setAttribute('aria-atomic', 'true');
    const controls = element('div', 'story-controls');
    const prev = element('button', 'story-prev', '上一站');
    const next = element('button', 'story-next', '下一站');
    const leave = element('button', 'story-leave', '返回线路');
    for (const button of [prev, next, leave]) button.type = 'button';
    controls.append(prev, next);
    panel.append(screen, controls, leave);
    host.replaceChildren(panel);
    let index = 0;

    function show(position) {
      if (panel.parentNode !== host || !steps[position]) return;
      index = position;
      const scene = steps[index];
      const meta = element('div', 'story-meta');
      meta.append(element('span', '', '虚构演练 · 北京时间'),
        element('span', '', '第 ' + (index + 1) + ' 幕 / 共 4 幕'));
      const heading = element('div', 'story-heading');
      heading.append(element('h2', '', scene.name), element('span', '', name + '　2026年' + scene.date));
      const verdict = element('p', 'story-verdict', scene.title);
      const facts = element('dl', 'story-facts');
      for (const [label, value] of scene.rows) {
        facts.append(element('dt', '', label), element('dd', '', value));
      }
      const note = element('details', 'story-record');
      note.append(element('summary', '', '核对时间与回执'), element('p', '', scene.record));
      const ask = element('p', 'story-ask', scene.ask);
      screen.replaceChildren(meta, heading, verdict, facts, ask, note);
      panel.classList.toggle('story-risk', Boolean(scene.risk));
      const moveFocus = index === 0 && document.activeElement === prev;
      prev.disabled = index === 0;
      next.textContent = index === steps.length - 1 ? '重新开始' : '下一站';
      if (moveFocus) next.focus({preventScroll:true});
      onStep(scene.id);
    }

    prev.addEventListener('click', () => show(index - 1));
    next.addEventListener('click', () => show((index + 1) % steps.length));
    leave.addEventListener('click', () => {
      if (panel.parentNode === host) onLeave();
    });
    show(0);
  }

  window.HainanStory = {mount};
})();
