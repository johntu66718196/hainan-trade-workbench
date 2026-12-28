/* 仅记录有出处的历史区段。来源日期和运输事件分开，不能据此判断当前可订。 */
(() => {
  'use strict';
  const thailand = [
    ['南方+（日期据网址）', '2026-11-05', '洋浦港“洋浦—林查班”新航线顺利首航', 'https://static.nfnews.com/content/202611/05/c12968095.html'],
    ['东方海外', '2026-09-11', '东方海外宣布推出全新华南－林查班航线（CHL7）', 'https://www.oocl.com/schi/aboutoocl/corporatemessages/2026/Pages/11Sep2026.aspx']
  ];
  const chongqing = [
    ['重庆与世界网', '2026-12-17', '重庆洋浦双向班列联动发运 陆海新通道与海南自贸港协同发展', 'https://www.cqworld.cn/news_show.aspx?id=25145'],
    ['中国水运报', '2026-12-20', '“重庆—洋浦”铁海联运班列实现双向发运', 'https://weibo.com/2/detail/5378318804455018']
  ];
  window.HainanFreightFacts = {
    india: {
      origin: '海南洋浦港', destination: '印度蒙德拉港',
      departure: '2026-06-09 驶离洋浦', arrival: '计划停靠蒙德拉，实际到达未核实',
      containerScope:'已从洋浦离港，计划停靠蒙德拉，实际到达未核实',
      vesselType: '新太仓轮 · 集装箱船',
      capacity: '4,250 标箱级，具体箱位数尚未核实',
      loadLabel: '整船例货',
      loaded: '新太仓轮载有菜籽油、聚碳酸酯等，实载量未知。各类货物在哪一港卸下尚未核实，不能确认在蒙德拉卸货。',
      examples: {oil:'船载菜籽油，卸港未核实',industrial:'船载聚碳酸酯，卸港未核实'},
      indirect: true,
      sourceUses: ['离港与计划港序','运力等级与往返周期','整船例货，未列各货卸港','另一服务的公告港序'],
      next: '向中远海运核对本班船名航次、蒙德拉到港、截港和换船安排。',
      details: [
        {place:'钦州', text:'中远海运 SEI2 从钦州起航，本段从洋浦算起。35 天是往返钦州一整圈的时间。'},
        {place:'计划港序', text:'新华社 6 月 10 日报道离港及后续港序，未核实逐港实到。航运界 6 月 12 日报道船载货物，未列逐货卸港。东方海外 SIS2 的公告不能证明 SEI2 实际到港。'}
      ],
      sources: [
        ['新华社', '2026-06-10', '海南洋浦港开通第二条南亚航线', 'https://www.news.cn/20260610/4f2ce6c8e9af4596bf8f988a8dbec774/c.html'],
        ['南海网', '2026-09-17', '唐文鑫：从洋浦到印度，我的航线“上新”了', 'https://m.hinews.cn/page?m=1&n=2842659&s=1044'],
        ['航运界', '2026-06-12', '中远海运集运SEI2首航洋浦 构建通联南亚物流新格局', 'https://www.ship.sh/articles/zyhyjysei2'],
        ['东方海外', '2026-06-04', '东方海外宣布推出全新东南亚－南亚航线2（SIS2）', 'https://www.oocl.com/schi/aboutoocl/corporatemessages/2026/Pages/04Jun2026.aspx']
      ]
    },
    gulf: {
      origin: '海南洋浦港', destination: '阿联酋阿布扎比哈里发港',
      departure: '2024-04-17 上午离港，具体时刻未知', arrival: '2024-04-28 19:00 抵港（阿布扎比当地时间）',
      containerScope:'2024 年首航已有离港和抵港记录',
      vesselType: '新海口轮 · 集装箱船',
      capacity: '初期配船 1 艘，4,250 标箱',
      loadLabel: '洋浦装货',
      loaded: '在洋浦装了 120 多个集装箱，全船实载未知。聚酯瓶片、铜版纸等分别在哪个港口卸货，尚未核实。',
      examples: {industrial:'洋浦装聚酯瓶片、铜版纸等，卸港未核实'},
      indirect: true,
      sourceUses: ['首航离港','实际抵港','洋浦装货举例','历史班期'],
      next: '向承运人核对当前挂港、转船和到港安排，向货代索取装箱清单。',
      details: [
        {place:'洋浦', text:'首航装有聚酯瓶片、铜版纸和生活用纸等。缺少箱型和重量，不能换算标箱、吨数或装载率。'},
        {place:'哈里发港', text:'同一艘船完成首航。4 月 29 日举行庆祝仪式，实际抵达在前一晚。'}
      ],
      sources: [
        ['南海网 · 云南网转载', '2024-04-17', '洋浦至阿布扎比外贸集装箱航线开通', 'https://m.yunnan.cn/system/2024/04/17/033016340.shtml'],
        ['海南日报', '2024-05-03', '海南直达中东集装箱航线完成首航', 'https://news.hndaily.cn/html/2024-05/03/content_58464_17375500.htm'],
        ['每日经济转载', '2024-04-25', '洋浦：条条航线“织”密贸易网络', 'https://cn.dailyeconomic.com/hi/2024/04/25/1557.html'],
        ['海南日报 · 上海航运交易所转载','2025-06-26','洋浦至阿布扎比直航航线实现常态化双周班往来','https://www.sse.net.cn/cninfo/HotInfo/202506/t20250626_1405734.jsp']
      ]
    },
    africa: {
      origin: '海南洋浦港', destination: '加纳特马港（覆盖港）',
      departure: '2022-09-23 上午开通航线，实际离港时间未知', arrival: '首航是否抵达特马及日期未知',
      vesselType: '高丽黑海轮 · 首航集装箱船',
      capacity: '当时配船 2 艘，每艘 3,500 箱位',
      loadLabel: '首航货量', containerScope:'服务覆盖港，首航实到未核实',
      loaded: '首航实载量未知',
      next: '向中远海运确认是否仍接特马货物，再查逐港顺序、中转、船名和余舱。',
      details: [
        {place:'特马', text:'报道列出西非服务港，未列逐港顺序。首航船英文名为 EXPRESS BLACK SEA。'}
      ],
      sources: [
        ['海南日报客户端', '2022-09-23', '海南自贸港又一条洲际集装箱航线开通 洋浦港内外贸航线达40条', 'https://res.hndaily.cn/file/news/20220923/cid_127_332078.html']
      ]
    },
    'thai-out': {
      origin: '海南洋浦港', destination: '泰国林查班港',
      departure: '2026-11-01 20:00 驶离洋浦', arrival: '计划停靠林查班，实际到达未核实',
      containerScope:'已离洋浦，未核实林查班实到',
      vesselType: '舟润浙江轮 · 集装箱航线，具体船型未知',
      capacity: '额定箱位未知',
      loadLabel: '港口作业',
      loaded: '洋浦装卸合计 2,436 标箱，去程实载未知',
      next: '向承运人核对南沙有无换船、林查班到港日期和本班可订箱型。',
      details: [
        {place:'南沙', text:'Xpress 首航计划从洋浦经南沙去林查班。东方海外 CHL7 公告港序相同，不能据此认定逐港实到或固定配船。'}
      ],
      sources: thailand
    },
    pacific: {
      origin: '海南洋浦港', destination: '美国长滩港',
      departure: 'PCC1 公告列出停靠顺序，实际离港时间未知', arrival: '公告列明停靠长滩，实际到达未核实',
      loadLabel: '实载情况', containerScope:'公告港序，未核实实航',
      vesselType: '集装箱航线，船名和船型未知',
      capacity: '额定箱位未知',
      loaded: '未指定航次，实载量未知',
      next: '向东方海外核对本班是否挂靠洋浦、各段船名航次和长滩预计到港时间。',
      details: [
        {place:'长滩', text:'公布的去程从洋浦经海防、宁波、上海、釜山至长滩。沿途是否换船需按订舱确认核实。'}
      ],
      sources: [
        ['东方海外（日期据网址）', '2026-01-20', '东方海外呈献2026年最新产品系列', 'https://www.oocl.com/schi/aboutoocl/corporatemessages/2026/Pages/20Jan2026.aspx']
      ]
    },
    vietnam: {
      origin: '越南盖梅港', destination: '海南洋浦港 5 号泊位',
      departure: '上一站是盖梅，实际离港日期未知', arrival: '2026-10-22 靠泊洋浦',
      vesselType: '中海大西洋轮 · 超大型集装箱船',
      capacity: '约 19,000 标箱级',
      loadLabel: '双向装卸',
      loaded: '洋浦双向装卸约 5,000 标箱，全船实载未知。轮胎等未单列来源地，不能确认从盖梅运来。',
      examples: {industrial:'洋浦装卸轮胎等，来源地未分列'}, indirect:true,
      next: '向船公司查该航次卸箱清单，再向洋浦码头核实可提箱时间和转运安排。',
      details: [
        {place:'洋浦', text:'作业涉及轮胎、光伏组件和家具等，下一港为香港。越南来货、海南进口和中转数量均未单列。'}
      ],
      sources: [
        ['海南日报客户端 · 中新网海南转载', '2026-12-15', '洋浦港年吞吐能力将跃至500万标箱', 'https://www.hi.chinanews.com.cn/hnnew/2026-12-15/750501.html']
      ]
    },
    'thai-in': {
      origin: '泰国林查班港', destination: '海南洋浦港',
      departure: '返程停靠顺序已公布。但具体是哪一班船、是否已从林查班离港、何时离港，都未核实', arrival: '报道提到货物已运抵洋浦，但未核实具体的返程班次和到港日期',
      containerScope:'返向港序已公布，具体船次实离与实到均未核实',
      vesselType: '集装箱航线，返向船名和船型未知',
      capacity: '返向额定箱位未知',
      loadLabel: '航线例货',
      loaded: '报道提及从林查班运到洋浦的鲜椰子、橡胶等，返向实载量未知。未核实首个返航批次，当前接货待确认。',
      examples: {fruit:'航线例货鲜椰子，具体返航批次未核实',industrial:'航线例货橡胶，具体返航批次未核实'},
      sourceUses: ['航线货物举例，未列返航批次','循环港序公告'],
      next: '向承运人查返向船名航次、冷藏箱和到港计划，向代理核提箱安排。',
      details: [
        {place:'林查班', text:'公布的循环港序中，林查班下一港为洋浦。南沙在洋浦往泰国的去程。'},
        {place:'洋浦', text:'首航报道中的离港时间和装卸合计无法证明返向航次的到港时间或卸货量。'}
      ],
      sources: thailand
    },
    indonesia: {
      origin: '印尼雅加达港', destination: '海南洋浦港小铲滩码头',
      departure: '公布的停靠顺序从雅加达开始。该船是否从雅加达离港、是否沿途逐港停靠，均未核实',
      arrival: '2023-04-23 首次挂靠洋浦，SPECTRUM N 轮靠泊小铲滩',
      containerScope:'公布港序，雅加达实离和沿途实到未核实，仅核到洋浦靠泊',
      sourceUses: ['航线港序与洋浦靠泊'],
      vesselType: 'SPECTRUM N 轮 · 具体船型未知',
      capacity: '额定箱位未知',
      loadLabel: '实载情况',
      loaded: '实载量和洋浦卸货量未知',
      next: '向中远海运核对现行挂港、巴生西是否换船，以及洋浦卸货或转运条件。',
      details: [
        {place:'公布港序', text:'雅加达、泗水、马来西亚巴生西、洋浦。报道所称 7 天是当时的服务时效，不能反推离港日期或认定本船逐港实到。'}
      ],
      sources: [
        ['中国水运网 · 中华航运网转载', '2023-04-25', '陆海新通道再添海上新纽带 印尼航线首次挂靠海南洋浦国际集装箱码头', 'https://info.chineseshipping.com.cn/cninfo/News/202304/t20230425_1376370.shtml']
      ]
    },
    north: {
      origin: '海南洋浦港', destination: '重庆（到站未知）',
      departure: '2026-12-13 货船驶离洋浦', arrival: '在重庆哪个站下货、实际几点到站，都未核实',
      vesselType: '洋浦至钦州为货船，船名和具体船型未知',
      capacity: '船舶箱位、列车运力未知',
      loaded: '北向本批食用植物油 52 标箱，全船实载未知',
      examples: {oil:'北向发运食用植物油，重庆实到未核实'},
      next: '向联运方索取同批接续凭证，向钦州港查卸船交接，向铁路查车次和重庆到站回执。',
      details: [
        {place:'洋浦', text:'北向从洋浦装船。发运时分、船名航次、这批货的吨数均未知。'},
        {place:'钦州', text:'广西钦州由海运转铁路。到港、卸箱、交铁路和列车发出时间均待核。'},
        {place:'重庆', text:'报道只写运往重庆。南向的始发站不能用来补北向到站，两批发运日期也不能相减计算时效。'}
      ],
      sources: chongqing
    },
    south: {
      origin: '重庆鱼嘴站', destination: '海南洋浦港（国际段另查）',
      departure: '2026-12-16 鱼嘴站发车', arrival: '实际抵达洋浦的时间和海外目的港尚未核实',
      vesselType: '钦州至洋浦用驳船，船名和具体船型未知',
      capacity: '列车运力、驳船箱位未知',
      loaded: '南向本批摩托车零部件、罐头食品共 22 标箱',
      examples: {industrial:'南向发运摩托车零部件',food:'南向发运罐头食品'},
      sourceUses: ['发运与品名','发运数量与方向'],
      next: '向联运方核对同批车次、钦州装驳和洋浦实到，再向船公司查国际航次与目的港。',
      details: [
        {place:'重庆鱼嘴', text:'铁路发往广西钦州港。发车时分和车次未知，22 标箱是这批货的数量。'},
        {place:'钦州', text:'铁路转驳船。抵站、交港、装驳和离港时间均待核，驳船全船实载未知。'},
        {place:'洋浦', text:'报道提到转国际航线去东盟和非洲市场。具体接船、装船时间和境外实到记录待核。'}
      ],
      sources: chongqing
    }
  };
})();
