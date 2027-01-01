(function () {
  'use strict';

  let instance = 0;
  const questions = {
    group: '联合采购：供应商最少接多少订单量？货代最少收多少货？拼箱最低按多少计费？多笔订单能否一起运输、分批清点签收、分摊运费并分别结算？',
    lcl: '拼箱集运：请告知送到哪个仓库、最晚什么时候收货、最低按多少计费，以及如何按重量或体积计算运费。',
    ecommerce: '跨境电商：请按同一批订单给两份报价，分别列出时效。① 小包直发，请列单件计费重、运费、末端派送和拒收退件费。② 海外仓备货，请列头程、入库、仓租、出库、派送和滞销退运费，并说明支持的平台仓、入仓预约、贴标和包装要求。',
    agency: '代办：本次出口可代办哪些订舱、报关或单证手续？请列授权资料、办理时间，并分列代理费、代垫费用及未含项目。'
  };

  function normalizeRoute(route) {
    if (!route || !['sea', 'intermodal', 'river'].includes(route.mode) ||
        typeof route.title !== 'string' || !route.title.trim() ||
        !Array.isArray(route.stops) || !route.stops.every(s => typeof s === 'string')) return null;

    const stops = route.stops.map(s => s.trim()).filter(Boolean);
    return {
      id: route.id, title: route.title.trim(), mode: route.mode, inbound: route.inbound===true,
      reference: stops.join('、'), via: stops.slice(1, -1).join('、')
    };
  }

  // 原生日期框返回当地日历日期。按年月日比较，避免转 UTC 后跨日。
  function isPast(value) {
    if (!value) return false;
    const now = new Date();
    const today = now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate();
    return Number(value.replaceAll('-', '')) < today;
  }

  // 江海直达线：首航为散杂货，船期、箱型和截港规则均未公布，按境内水运询价。
  function riverLetter(route, goods, quantity, ready, pickup, services, delivery, terms) {
    return [
      '您好！请问目前有无以下方向的江海直达水运服务？如有，烦请提供方案和报价。',
      '',
      '询价方向：' + route.title,
      route.reference ? '历史参考点：' + route.reference + '（仅供参考，请核实本次装船作业区和航线）。' : null,
      '货品：' + goods,
      terms.cargo ? '货型：' + terms.cargo : null,
      '货量（吨、件数或箱型）：' + quantity,
      '备货日：' + (ready || '待定，请告知最近一班的最晚到港装货时间'),
      pickup ? '供货地 / 集货安排：' + pickup : null,
      terms.due ? '最晚交货日：' + terms.due + '，请确认能否按时交到约定地点。' : null,
      terms.currency ? '希望报价币种：' + terms.currency : null,
      terms.scope ? '交货点与费用范围：' + terms.scope : null,
      delivery,
      '',
      '请确认这类货能否承运，按散货、件杂货还是集装箱运输。请列明船名、航次、可装货量、运价和报价有效期，以及预计开航和到洋浦的时间。',
      '请说明是否定期开船、装船作业区、最晚到港装货时间，以及过闸或天气可能造成的延误。',
      '请报全程费用，分列水运运费、装货港和洋浦的港口作业费、堆存费及其他附加费。',
      '到洋浦后如需转国际航线或继续运输，请说明交接方式和等待时间。国际运输另行报价，不并入本次运费。',
      pickup || services.includes('group') ? '集货安排：能否从各供货地提货后集中出运？请说明集货仓位置、最晚到仓时间、提货及仓储费。' : null,
      ...services.map(key => key === 'ecommerce' || key === 'agency' ? null : questions[key]),
      '请注明报价币种、计费单位和有效期，写明从哪里运到哪里、费用包含和不包含哪些项目，以及税费是否另付、由谁承担。本次仅询价，谢谢！'
    ].filter(line => line !== null).join('\n');
  }

  function compose(route, goods, quantity, ready, pickup, services, delivery, terms) {
    const rail = route.mode === 'intermodal';
    const river = route.mode === 'river';
    const transfer = route.via ? '如在' + route.via + '换装，请单列当地费用。' : '';
    if (river) return riverLetter(route, goods, quantity, ready, pickup, services, delivery, terms);
    return [
      '您好！请问目前有无以下方向的' + (rail ? '多式联运' : '海运') + '服务？如有，烦请提供方案和报价。',
      '',
      '询价方向：' + route.title,
      route.reference ? '历史参考点：' + route.reference + '（仅供参考，请核实本次实际经停和中转安排）。' : null,
      '货品：' + goods,
      terms.cargo ? '货型：' + terms.cargo : null,
      '货量 / 箱型：' + quantity,
      '备货日：' + (ready || '待定，请告知最近班次的最晚交货时间'),
      pickup ? '供货地 / 集货安排：' + pickup : null,
      terms.due ? '最晚交货日：' + terms.due + '，请确认能否按时交到约定地点。' : null,
      terms.currency ? '希望报价币种：' + terms.currency : null,
      terms.scope ? '交货点与费用范围：' + terms.scope : null,
      delivery,
      '',
      rail ? '本次只询以上境内联运区段。请核实车次、发到站、实际换装地、同批交接凭证、最晚交接及各段预计到发时间。' : null,
      '请船公司确认这类货和箱型能否承运。请列明船名、航次、剩余可订舱位、运价和报价有效期，以及预计开航和到港时间。',
      rail ? '请分段注明最晚进场、截单和截港时间及时区。若涉及跨境手续，另列截关时间。'
           : '请分列最晚进场、截港、截单、截关及核实总重（VGM）的截止时间、适用地点和时区。不适用项请注明。',
      rail ? '请说明换装等待、错过班次的改配方案及到货延误风险。'
           : '能否直达？如需中转，请注明在哪里中转、预计要等多久。如果集装箱没能装船、船舶跳过计划停靠的港口或未赶上下一程，请说明改走哪一班、到货可能延误多久。',
      route.inbound ? '请说明到港后如何换单、放行后如何提货。货物能免费堆放几天？集装箱能免费使用几天？超期怎么收费？' : null,
      rail ? '请报全程费用，分列海运费、铁路运费、港口作业费、铁路到发站作业费及各换装地的换装费、等待费。' + transfer
           : '请报全程费用，分列海运费、起运港和目的港杂费及附加费。',
      pickup || services.includes('group') ? '集货安排：能否从各供货地提货后集中出运？请说明集货仓位置、最晚到仓时间、提货及仓储费。' : null,
      ...services.map(key => {
        if (key === 'ecommerce' && rail && route.id === 'north') return '跨境电商：如有国际来货，洋浦卸箱后由谁确认可交境内船？请列转至钦州换装、重庆到站与末端入仓安排。国际运输另行报价，不并入本次境内运费。';
        if (key === 'ecommerce' && rail) return '跨境电商：若另接国际段，请单列洋浦交接方式、等待时间与责任。国际运输、海外仓入仓预约及退件另行报价，不并入本次境内运费。';
        if (key === 'ecommerce' && route.inbound) return '跨境电商：到港后谁负责申报、提箱、入仓预约和退件？请分列报关、堆存、入仓及末端派送费用。';
        if (key === 'agency' && rail) return '代办：境内段订舱、铁路运单、换装交接分别由谁办理？请列授权资料、办理时间、代理费及代垫费用。如涉及跨境手续请另报。';
        if (key === 'agency' && route.inbound) return '代办：到港换单、申报和提箱分别需要什么授权及单证？请列办理时间、代理费、代垫费用和未含项目。';
        return questions[key];
      }),
      ...services.map(key => window.HainanExport?.note(route, key)).filter(Boolean),
      '请注明报价币种、计费单位和有效期，写明从哪里运到哪里、费用包含和不包含哪些项目，以及税费是否另付、由谁承担。本次仅询价，谢谢！'
    ].filter(line => line !== null).join('\n');
  }

  function layout(id) {
    return `
      <div class="ship-inq-route">
        <span class="ship-inq-mode"></span>
        <strong class="ship-inq-title"></strong>
        <span class="ship-inq-stops"></span>
        <span class="ship-inq-cargo-note" role="status"></span>
        <span class="ship-inq-service-note" aria-live="polite"></span>
      </div>
      <fieldset class="ship-inq-fields" aria-label="货运询价信息">
        <div class="ship-inq-row">
          <div>
            <label>货品<input class="ship-inq-goods" type="text" required maxlength="100" autocomplete="off" spellcheck="false" placeholder="例如，袋装咖啡豆"></label>
            <div class="ship-inq-error" id="${id}-goods" role="alert"></div>
          </div>
          <div>
            <label>货型（选填）<input class="ship-inq-cargo" type="text" maxlength="48" autocomplete="off" spellcheck="false" placeholder="例如，冷藏货"></label>
            <div class="ship-inq-error" id="${id}-cargo" role="alert"></div>
          </div>
        </div>
        <div class="ship-inq-row">
          <div>
            <label>货量 / 箱型<input class="ship-inq-quantity" type="text" required maxlength="80" autocomplete="off" spellcheck="false" placeholder="例如，5 吨或 1 × 40HQ"></label>
            <div class="ship-inq-error" id="${id}-quantity" role="alert"></div>
          </div>
          <div>
            <label>备货日（本地日期，可留空）<input class="ship-inq-ready" type="date" autocomplete="off"></label>
            <div class="ship-inq-error" id="${id}-ready" role="alert"></div>
            <div class="ship-inq-past" hidden>
              <span>备货日已过，可修改日期或留空。</span>
              <label><input type="checkbox" autocomplete="off">确认货已备妥</label>
            </div>
          </div>
        </div>
        <div>
          <label>供货地 / 集货安排（选填）<input class="ship-inq-pickup" type="text" maxlength="120" autocomplete="off" spellcheck="false" placeholder="例如，重庆、成都分两地提货" aria-describedby="${id}-privacy"></label>
          <div class="ship-inq-note" id="${id}-privacy">只填城市和安排，请勿填写供应商名称或联系方式。</div>
        </div>
        <details class="ship-inq-terms">
          <summary>交货日、币种和费用范围（选填）</summary>
          <div class="ship-inq-row">
            <div>
              <label>最晚交货日（本地日期）<input class="ship-inq-due" type="date" autocomplete="off"></label>
              <div class="ship-inq-error" id="${id}-due" role="alert"></div>
            </div>
            <div>
              <label>报价币种<input class="ship-inq-currency" type="text" maxlength="24" autocomplete="off" placeholder="例如，人民币"></label>
              <div class="ship-inq-error" id="${id}-currency" role="alert"></div>
            </div>
          </div>
          <label>交货点与费用范围<input class="ship-inq-scope" type="text" maxlength="120" autocomplete="off" placeholder="例如，送至曼谷仓，税费分列"></label>
          <div class="ship-inq-error" id="${id}-scope" role="alert"></div>
          <div class="ship-inq-note">请写城市或港站，省去详细地址和联系人。交货日与备货日按同一本地日历核对。</div>
        </details>
        <fieldset class="ship-inq-services">
          <legend>附加服务（可多选）</legend>
          <div class="ship-inq-options">
            <label><input type="checkbox" autocomplete="off" value="group">联合采购</label>
            <label><input type="checkbox" autocomplete="off" value="lcl">拼箱集运</label>
            <label><input type="checkbox" autocomplete="off" value="ecommerce">跨境电商</label>
            <label><input type="checkbox" autocomplete="off" value="agency">代办</label>
          </div>
        </fieldset>
        <div class="ship-inq-lastmile" hidden>
          <div class="ship-inq-row">
            <div>
              <label>末端城市（选填）<input class="ship-inq-city" type="text" maxlength="48" autocomplete="off" spellcheck="false" placeholder="例如，曼谷"></label>
              <div class="ship-inq-error" id="${id}-city" role="alert"></div>
            </div>
            <div>
              <label>销售期（天，选填）<input class="ship-inq-period" type="text" inputmode="numeric" autocomplete="off" placeholder="例如，30"></label>
              <div class="ship-inq-error" id="${id}-period" role="alert"></div>
            </div>
          </div>
          <div class="ship-inq-note">跨境电商按送达城市和同一销售期比价。请勿填写收件人、电话或详细地址。</div>
        </div>
      </fieldset>
      <div class="ship-inq-toolbar">
        <div class="ship-inq-actions">
          <button type="button" class="ship-inq-generate">生成询价函</button>
          <button type="button" class="ship-inq-copy" disabled>复制全文</button>
        </div>
        <div class="ship-inq-status" role="status"></div>
      </div>
      <textarea class="ship-inq-letter" aria-label="询价函正文" readonly hidden autocomplete="off" spellcheck="false"></textarea>`;
  }

  // 不支持 field-sizing 的浏览器在换行宽度改变、弹窗重新打开时补算正文高度。
  function autoSize(letter) {
    if (window.CSS?.supports('field-sizing', 'content')) return;
    const expand = () => {
      if (!letter.clientWidth) return;
      letter.style.height = 'auto';
      letter.style.height = (letter.scrollHeight + letter.offsetHeight - letter.clientHeight) + 'px';
    };
    if (window.ResizeObserver) {
      let width;
      new ResizeObserver(() => {
        if (width === letter.clientWidth) return;
        width = letter.clientWidth;
        expand();
      }).observe(letter);
    }
    return expand;
  }

  function mount(container, onEdit) {
    const root = document.createElement('div');
    root.className = 'ship-inq-root';
    root.innerHTML = layout('ship-inq-' + (++instance));
    container.replaceChildren(root);

    const find = name => root.querySelector('.ship-inq-' + name);
    const fields = find('fields');
    const goods = find('goods');
    const cargo = find('cargo');
    const cargoNote = find('cargo-note');
    const due = find('due'), currency = find('currency'), scope = find('scope');
    const quantity = find('quantity');
    const ready = find('ready');
    const past = find('past');
    const confirmed = past.querySelector('input');
    const pickup = find('pickup');
    const options = [...find('options').querySelectorAll('input')];
    const city = find('city'), period = find('period'), lastMile = find('lastmile');
    const ecommerce = options.find(item => item.value === 'ecommerce');
    function showDelivery() {
      lastMile.hidden = !(route?.mode === 'sea' && !route.inbound && ecommerce.checked);
      if (lastMile.hidden) {
        if (lastMile.querySelector('[aria-invalid]')) clearError();
        city.value = period.value = '';
      }
    }
    const addedServices = new Set();
    let hasDrafted = false;
    const batchFields = [goods, quantity, pickup, cargo];
    const established = new Set();
    let touched = false;
    const generate = find('generate');
    const copy = find('copy');
    const toolbar = find('toolbar');
    const letter = find('letter');
    const expand = autoSize(letter);
    const status = find('status');
    const hint = '只在本页生成草稿，不保存也不发送。';
    const edited = '信息已修改，请重新生成询价函。';
    let route;
    let revision = 0;
    let midnight;

    function clearError() {
      const invalid = fields.querySelector('[aria-invalid]');
      if (!invalid) return;
      invalid.removeAttribute('aria-invalid');
      invalid.removeAttribute('aria-describedby');
      invalid.closest('label').nextElementSibling.textContent = '';
    }

    function invalidate(message) {
      revision++;
      copy.disabled = true;
      letter.hidden = true;
      letter.value = '';
      status.textContent = message;
    }

    function setRoute(value) {
      const next = normalizeRoute(value);
      if (route && next && route.id === next.id && route.title === next.title &&
          route.reference === next.reference && route.mode === next.mode) return;
      route = next;
      clearTimeout(midnight);
      clearError();
      fields.disabled = generate.disabled = !route;
      goods.value = quantity.value = ready.value = pickup.value = cargo.value = '';
      cargoNote.textContent = '';
      due.value = currency.value = scope.value = '';
      find('terms').open = false;
      touched = false;
      past.hidden = true;
      confirmed.checked = false;
      options.forEach(option => { option.checked = false; });
      showDelivery();
      resetServiceNote();
      hasDrafted = false;
      established.clear();
      find('mode').textContent = route ? '询价方向 · ' + ({ sea: '海运', river: '江海直达' }[route.mode] || '多式联运') : '';
      find('title').textContent = route?.title || '请先选择线路';
      find('stops').textContent = route?.reference ? '历史参考点：' + route.reference + '，当前服务待确认' : '';
      invalidate(hint);
    }

    function resetServiceNote() {
      addedServices.clear();
      find('service-note').textContent = '';
    }

    // 航线筛选只可给从未填写过的本线路空表带入货型，不能替换手填、服务选择或已清空的用户输入。
    function setCargoHint(label) {
      const value = typeof label === 'string' ? label.trim() : '';
      cargoNote.textContent = '';
      if (!route || !value || value.length > cargo.maxLength) return false;
      if (touched || hasDrafted ||
          [...fields.querySelectorAll('input')].some(el => el.type === 'checkbox' ? el.checked : el.value || el.validity.badInput)) {
        cargoNote.textContent = '已保留这条线路的原稿。你这次选了“' + value + '”，请核对原稿中的货型。';
        return false;
      }
      cargo.value = value;
      established.add(cargo);
      return true;
    }

    function showServiceNote() {
      const names = [...addedServices].map(option => option.closest('label').textContent.trim());
      const action = hasDrafted ? '请重新生成询价函。' : '填写后生成询价函。';
      find('service-note').textContent = names.length ? '已勾选' + names.join('、') + '，' + action : '';
    }

    function addService(key) {
      const option = options.find(item => item.value === key);
      if (!route || !option) return false;
      if (!option.checked) {
        option.checked = true;
        onEdit?.();
        showDelivery();
        addedServices.add(option);
        showServiceNote();
        if (!letter.hidden) invalidate(edited);
      }
      return true;
    }

    function currentText() {
      const services = options.filter(option => option.checked).map(option => option.value);
      const date = ready.value + (isPast(ready.value) && confirmed.checked ? '（货已备妥）' : '');
      const delivery = lastMile.hidden ? null :
        '末端城市：' + (city.value.trim() || '待确认') +
        '，销售期：' + (period.value.trim() ? period.value.trim() + ' 天' : '待确认') +
        '。请按相同送达范围和期间比较。港到港费用请单列，另列送仓、入仓及末端费用，标出已含项。小包直发请另核实际路径与时效。';
      return compose(route, goods.value.trim(), quantity.value.trim(), date, pickup.value.trim(), services, delivery, {
        cargo:cargo.value.trim(), due:due.value, currency:currency.value.trim(), scope:scope.value.trim()
      });
    }

    function watchReadyDay() {
      clearTimeout(midnight);
      const expired = ready.validity.valid && isPast(ready.value);
      if (past.hidden === expired) {
        past.hidden = !expired;
        confirmed.checked = false;
        if (!letter.hidden) invalidate(expired ? '已跨过备货日。请确认货已备妥或更新日期，再生成。' : '本地日期变化，请重新核对备货日。');
      }
      const pastDue = isPast(due.value);
      if (pastDue && !letter.hidden) invalidate('最晚交货日已过。请更新日期或留空后重新生成。');
      if ((ready.value && !expired) || (due.value && !pastDue)) {
        const next = new Date();
        next.setHours(24,0,0,50);
        midnight = setTimeout(watchReadyDay, Math.max(100, next.getTime() - Date.now()));
      }
    }
    function changed(event) {
      touched = true;
      onEdit?.();
      if (event.target === cargo) cargoNote.textContent = '';
      if (event.target === ecommerce) showDelivery();
      if (!event.target.checked && addedServices.delete(event.target)) showServiceNote();
      if (event.target === ready) {
        past.hidden = !isPast(ready.value);
        confirmed.checked = false;
        watchReadyDay();
      }
      if (event.target === due) watchReadyDay();
      if (event.target.hasAttribute('aria-invalid') || (event.target === ready && due.hasAttribute('aria-invalid')) ||
          (event.target === confirmed && ready.hasAttribute('aria-invalid'))) clearError();
      if (!letter.hidden) invalidate(edited);
      if (batchFields.includes(event.target)) {
        if ((hasDrafted || established.has(event.target)) && (city.value || period.value)) {
          city.value = period.value = '';
          if (lastMile.querySelector('[aria-invalid]')) clearError();
          status.textContent = '这批货的信息已改，请重新核对送达城市和销售期。';
        }
        // 先勾服务再逐字填写空表，保留首次附问。改掉已填过的货量等信息，即使尚未生成首封，也要重核。
        if ((hasDrafted || established.has(event.target)) && window.HainanExport?.withdraw?.(route)) {
          status.textContent = '本批信息有变，已撤下试算附加问题。可直接生成通用询价，或回到出海服务重新勾选。';
        }
        if (event.type === 'change' && event.target.value.trim()) established.add(event.target);
      }
    }

    function validate() {
      clearError();
      past.hidden = !isPast(ready.value);
      const checks = [
        [goods, !goods.value.trim() && '请填写货品。'],
        [quantity, !quantity.value.trim() && '请填写货量或箱型。'],
        [city, !lastMile.hidden && /[\u0000-\u001f\u202a-\u202e\u2066-\u2069@<>]|\d{5}/u.test(city.value) && '只填城市，请省去联系信息或详细地址。'],
        [period, !lastMile.hidden && period.value.trim() && !/^[1-9]\d{0,3}$/.test(period.value.trim()) && '销售期请填 1 至 9999 的整天数，或留空待确认。'],
        [ready, !ready.validity.valid && '请填写完整日期或留空。'],
        [ready, !past.hidden && !confirmed.checked && '保留原日期需确认货已备妥。'],
        [due, !due.validity.valid && '请填写完整交货日期或留空。'],
        [due, isPast(due.value) && '最晚交货日已过，请更新或留空。'],
        [due, due.valueAsNumber < ready.valueAsNumber && '最晚交货日不能早于备货日。']
      ];
      for (const [input, message] of checks) {
        if (!message) continue;
        invalidate(hint);
        const error = input.closest('label').nextElementSibling;
        error.textContent = message;
        input.setAttribute('aria-invalid', 'true');
        input.setAttribute('aria-describedby', error.id);
        if (input === due) find('terms').open = true;
        input.focus({ preventScroll: true });
        input.closest('label').parentElement.scrollIntoView({ block: 'center' });
        return false;
      }
      return true;
    }

    fields.addEventListener('input', changed);
    fields.addEventListener('change', changed);
    for (const name of ['pageshow','focus']) window.addEventListener(name, watchReadyDay);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) watchReadyDay(); });
    generate.addEventListener('click', () => {
      if (!validate()) return;
      revision++;
      letter.value = currentText();
      hasDrafted = true;
      resetServiceNote();
      letter.hidden = false;
      expand?.();
      copy.disabled = false;
      status.textContent = '询价函已生成。请核对货品、货量和要问的事项，再复制给货代。';
      const dialog = root.closest('dialog');
      // Match the sticky heading so scrolled text cannot show between the two bars.
      const heading = dialog?.querySelector('header');
      toolbar.style.top = heading ? heading.offsetHeight + 'px' : '0px';
      letter.focus({ preventScroll: true });
      toolbar.scrollIntoView({ block: 'start' });
    });

    copy.addEventListener('click', async () => {
      if (!route || letter.hidden || !validate()) return;
      if (letter.value !== currentText()) {
        invalidate(edited);
        return;
      }
      // 切线、编辑或重新生成后，旧复制请求不能改变新函的提示或焦点。
      const ticket = revision;
      copy.disabled = true;
      try {
        await navigator.clipboard.writeText(letter.value);
        if (ticket === revision) status.textContent = '已复制全文，尚未发送。';
      } catch {
        if (ticket !== revision) return;
        status.textContent = '自动复制失败，已选中正文，请长按复制或按 Ctrl+C。';
        letter.focus({ preventScroll: true });
        letter.select();
      } finally {
        if (ticket === revision) copy.disabled = false;
      }
    });

    setRoute(null);
    function checkSupplement() {
      watchReadyDay();
      for (const field of batchFields) if (field.value.trim()) established.add(field);
      if (!letter.hidden && letter.value !== currentText()) invalidate(edited);
    }
    return { setRoute, setCargoHint, addService, checkSupplement };
  }

  window.ShippingInquiry = { mount };
})();
