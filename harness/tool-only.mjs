// Mount one application-supplied tool on the native executor without a model provider.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';

const runtime = createRequire(join(process.env.HAINAN_HARNESS_HOME, 'package.json'));
const load = name => import(pathToFileURL(runtime.resolve('@deepseek-ai/' + name)).href);
const version = runtime('@deepseek-ai/dsh-tools/package.json').version;
const nativeVersion = runtime('@deepseek-ai/dsh-tool-executor-native/package.json').version;
export async function runNativeTool(toolName, description, execute, timeoutMs) {
  if (nativeVersion !== version) throw Error('runtime');
  const parts = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 32000) throw Error('size');
    parts.push(chunk);
  }
  const packet = JSON.parse(Buffer.concat(parts).toString('utf8'));
  const { Context } = await load('cordis');
  const { defineTool } = await load('dsh-tools');
  const ctx = new Context();
  const layers = [];
  const usedTools = [];
  const runId = randomUUID();
  try {
    for (const name of ['dsh-system-prompt', 'dsh-tools', 'dsh-tool-executor-native']) {
      const plugin = await load(name);
      const config = name === 'dsh-system-prompt' ? { includeHarnessIdentity: false, includeRuntimeContext: false } : {};
      layers.push(await ctx.plugin(plugin.default || plugin, config));
    }
    ctx.tools.register(defineTool({
      name: toolName, description, parameters: {},
      output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text }] },
      execute: async () => {
        const result = await execute(packet);
        usedTools.push(toolName);
        return JSON.stringify(result);
      },
    }));
    const execution = await ctx.tools.execute({
      calls: [{ type: 'tool-call', id: runId, name: toolName, arguments: '{}' }],
      signal: AbortSignal.timeout(timeoutMs),
    });
    const [entry] = execution.results;
    if (usedTools.length !== 1 || execution.results.length !== 1 || entry?.callId !== runId ||
        entry?.result?.isError !== false || typeof entry.result.value !== 'string') throw Error('dispatch');
    return { ...JSON.parse(entry.result.value), engine: 'deepseek-harness', runtimeVersion: version,
      ok: true, mode: 'tool-only', modelCalls: 0, runId, callId: entry.callId, usedTools };
  } finally {
    for (const layer of layers.reverse()) await layer.dispose();
  }
}


export function runToolOnly(toolName, description, verifyRecord) {
  return runNativeTool(toolName, description, packet => ({
    edition: packet.edition, status: packet.status, scope: packet.scope,
    records: packet.records.map(verifyRecord),
  }), 2500);
}
