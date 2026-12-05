import {runNativeTool} from './tool-only.mjs';

function record(row) {
  const label = [row.edition && row.edition + (/^\d{4}$/.test(row.edition) ? '年' : ''), row.code, row.title]
    .filter(Boolean).join(' · ');
  const freshness = row.freshness && /存档|失败|历史|变化|待核|回退/.test(row.freshness) ? '（' + row.freshness + '）' : '';
  return label + freshness + '。' + row.detail;
}

function select(packet, indices, intro, next) {
  // Keep the public label and the actual cited row aligned on every path.
  const rows = indices.map(i => record(packet.records[i]));
  return {answer: [intro, ...rows, next].filter(Boolean).join('\n'), cites: indices};
}

const operations = {
  tariff_rate: {
    name: 'lookup_tariff_rate', description: '读取年度税则和暂定税率同号列官方原件及适用范围。',
    read(p) {
      const exact = p.terms.length === 1 && /^\d{8,10}$/.test(p.terms[0]);
      const annual = p.records.findIndex(r => r.sourceId === 'tariff');
      const provisional = p.records.findIndex(r => r.sourceId === 'provisional');
      const chosen = exact ? [annual, provisional].filter(i => i >= 0) : p.records.slice(0, 2).map((_, i) => i);
      const intro = exact ? '按所给编码查到以下表列资料。' : '这个品名可能对应多个税号，先区分具体货物。';
      return select(p, chosen, intro, '要确定这票实际交多少，请核对货物规格、原产地和申报日期；有协定优惠或加征措施时，还要核对相应原文。');
    },
  },
  provisional_scope: {
    name: 'check_provisional_scope', description: '读取暂定税率表中具体品名、EX 限定、年度和页码。',
    read(p) {
      const chosen = p.records.slice(0, 2).map((_, i) => i);
      const restricted = chosen.some(i => /\bEX\b|仅限|部分商品/i.test(p.records[i].detail));
      return select(p, chosen, restricted ? '这个号列有范围限定。' : '暂定税率表列有以下条目。',
        '你的货与表中哪一项描述一致？请按实际规格核对列名、用途和排除项，再选税率。');
    },
  },
  licence_scope: {
    name: 'check_licence_scope', description: '按进口或出口方向读取商务部许可证目录、货物范围及限制。',
    read(p) {
      const inbound = p.direction === 'import';
      const expected = inbound ? 'licence-import' : 'licence-export';
      if (!['import', 'export'].includes(p.direction) || p.records.some(r => r.sourceId !== expected)) throw Error('direction');
      return select(p, p.records.slice(0, 2).map((_, i) => i), (inbound ? '进口' : '出口') + '许可证目录里有以下候选条目。',
        '请按实际货物名称、用途和目录备注核对是否落入办证范围。');
    },
  },
  industry_screen: {
    name: 'screen_encouraged_industry', description: '比对海南和全国目录中的项目活动与企业提交的生产内容。',
    read(p) {
      const item = p.records.findIndex(r => r.sourceId === 'industry');
      const indices = Array.from(p.records.keys());
      if (item > 0) { indices.splice(item, 1); indices.unshift(item); }
      return select(p, indices.slice(0, 2), '可以先按下面的目录条目核对你的项目。',
        '你在海南具体做哪道生产或服务工序？产品名称相同，也要对上条目要求的活动，企业资格还需另行核实。');
    },
  },
  policy_watch: {
    name: 'read_policy_changes', description: '读取已有巡检时间、待复核的变动及有出处的官方公告。',
    read(p) {
      const checked = p.monitor.lastFinishedAt?.slice(0, 10);
      const date = checked ? '最近一轮巡检结束于 ' + checked + '。' : '当前没有完整的巡检日期。';
      if (p.records.length) {
        return select(p, p.records.slice(0, 2).map((_, i) => i), date + '以下公告或修订线索可供复核。',
          '需用正式生效日期、货物及申报日期核对是否影响你的业务。');
      }
      return {answer: date + (p.monitor.detail || '目前没有可引用的变更原文。'), cites: []};
    },
  },
};

const op = operations[process.argv[2]];
try {
  if (!op) throw Error('operation');
  process.stdout.write(JSON.stringify(await runNativeTool(op.name, op.description, p => {
    if (!Array.isArray(p.records) || p.records.length > 4 || !Array.isArray(p.terms)) throw Error('records');
    return op.read(p);
  }, 3000)));
} catch { process.exitCode = 1; }
