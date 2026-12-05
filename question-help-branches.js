(() => {
  'use strict';

  const product = {
    title: '商品名或商品编码',
    tip: '填这件货平时叫什么。知道税号也可以直接填。',
    example: '找齿轮泵可以先搜“齿轮泵”。结果太多，再看用途和规格。',
    question: '不知道商品税号，该怎么用品名查？'
  };

  const direction = {
    title: '查询方向',
    tip: '看你现在要查的是哪一段。货物从境外进中国选“进口”，从中国发往境外选“出口”。',
    example: '从德国买泵送到海南，想查泵入境的要求，可以选“进口”。还没想好要查哪段，就选“全部”。',
    question: '一件货会经过好几个地方，查目录时怎么选进口或出口？'
  };

  const lessonExamples = {
    hs: '拿阀门来说，先看看装箱单写的是整只阀门，还是单独一根阀杆。',
    origin: '一件货从甲国装船，在乙国完成生产。两处地名分别说明什么？',
    valuation: '在发票和费用清单上找同一笔包装费，看看有没有算过两次。',
    duty: '先遮住百分数，只看每一栏的名称。你还需要知道哪些条件才能选一栏？',
    declaration: '如果发票按“台”写，装箱单按“箱”写，先看看一箱装几台。',
    remedies: '打开一份公告，分别找商品范围、生产商和开始实施的日期。',
    'hainan-value': '先写下料件花了多少，再写卖成品能收多少。算比例时，想想用哪一个作比较。',
    'hainan-conditions': '把“做了什么加工”和“卖了多少钱”分两行写，看看各自能说明什么。',
    eu: '给某个欧盟国家的客户报价时，先列出想查的是关税还是当地销售环节的税。',
    us: '先圈出这次的进口国，再看手上的税率表是哪个国家发布的。',
    comparison: '在纸上分两列，一列记少付的钱，一列记多付的钱，看看两列能否相抵。',
    capstone: '在报价单旁边写两个小标题：“已经核实”和“还要补证”。每条依据放在哪边？'
  };
  const variantExamples = {
    'capstone-export': '把发货地和收货地画出来，看看货物经过哪些地方。',
    'capstone-cost': '给变动的每一项费用画个向上或向下的箭头，再比较总额。'
  };

  function classroom(anchor, lessonId, exercise, published) {
    const example = published
      ? '从题干里挑一句影响你选择的话，再找一项能核实它的材料。'
      : variantExamples[exercise.id] || lessonExamples[lessonId];
    window.HainanQuestionHelp?.attach(anchor, {
      title: '这道题可以从哪里想？',
      tip: exercise.hint,
      example,
      question: '我想自己判断这道题，先看哪个条件？给我一点思路。'
    });
    const slider = anchor.closest('.course-script')?.querySelector('#course-sale');
    if (slider) window.HainanQuestionHelp?.field(slider, {
      title: '整批内销价',
      tip: '这是练习里整批成品的卖价。拖动滑块可以改售价，题里的料件成本保持原值。',
      example: '先把卖价往右调一点，看看增值率往哪边走，再把卖价调回去。',
      question: '拖动练习里的卖价，我该观察哪一个数？'
    });
  }

  function trade(input, select) {
    window.HainanQuestionHelp?.field(input, product);
    window.HainanQuestionHelp?.field(select, direction);
  }

  window.HainanBranchQuestionHelp = { classroom, trade };
  // A direct link can open the catalogue before these deferred scripts finish loading.
  const catalogue = document.querySelector('#tariff-lookup form');
  if (catalogue) trade(catalogue.querySelector('input'), catalogue.querySelector('select'));
  window.dispatchEvent(new Event('hainan-branch-question-help-ready'));
})();
