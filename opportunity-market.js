// Each figure describes its own period and population. Never aggregate as one market.
window.HainanMarket = {
  '08011200': {
    what:'2023 年海南进口毛椰子约 60 万吨。报道介绍了海南加工企业对进口原料的需求。',
    limit:'这是当年毛椰子的行业数据，报道没有细分到这个税号。请另问当前供货价、可用果肉比例和工厂收购量。',
    publisher:'国家林草局网站 · 中国绿色时报', date:'2024-04-29',
    url:'https://www.forestry.gov.cn/c/www/yltl/592548.jhtml'
  },
  '21011100': {
    what:'云南红河州商务局介绍，当地企业把进口咖啡豆加工成浓缩液等产品，供应国内外市场。',
    limit:'可参考上游如何生产浓缩液。报道没有给出海南进口浓缩液的销量，也没有证明加工乳饮品能享惠。',
    publisher:'红河州商务局', date:'2026-09-16',
    url:'https://www.hh.gov.cn/info/195832/1285902.htm'
  },
  coffee: {
    figure:'6.88 万吨', what:'2025 年中国从巴西进口的咖啡生豆约 6.88 万吨。',
    limit:'只统计巴西来货。想做精品豆，先比较不同产地同等级的到厂价。',
    publisher:'福建省政府', date:'2026-09-21',
    url:'https://fj.gov.cn/xwdt/mszx/202609/t20260921_7216169.htm'
  },
  cocoa: {
    figure:'400 余款', what:'加绿巧在海口介绍，公司已研发 400 余款产品。',
    limit:'这是企业的研发品种数，无法看出销量。先拿一款样品问客户愿意订多少。',
    publisher:'海口江东新区 · 海口日报', date:'2026-12-18',
    url:'https://jdxq.haikou.gov.cn/xinwen/2026/show-11671.html'
  },
  pearl: {
    figure:'超 8,000 万元', what:'截至 2026 年 6 月底，三亚海润珍珠、宝集珠宝等企业累计加工增值内销货值超过 8,000 万元。',
    limit:'这是几家企业的货值。单件能赚多少，还要看配对损耗、金托价格和退货率。',
    publisher:'三亚市投资促进局', date:'2026-08-04',
    url:'https://syipb.sanya.gov.cn/tzcjjsite/zdcy/202608/e1c55db9b3344220bbbb46799f33810e.shtml'
  },
  rubber: {
    figure:'649.2 万吨', what:'2025 年全国进口天然橡胶，按干胶折算约 649.2 万吨。',
    limit:'范围包括多种天然橡胶。比较胶乳报价时，先把不同干胶含量换成相同重量。',
    publisher:'农业农村部', date:'2026-03-05',
    url:'https://nkj.moa.gov.cn/dwhz/202603/t20260305_6481986.htm'
  },
  fish: {
    figure:'16.13 万吨', what:'2025 年中国进口三文鱼约 16.13 万吨。',
    limit:'包含多种产品。鲜冷鱼要单独核算冷链和损耗，也可以比较空运。',
    publisher:'鄂州临空经济区 · 长江日报', date:'2026-11-19',
    url:'https://lkjjq.ezhou.gov.cn/lkzx/lkdt/202611/t20261119_795759.shtml'
  },
  valve: {
    figure:'10.09 亿元', what:'2023 年 1 至 5 月，温州永嘉泵阀产业出口额达 10.09 亿元。',
    limit:'含泵类产品，数据较早。选厂前先让买方书面确认能否更换制造地址和认证主体。',
    publisher:'温州市政府部门', date:'2023-07-27',
    url:'https://wzszsh.wenzhou.gov.cn/art/2023/7/27/art_1229457173_26449.html'
  },
  beef: {
    figure:'287 万吨', what:'2024 年全国进口牛肉约 287 万吨。',
    limit:'这组数据早于进口牛肉保障措施。先查原产地和配额，再谈采购价。',
    publisher:'中国贸易救济信息网 · 上观新闻', date:'2025-12-30',
    url:'https://cacs.mofcom.gov.cn/cacscms/article/cgal?articleId=186743&type='
  },
  wine: {
    figure:'增长 18.3%', what:'2026 年 8 月，中国葡萄酒进口量较上年同月增长 18.3%。',
    limit:'只反映一个月，且包括成品酒。原酒加工要另问酒商能接受的起订量和账期。',
    publisher:'北京大兴区临空区管委会', date:'2026-11-05',
    url:'https://chanye.bjdx.gov.cn/chanye/qyfw8/cydt/2422310/index.html'
  }
};
