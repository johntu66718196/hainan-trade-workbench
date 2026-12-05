// Request-scoped agent loop with one read-only, in-memory evidence tool.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';

const runtime = createRequire(join(process.env.HAINAN_HARNESS_HOME, 'package.json'));
const load = name => import(pathToFileURL(runtime.resolve('@deepseek-ai/' + name)).href);
const version = runtime('@deepseek-ai/dsh-agent-loop/package.json').version;
const plugins = ['dsh-session','dsh-session-projection','dsh-agent','dsh-llm',
  'dsh-system-prompt','dsh-tools','dsh-tool-executor-native','dsh-agent-loop'];
const providerExit = new Map([[401,41],[402,42],[429,49]]);
if (process.argv[2] === '--health' && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await Promise.all(['cordis',...plugins,'dsh-llm-deepseek'].map(load));
  process.stdout.write(JSON.stringify({version,loaded:true}));
}
export async function readWithAgent({instructions, message, toolName, description, evidence, finish}) {
  if (!process.env.DEEPSEEK_API_KEY) throw Error('credential');
  const { Context } = await load('cordis');
  const extended = ['get_trade_record', 'read_lesson'].includes(toolName);
  const maxTokens = extended ? 1100 : 280;
  const model = process.env.DEEPSEEK_MODEL || 'deepseek-flash';
  const ctx = new Context();
  const mounted = [];
  let handle;
  try {
    for (const name of plugins) {
      const plugin = await load(name);
      const options = name === 'dsh-system-prompt'
        ? { includeHarnessIdentity: false, includeRuntimeContext: false, personaPrefix: instructions } : {};
      mounted.push(await ctx.plugin(plugin.default || plugin, options));
    }
    const { DeepSeekAdapter, resolveAdapterOptions } = await load('dsh-llm-deepseek');
    const connection = resolveAdapterOptions({
      models: [{ id: model }], maxTokens, thinking: 'disabled', streamIdleTimeoutMs: 14000,
    });
    const sessionId = randomUUID();
    const { defineTool } = await load('dsh-tools');
    const usedTools = new Set();
    ctx.tools.register(defineTool({
      name: toolName, description, parameters: {},
      output: {schema: {type:'string'}, render: (_args, value) => [{type:'text', text:value}]},
      execute: async () => {
        const content = evidence();
        if (typeof content !== 'string' || !content.trim()) throw Error('input');
        usedTools.add(toolName);
        return content;
      },
    }), {when: () => usedTools.size === 0});
    const adapter = new DeepSeekAdapter({
      options: () => connection, resolveAuth: async () => ({ headers: { 'x-api-key': process.env.DEEPSEEK_API_KEY } }),
      resolveUserId: () => sessionId, resolveAttachments: () => undefined,
      prepareExtensions: async () => ({ fields: {}, accept: async () => {} }),
    });
    ctx.llm.registerAdapter(['deepseek'], adapter);
    handle = await ctx.agents.create({sessionId, agentOptions: {provider:'deepseek', model, maxTokens}});
    const { createUserMessage } = await load('dsh-llm');
    const agent = handle.agent;
    let upstream;
    ctx.on('agent/error', ({error}) => {
      const status = error?.failure?.status;
      if (providerExit.has(status)) upstream = status;
    });
    agent.send(createUserMessage({source:{kind:'user'}, content:[{type:'text',text:message}]}), 'next-turn', true);
    await agent.whenIdle();
    if (upstream) throw Object.assign(new Error('provider'), {upstream});
    const events = agent.session.snapshotEvents();
    const answer = events.findLast(event => event.type === 'assistant/message');
    let guidance = answer?.data.message.content.filter(block => block.type === 'text').map(block => block.text).join('').trim();
    if (finish) guidance = finish(guidance);
    if (!guidance || guidance.length > (extended ? 720 : 240) || /https?:\/\/|[<>]/i.test(guidance)) throw Error('answer');
    // Count executions in the registered callback, never a tool advertised but not invoked.
    const toolNames = ctx.tools.schemas().map(tool => tool.name);
    if (!usedTools.has(toolName) || toolNames.join(',') !== toolName) throw Error('tools');
    return { guidance, runtimeVersion:version, toolNames, usedTools:[...usedTools], runId:sessionId };
  } finally {
    if (handle) await handle.dispose();
    for (const fiber of mounted.reverse()) await fiber.dispose();
  }
}

export async function main(run, maxBytes) {
  try {
    process.stdin.setEncoding('utf8');
    let input = '';
    for await (const part of process.stdin) {
      input += part;
      if (Buffer.byteLength(input,'utf8') > maxBytes) throw Error('size');
    }
    process.stdout.write(JSON.stringify(await run(JSON.parse(input))));
  } catch (error) {
    const code = ['input','credential','answer','tools','size'].includes(error.message) ? error.message : 'runtime';
    process.stderr.write('HARNESS_' + code);
    process.exitCode = providerExit.get(error.upstream) || 1;
  }
}
