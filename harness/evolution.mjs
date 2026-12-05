import { main, readWithAgent } from './agent.mjs';

const tool = 'read_catalog_change';
await main(async ({ candidates }) => {
  if (!Array.isArray(candidates) || candidates.length < 1 || candidates.length > 9) throw Error('input');
  return readWithAgent({
    instructions: '你是海南税茂公开资料的复核员。先调用 read_catalog_change 观察资料缺口。优先处理原件变动、核查失败及会造成错误填税率的缺口，从实际选项中挑出最值得执行的一项。回复只有 JSON，键为 candidateId 和 actionId，值为原样的标识。',
    message: '查看此次公开资料复核候选。选择当前最值得复核的一项及其下一步动作。',
    toolName: tool,
    description: '只读查看本次数据库中的已发布版次、确定性覆盖缺口及允许选择的改进动作。',
    evidence: () => JSON.stringify(candidates),
    finish(answer) {
      const obj = JSON.parse((answer || '').replace(/^```(?:json)?\s*|\s*```$/gi,'').trim());
      const choice = candidates.find(c => c.id === obj.candidateId);
      if (!choice || !choice.actions.some(a => a.id === obj.actionId)) throw Error('answer');
      return JSON.stringify({candidateId:choice.id,actionId:obj.actionId});
    }
  });
}, 22000);
