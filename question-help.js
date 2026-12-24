/* Short, optional explanations live beside the field. Only an explicit click opens chat. */
(() => {
  'use strict';
  let active, lastPage, serial = 0;
  const triggers = new WeakMap();
  const controls = new WeakMap();
  const questions = new Map();
  const make = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
  };
  function close(restore = false) {
    if (!active) return;
    const {button, panel} = active;
    active = null;
    button.setAttribute('aria-expanded', 'false');
    button.removeAttribute('aria-controls');
    panel.remove();
    if (restore && button.isConnected) button.focus({preventScroll:true});
  }
  function attach(anchor, spec) {
    if (!anchor || !spec?.tip || !spec.example || !spec.question) return;
    questions.set(spec.question,{tip:spec.tip,example:spec.example});
    // Branches can redraw a persistent heading for a different question.
    const mounted = triggers.get(anchor);
    if (mounted?.button.isConnected) {
      if (active?.button === mounted.button && mounted.spec.question !== spec.question) close();
      mounted.spec = spec;
      mounted.button.setAttribute('aria-label', (spec.title || anchor.textContent.trim()) + '的填写提示');
      return mounted.button;
    }
    const heading = /^H[1-6]$/.test(anchor.tagName);
    const line = make(heading ? 'div' : 'span','question-help-line' + (heading ? ' question-help-heading' : ''));
    anchor.before(line);
    line.append(anchor);
    const button = make('button','question-help-trigger');
    button.type = 'button';
    const icon=make('span','','?');
    icon.setAttribute('aria-hidden','true');
    button.append(icon);
    button.setAttribute('aria-label',(spec.title || anchor.textContent.trim())+'的填写提示');
    button.setAttribute('aria-expanded','false');
    line.append(button);
    const item = {button,spec};
    triggers.set(anchor,item);triggers.set(button,item);
    button.addEventListener('click', () => {
      if (active?.button === button) { close(true); return; }
      close();
      const info=item.spec;
      const panel=make('div','question-help-pop');
      panel.id='question-help-'+(++serial);
      panel.setAttribute('role','region');
      panel.setAttribute('aria-label',(info.title || anchor.textContent.trim())+'的填写提示');
      panel.append(make('p','question-help-tip',info.tip),make('p','question-help-example','例如，'+info.example));
      const ask=make('button','question-help-ask','问关税小助手');
      ask.type='button'; ask.dataset.helpAsk='';
      panel.append(ask);
      (line.closest('.manifest-line') || line).after(panel);
      active={button,panel};
      button.setAttribute('aria-controls',panel.id);
      button.setAttribute('aria-expanded','true');
      ask.addEventListener('click', () => {
        close(true);
        if(info.orderQuestion){window.HainanCompanion.open(info.question);return;}
        if(info.contextKey) window.dispatchEvent(new CustomEvent('hainan:field-help',{detail:{field:info.contextKey}}));
        window.HainanCompanion.openHelp(info.question,info.control);
      });
    });
    return button;
  }
  function field(input, spec) {
    if (!input || !spec) return;
    controls.set(input,spec);
    const label=input.labels?.[0] || input.closest('label');
    if (!label) return;
    if (!label.contains(input)) return attach(label,{...spec,control:input});
    // Keep the native label connected to its input and keep the help button
    // outside the label, so reading a hint can never select or edit a value.
    let caption=label.querySelector(':scope > span:first-child');
    if (!caption && label.firstChild?.nodeType === Node.TEXT_NODE && label.firstChild.textContent.trim()) {
      caption=make('span','',label.firstChild.textContent.trim());
      label.firstChild.replaceWith(caption);
    }
    if (!caption || caption.contains(input)) return;
    const box=make('div',label.className);
    if (!input.id) input.id='question-field-'+(++serial);
    label.before(box);
    box.append(...label.childNodes);
    label.className=caption.className;
    label.htmlFor=input.id;
    caption.replaceWith(label); label.append(...caption.childNodes);
    return attach(label,{...spec,control:input});
  }
  document.addEventListener('pointerdown',e=>{
    if (active && !active.button.contains(e.target) && !active.panel.contains(e.target)) close();
  },true);
  document.addEventListener('keydown',e=>{
    if (active && e.key==='Escape' && !e.isComposing) {
      e.preventDefault(); e.stopPropagation();close(true);
    }
  },true);
  window.HainanQuestionHelp={attach,field,close,guide:question=>questions.get(question),forControl:input=>controls.get(input),forElement:el=>controls.get(el)||triggers.get(el)?.spec};
  document.addEventListener('close',e=>{if(active && e.target.contains(active.button)) close();},true);

  const note=(tip,example,question)=>({tip,example,question});
  function exportReportHint(kind){
    const examples={processing:'境外料件在海南加工后出口，可以先请进口方按料件编码核对征税目录。',
      transit:'内地成品经海南出口，可以请货代把内地直发和经海南发货两份全程报价放在一起比较。',
      unknown:'境外买料在海南加工，先查进口条件。内地成品经海南发货，先比运费和船期。'};
    return {...note('先看这批货怎样进海南、怎样出口，再核对境外买方要办哪些手续。小助手可以接着这笔订单说明。',
      examples[kind]||examples.unknown,'我的产品卖到海外，海南对这单有什么帮助？'),orderQuestion:true};
  }
  const hints={
    story:note('说说手上有什么货，打算怎么加工，或准备卖到哪里。先写你知道的部分。','进口阀体，在海南装成调节阀，卖给广东的工厂。','我第一次做这笔测算，业务描述从哪里写起？'),
    flow:note('看成品最终交给哪里的买家。还没谈妥，可以选“去向未定”。','在海南装好阀门，交给广州客户，就选“卖到内地”。','成品在海南出厂，销售去向该按哪里填？'),
    company:note('填实际做这批货的工厂或公司。先写简称也行，筹建中可以留空。','只知道“精嘉阀门”，可以先填简称，再请助手查是哪家。','如果我只知道生产企业的简称，该怎么填这栏？'),
    product:note('填工厂加工完、交给客户的成品名称。可以照销售报价单上的品名写。','进口的是阀体，组装后卖的是调节阀，这里填“调节阀”。','内销成品该填原料名称，还是客户收到的产品？'),
    flowDate:note('按这批成品在岛内实际销售的日期填。计划中的交易可等日期确定再补。','合同约定在十二月十日销售，就先核对这天是否也是实际销售日期。','岛内销售日期要从哪份单据上找？'),
    imported:note('先看这批成品实际用掉多少进口料件。核对进口成交价和运抵境内输入地点、起卸前的运保费，已经含在报价里的费用只算一次。','100 个进口阀体每个 200 元，报价已含上述运保费，这里填 20,000 元。','进口料件只有单价和数量，运费也在报价里，这一栏怎么填？'),
    domestic:note('把这批货实际用掉的境内料件按不含增值税的到厂价加总。确实没用，才填 0。','仓库买了 30 个金托，这批用了 10 个，就取这 10 个的金额。','境内采购了一整批材料，但这次只用一部分，金额怎么填？'),
    sale:note('在谈价时填客户希望的整批价格，签约后可改填实际成交价。报价比较按不含税、考虑折扣的金额试算。申报以实际成交价格为基础，税款与折扣按计税价格规定核对。','客户计划买 100 件，每件不含税 500 元，整批先按 50,000 元试算。','报价和实际成交价该怎么填？'),
    supplierName:note('照采购单填写供货企业的全称或统一社会信用代码。','同一集团有几家工厂时，填实际供应这批料的那一家。','供应商和在海南加工的工厂是同一家吗？'),
    supplierGoods:note('填供货企业卖给你的原料名称和形态，供货清单上怎么写就怎么填。','咖啡生豆和磨好的咖啡粉是两种货物，需要分别查。','同一家供应商换了一种原料，还要重新核对吗？'),
    quoteCommonCost:note('把这笔订单里两种方案都要花的直接成本加起来，按不含可抵扣进项税的口径计算。','把本批原料、人工、加工、检测、运输等直接成本各算一次。','这张报价里哪些成本已经算过了？'),
    quoteOrdinaryDuty:note('填普通纳税方案下这批货的关税金额。请用同一批货的报价或税票核对。','关税为 27,000 元就填 27000，不填税率。','普通纳税的关税金额怎么填？'),
    quoteReliefCost:note('只填采用享惠方案另需的费用。已计入共同成本的部分不用再加。','若另付 1,000 元运费就填 1000，没有额外费用填 0。','享惠方案另需的费用包括哪些？'),
    material:note('看进口报关单或采购清单，填实际用于本批生产的料件。','进口裸石后在海南镶嵌成戒指，这里可以填“进口裸石”。','进口料件该写商品名还是最终成品名？'),
    origin:note('核对进口料件的原产地。可以从报关单的原产国（地区）栏找。','通过新加坡贸易商买货，先看原产地单据，再决定填哪个国家。','供应商所在地和报关单原产地不同，这栏怎么填？'),
    threshold:note('把这一批的进口料件、境内料件和成品售价放在一起看。页面会提示还缺哪一项。','成品售价填的是 100 件，料件也要取生产这 100 件实际用掉的金额。','我该怎么核对这批货的加工增值率？'),
    conditions:note('先看哪项还写着“不确定”。找得到的单据先核，其他项可以稍后再补。','比例已达到，也要看实际生产企业以及产品、料件的备案情况。','已经有加工增值率，接下来先核对哪份资料？'),
    legal:note('拿实际生产企业的营业执照，看全称、登记地址和企业类型。','集团在上海、工厂在海南，就核对负责海南生产的那个主体。','工厂和总部名称不同，我应该看谁的营业执照？'),
    industry:note('核对在海南实际做的项目和产品，再找对应的鼓励类产业目录条目。','做医疗设备时，可以先写明设备名称、用途，以及在海南完成的工序。','不知道我的项目属于哪个鼓励类条目，从哪查？'),
    filing:note('找负责报关的同事要备案清单，核对上面的企业、成品、料件和工艺。','只有营业执照，手头还没有备案信息，可以先选“不确定”。','我手上只有营业执照，要怎么查产品和料件有没有备案？'),
    process:note('从原料进厂说到成品出厂，列出海南工厂实际做了什么。','采购单写“阀体”，工艺卡写“装配、试压”，就把这两步写出来。','我的工艺卡该看哪些步骤，才能回答是否只做简单处理？'),
    exceptions:note('按这批货的税号、原产地和申报日期核对是否涉及页面列出的特殊措施。没有核实，可先选“不确定”。','进口不同原产地的同款零件，要分别查各自适用的措施。','不知道料件是否涉及特殊措施，先准备哪些信息？'),
    regime:note('先看进口报关单上的监管方式，再核对这批料件的关税缴款记录。','有的料件已缴税，有的仍保税，可以选“部分已缴或不确定”。','怎么从报关单和缴款记录看出进口时是否已经缴清关税？'),
    publicSpec:note('写能区分产品的公开型号、材质、用途或规格。','同样叫泵，可以补“输送饮用水的不锈钢离心泵”。','产品规格或用途写到什么程度才够？'),
    processDetail:note('按操作顺序列出工厂实际完成的几步，可以照工艺卡简写。','先装配阀体和阀芯，再试压，最后包装。','怎样把工艺卡上的步骤写成一段简单说明？'),
    compareMode:note('想决定要不要去海南设厂，就比较两地生产。已经在海南生产，就比较同一订单享惠前后的费用。','温州工厂考虑去海南设新厂，可以选“拟在海南设厂，与内地生产比较”。','我的业务该和哪个方案比成本？'),
    dutyMode:note('看报关料件是否都按同一税率计税。税率不同，可以分行计算。','阀体和电动执行器适用不同税率时，选“各料件分别计税”。','不同料件有不同税率，怎么估算整批关税？'),
    rate:note('按该料件的税号、原产地和申报日期核对适用税率。未知可留空。','如果资料上已经确认是 4%，这里填 4。','没有确认进口料件税率时，从哪查起？'),
    paid:note('找一批数量和料件相当的订单，核对缴款书里的基础进口关税金额。','一张单据同时列关税和增值税，先单独找出关税那一项。','可比订单的实缴基础进口关税该看哪一栏？'),
    extra:note('用海南方案的非关税费用减去对照方案的相同费用。两边按同一数量、同一交付条件比较。','同批运费从 5,000 元变为 7,000 元，其他费用相同，这里填 2,000。','两地运费不同，新增费用这一栏该怎么填？'),
    baseline:note('取对照方案下整批货的总成本，包含该批关税。这个数用于计算成本升降的百分比。','报价只写了加工费时，先留空，等整批成本齐了再补。','我手上只有加工费，能填进整批综合成本吗？'),
    result:note('先看结论依赖哪些假设，再核对报告里仍缺的材料。点回原题就能补。','若售价已经填好，但备案情况还未知，就先找关务同事核对备案清单。','帮我看看这份报告，下一步最值得核实什么？'),
    choice:note('看清每个候选对应的业务事实，选当前最接近的一项，稍后可以修改。','公开资料只提到集团时，可先保留待核，等拿到本批企业单据再选。','这些工作假设我该根据什么来选？'),
    qty:note('按当前这一行填本批实际使用或售出的数量，单位和单价一致。','单价按件、这批用 80 件，就填 80。','整批数量和本批用量不同，这一行该填哪个？'),
    price:note('看当前字段写的是单价还是整批采购金额，再按报价单位填写。','进口件报价为每件 12 美元，单价填 12，并单独核对汇率。','单价、数量和整批金额怎么对应？'),
    fx:note('填一单位报价币种折合多少人民币，按你这笔业务核实的汇率换算。','原报价本身就是人民币，填 1。','报价币种和人民币不同，汇率这一格怎么填？'),
    fee:note('只填本行价格之外另付的运费或保险费，核对费用覆盖的路段。','供应商已经把相关费用都计入报价，这栏填 0。','报价里已经含了运费，还需要再填运费吗？'),
    vat:note('看报价或发票写的是含税还是不含税，按该行已含的增值税率填。','单价写着“不含增值税”，这里填 0。','怎么判断报价金额里有没有包含增值税？'),
    rebate:note('填本批销售实际给客户的整批折扣或返利，单位与本行说明一致。','客户这批合计享受折扣 500 元，就按整批填 500。','销售折扣要填每件的还是整批的？'),
    dutyAmount:note('找这一行进口料件对应的计税金额，金额与本批数量要对得上。','两种零件分别申报，就各用自己的计税金额。','这项料件的计税金额从哪份单据找？'),
    basis:note('记下这项税率的来源，方便以后按同一税号、原产地和日期复核。','可以写报关单上的税号、原产国和申报日期。','税率依据这一栏，留下哪些信息方便复核？')
  };
  // One entry per journey page. The six eligibility questions share the conditions page; each row gets its own hint below.
  const stages=['story','flow','imported','domestic','sale','threshold','conditions','compareMode','result'];
  const lineHints={
    domestic:{
      price:note('取本批实际用掉的境内料件采购金额。整单买了多批共用的材料，可以先按本批领用数量算出来。','金托每个 300 元，这批用了 10 个，就填 3,000 元。','境内采购金额是填整张发票，还是只填这批领用的部分？'),
      fee:note('填这批境内料件另付的不含税到厂运杂费。采购价已经包含的部分只计一次。','同一批金托另付 80 元不含税到厂运费，就填 80。','境内供应商送货到厂，这栏的运费怎么填？')
    },
    sale:{
      price:note('填每件成品卖给客户的成交单价，下一栏再填这批卖了多少件。','每台调节阀卖 500 元，这一格填 500。','报价单既有单价也有合同总价，成交单价该抄哪项？'),
      qty:note('填这一批实际卖给客户的成品数量，计量单位要和成交单价一致。','合同按台计价，这批交付 80 台，就填 80。','这批成品只卖出了一部分，销售数量填多少？')
    }
  };
  const work=document.getElementById('work');
  if (!work) return;
  const documentExamples={currency:'报价写 USD，就选“美元 USD”。',unitPrice:'每件 10 美元，单价填 10。',
    documentTotal:'这批货款合计 1,000 美元，金额填 1000，币种选美元。',quantity:'每箱计价、这批用 8 箱，数量填 8。',
    mode:'有整张报价的货款合计时，选“整批总价”。',unit:'按公斤报价，这里写“公斤”。',
    importBasis:'一口价里含进口税款，供货方还没拆出货款，就选“尚未拆分”。',
    taxBasis:'发票写明价税合计时选“含增值税”。',taxRate:'单据列明税率 13%，这里填 13。',
    discount:'客户单独享受 100 单位原币折扣，这里填 100。'};
  // Reuse the same authored explanations in the offline site directory.
  window.HainanQuestionHelp.directory = () => [
    ...Object.entries(hints).map(([key,spec])=>({key,...spec})),
    ...Object.entries(lineHints).flatMap(([key,items])=>Object.values(items).map(spec=>({key,...spec})))
  ];
  function documentHint(d){
    const key=d.lineField;
    const example=documentExamples[key]||(/Status$/.test(key)?'报价里已经包括这项费用，就选“报价已含或无此费用”。':
      /Amount$/.test(key)?'另付这项费用 50 欧元，填 50，再选欧元。':
      /Currency$/.test(key)?'运费由货代以欧元报价，这项费用就选欧元。':'例如合同写明 1 美元折 7.20 元人民币，手填 7.20。');
    return note(d.quoteTip,example,d.quoteLabel+'怎么填？');
  }
  function refresh() {
    if (active && (!active.button.isConnected || document.body.dataset.page!==lastPage)) close();
    lastPage=document.body.dataset.page;
    const stage=document.body.dataset.helpStage || stages[Number(document.body.dataset.page)];
    const hasMainField = {story:'#story',imported:'[data-value="imported"]',domestic:'[data-value="domestic"]',sale:'[data-value="sale"]',compareMode:'[data-compare-mode]'}[stage];
    const title=document.getElementById('title');
    // The same heading element is reused on all pages.
    const showHeading=Boolean(stage && (!hasMainField || !work.querySelector(hasMainField)));
    if (showHeading){
      const exportDoc=stage==='result'&&work.querySelector('#quickConclDoc[data-export-kind]');
      const spec=exportDoc?exportReportHint(exportDoc.dataset.exportKind):hints[stage];
      attach(title,{...spec,title:title.textContent.trim()});
    }
    const headingButton=triggers.get(title)?.button;
    if (headingButton) headingButton.hidden=!showHeading;
    for (const row of work.querySelectorAll('[data-condition-row]')) {
      const heading=row.querySelector('h3'), spec=hints[row.dataset.conditionRow];
      if (heading && spec) attach(heading,{...spec,title:heading.textContent.trim(),contextKey:row.dataset.conditionRow});
    }
    for (const input of work.querySelectorAll('input,textarea,select')) {
      const d=input.dataset;
      const key=input.id==='story'?'story':d.public || d.value || d.supplierField || d.lineField ||
        ({name:'material',amount:'dutyAmount',rate:'rate',basis:'basis'})[d.dutyField] ||
        (input.hasAttribute('data-flow-date')?'flowDate':input.hasAttribute('data-compare-mode')?'compareMode':
         input.hasAttribute('data-duty-mode')?'dutyMode':input.hasAttribute('data-field-choice')?'choice':'');
      const spec=d.quoteTip?documentHint(d):lineHints[d.lineKey]?.[key] || hints[key];
      if (spec) field(input,{...spec,contextKey:d.public || d.value || d.lineKey || key});
    }
  }
  refresh();
  window.addEventListener('hainan:journey-render',refresh);
  // Line editors and lookup choices can update without a page change.
  new MutationObserver(records=>{
    if(records.some(r=>[...r.addedNodes].some(n=>n.nodeType===1 &&
      (n.matches('input,select,textarea,fieldset') || (!n.matches('.question-help-line,.question-help-pop') && n.querySelector('input,select,textarea')))))) refresh();
  }).observe(work,{childList:true,subtree:true});
})();
