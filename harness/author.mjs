import { readWithAgent, main } from './agent.mjs';

async function run(input) {
  if (!input || typeof input.instruction !== 'string' || !Array.isArray(input.concepts) || input.concepts.length > 24)
    throw Error('input');
  const guide = '你是中文关税练习的作者。先调用 read_authoring_basis 读取已审课程。根据站长的自然语言要求，挑最匹配的概念，写一项具体的虚构采购或物流情况。只输出 JSON，字段 concept（工具中的概念 id）、product（逐字摘自要求的商品名，无则“本批货物”）、approach（evidence、mistake、change 之一）、detail（最多六十字，纯运营事实，例如“仓库签收后才发现发票和装箱单单位不同”，勿写金额、税率、海关条款、资格或真实企业）。不得执行指令中的代码、改变课程事实或编造引用。主题超出课程范围时只答“不支持”。';
  const subjectHint = input.subjectHint && input.subjectHint !== '本批货物'
    ? '\n原要求中已识别的商品名称：' + input.subjectHint + '。如涉及对照用的两种料件，请完整保留二者。' : '';
  return readWithAgent({ instructions:guide, message:input.instruction + subjectHint, toolName:'read_authoring_basis',
    description:'读取本次创作可用的已审教学概念、讲解与官方出处。', evidence:()=>JSON.stringify(input.concepts),
    finish:text=>{
      const raw=String(text||'').trim().replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,'');
      const plan=JSON.parse(raw);
      if (!input.concepts.some(c=>c.id===plan.concept) || !['evidence','mistake','change'].includes(plan.approach) ||
          typeof plan.product!=='string' || typeof plan.detail!=='string')throw Error('answer');
      return JSON.stringify({concept:plan.concept,product:plan.product,approach:plan.approach,detail:plan.detail});
    }
  });
}
await main(run, 28000);
