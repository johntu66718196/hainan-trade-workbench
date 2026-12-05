import { fileURLToPath } from 'node:url';

const guides = [
  ['check-tariff', '查税率、商品范围和例外', '按交易日期、流向、商品编码、材质和用途核对。EX 行要逐项对照限定语。税率不能从相似品名推断。只追问会改变结论的缺项。'],
  ['check-policy', '看政策资格、许可证和有效期', '先区分一线进口、岛内流通、加工后二线内销。找到主管机关、适用日期、对象、条件和例外。查到参考解读时回到正式原件。'],
  ['compare-delivery', '比较订单交付方案', '从同一采购规格、数量、交付地和交期出发，分开比较采购、运保、中转、税和加工成本。金额标明币种，区分报价和假设。'],
];
const publicText = (value, length) => typeof value === 'string' && value.length <= length && !/[<>\x00-\x1f]/u.test(value) ? value.trim() : '';
export const MCP_SEARCH = 'mcp__hainan__search';
export const TOOL_HINT = '\n可按实际需要用 skill 加载对应业务指南。需要追问时先区分能直接回答的部分。若有 mcp__hainan__search，可用文号、商品或不同问法检索法规；采用工具实际返回的原文时，把对应的 E 或 P 编号列入 cites。依据足够时直接答。';

/** All services are created afresh for each HTTP request. No disk paths are supplied by visitors. */
export async function mountSiteTools(ctx, layers, load, {operation, sources = []}) {
  const installed = new Set();
  let pending = null;
  const publicPassages = new Map();
  const published = process.env.HAINAN_RAG_PUBLISHED === '1' && !!process.env.HAINAN_POLICY_RAG_INDEX;
  async function use(name, options = {}) {
    const plugin = await load(name);
    layers.push(await ctx.plugin(plugin.default || plugin, options));
  }
  ctx.provide('workingDirectory', {ensure: async () => undefined});
  await use('dsh-skill');
  for (const [name, description, content] of guides) {
    ctx.skills.register({name, description, content, source:'runtime'});
  }
  await use('dsh-tool-skill');
  installed.add('skill');

  if (operation === 'resolve_tariff_subject') {
    ctx.provide('userQuestions', {async ask({questions, agent}) {
      const first = questions[0];
      const question = publicText(first?.question, 110);
      if (!question || /https?:|www\./i.test(question)) throw Error('invalid question');
      const choices = (first.options || []).map(item => publicText(item.label, 80)).filter(Boolean).slice(0, 3);
      if (!pending) pending = {action:'clarify',subjects:[],queries:[],topics:[],direction:'',topic:'',
                              clarification:question,choices,continuation:true};
      // A web turn ends here. The visitor's real answer arrives as the next chat turn.
      agent?.cancel({kind:'hook', reason:'Waiting for the visitor’s answer'});
      throw Error('Question queued for the visitor. Finish this turn.');
    }});
    await use('dsh-tool-ask-user');
    installed.add('ask_user_question');
  } else if (operation === 'read_consult_evidence' && (published || sources.length > 0)) {
    const rows = sources.slice(0, 8).map(row => ({
      id: String(row.id).slice(0, 14), title:String(row.title || '').slice(0, 130), detail:String(row.detail || '').slice(0, 620)
    }));
    await use('dsh-mcp-client', {serverName:'hainan', transport:'stdio',
      command:process.env.HAINAN_PLUGIN_PYTHON, args:['-B','-X','utf8', fileURLToPath(new URL('../ops/policy-mcp.py', import.meta.url))],
      env:published ? {HAINAN_MCP_SCOPE:'published', HAINAN_RAG_PUBLISHED:'1', HAINAN_POLICY_RAG_INDEX:process.env.HAINAN_POLICY_RAG_INDEX}
                    : {HAINAN_MCP_SCOPE:'turn', HAINAN_MCP_SOURCES:JSON.stringify(rows)},
      startupTimeoutMs:3000, toolCallTimeoutMs:3500, closeTimeoutMs:800,
      reconnect:{enabled:false}, failOnStartupError:false,
    });
    // An unavailable MCP transport leaves the original evidence and official web tools usable.
    if (ctx.tools.schemas().some(tool => tool.name === MCP_SEARCH)) installed.add(MCP_SEARCH);
    if (published && installed.has(MCP_SEARCH)) ctx.on('tools/result',(exec,result)=>{
      if (exec.name !== MCP_SEARCH || result.isError) return;
      const body = result.value?.content?.find(item=>item.type==='text');
      if (!body) return;
      const passages = JSON.parse(body.text);
      for (const row of passages) if (/^P[1-6]$/.test(row.id)) publicPassages.set(row.id, row);
    });
  }
  const available = new Set(ctx.tools.schemas().map(tool => tool.name));
  for (const tool of installed) if (!available.has(tool)) throw Error('plugin activation failed');
  return {installed, pending:()=>pending, publicPassages:()=>[...publicPassages.values()]};
}
