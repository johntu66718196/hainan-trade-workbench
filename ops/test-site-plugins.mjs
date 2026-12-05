// Exercise actual pinned DSH plugins without a provider call or guest-supplied paths.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mountSiteTools, MCP_SEARCH } from '../harness/site-plugins.mjs';
const require = createRequire(join(process.env.HAINAN_HARNESS_HOME, 'package.json'));
const load = name=>import(pathToFileURL(require.resolve('@deepseek-ai/'+name)).href);
const {Context} = await load('cordis');
for (const scenario of ['resolve_tariff_subject','read_consult_evidence','missing_transport']) {
  const operation = scenario === 'missing_transport' ? 'read_consult_evidence' : scenario;
  const ctx = new Context();
  const layers = [];
  try {
    for (const name of ['dsh-session','dsh-session-projection','dsh-agent','dsh-llm','dsh-system-prompt','dsh-tools','dsh-tool-executor-native']) {
      const plugin = await load(name);
      layers.push(await ctx.plugin(plugin.default || plugin, {}));
    }
    if (scenario === 'missing_transport') process.env.HAINAN_PLUGIN_PYTHON='unavailable-hainan-python-for-test';
    const suite = await mountSiteTools(ctx, layers, load, {operation,
      sources:[{id:'E1',title:'第七条 货物',detail:'仅适用于本批公开资料'}]});
    async function call(name, args) {
      const run=await ctx.tools.execute({calls:[{type:'tool-call',name,id:'probe-1',arguments:JSON.stringify(args)}], signal:AbortSignal.timeout(7500)});
      assert.equal(run.results[0].callId,'probe-1');
      return run.results[0].result;
    }
    const skill = await call('skill',{name:'check-tariff'});
    assert.ok(!skill.isError,JSON.stringify(skill));
    assert.match(JSON.stringify(skill.value),/EX/);
    if (scenario==='missing_transport') {
      assert.ok(!suite.installed.has(MCP_SEARCH));
    } else if (operation==='resolve_tariff_subject') {
      await call('ask_user_question',{questions:[{id:'dest',question:'货准备卖到哪里？',options:[{label:'内地',description:'卖到内地'},{label:'岛内',description:'在岛内销售'}]}]});
      assert.equal(suite.pending()?.clarification,'货准备卖到哪里？');
      assert.deepEqual(suite.pending().choices,['内地','岛内']);
    } else if (process.env.HAINAN_RAG_PUBLISHED === '1') {
      const evidence=await call(MCP_SEARCH,{query:'海关总署公告2025年第158号第十一条'});
      assert.ok(!evidence.isError, JSON.stringify(evidence));
      const page = suite.publicPassages().find(row=>row.article==='第十一条' && /更换包装/.test(row.detail));
      assert.ok(page && /^[0-9a-f]{64}$/.test(page.digest) && /^P[1-6]$/.test(page.id), JSON.stringify(suite.publicPassages()));
      console.log('Published corpus: '+page.id+' '+page.title+' '+page.article+' / PDF '+page.page);
    } else {
      const evidence=await call(MCP_SEARCH,{query:'第七条'});
      assert.ok(!evidence.isError,JSON.stringify(evidence));
      assert.match(JSON.stringify(evidence.value),/仅适用于本批/);
      const unrelated=await call(MCP_SEARCH,{query:'不相关的水晶元器件'});
      assert.doesNotMatch(JSON.stringify(unrelated.value),/仅适用于本批/);
    }
    console.log(scenario+': '+[...suite.installed].join(', '));
  } finally {for(const layer of layers.reverse()) await layer.dispose();}
}
