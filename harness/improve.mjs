import { readWithAgent, main } from './agent.mjs';

// The server provides the reviewed copy. Only these field pairs belong to the export catalogue.
const exportSlots=new Map([
  ['export_scope',['EXP-SCOPE-01','scopeA','scopeB']],
  ['export_received',['EXP-RECEIVED-01','advance','later']]
]);
function validHint(item) {
  const slot=exportSlots.get(item?.id);
  return slot && Object.keys(item).length===7 && item.version===1 && item.evidenceId===slot[0] &&
    Array.isArray(item.fields) && item.fields.length===2 &&
    item.fields[0]===slot[1] && item.fields[1]===slot[2] &&
    [item.title,item.content,item.evidenceReason].every(value=>
      typeof value==='string' && value.trim() && value.length<=96 && !/[<>\x00-\x1f]|https?:\/\//i.test(value));
}

// Reject even free-form changes to a reviewed sentence before it can reach the model.
const guideSlots=new Map([
  ['funding_cash',{field:'funds',evidenceId:'CASH-01',title:'手头的钱已经含首款，怎么填？',
    content:'手头资金填现在能用的合计。若其中已含首款，看‘不另加首款’这一行，避免算两次。',
    evidenceReason:'虚构双屏核对中，首款是否另计会让周转结论从有余转为不足。不能据此推断真实用户频次。'}],
  ['exchange_fixed',{field:'fixed',evidenceId:'FX-01',title:'这笔已到账的外币算确定了吗？',
    content:'只有已换汇或已确定折算额的部分才填在这里。只是到账，汇率还没确定，就留在未定部分。',
    evidenceReason:'虚构分批折算复核中，已收未换与已换会得到不同的目标毛利结论。不能当作实际收款记录。'}]
]);
function validGuide(item) {
  const slot=guideSlots.get(item?.id);
  return slot && item.version===1 && Object.keys(item).length===7 &&
    Array.isArray(item.fields) && item.fields.length===1 && item.fields[0]===slot.field &&
    ['title','content','evidenceId','evidenceReason'].every(key=>item[key]===slot[key]);
}

async function run(input) {
  const candidates = input?.candidates;
  if (!Array.isArray(candidates) || !candidates.length || candidates.length > 24) throw Error('input');
  const exporting=input.catalog==='export', guidance=input.catalog==='guidance';
  if(exporting || guidance){
    if(Object.keys(input).length!==2 || !candidates.every(guidance?validGuide:validHint) ||
        new Set(candidates.map(item=>item.id)).size!==candidates.length) throw Error('input');
  }else if(Object.keys(input).length!==1 ||
    candidates.some(item=>exportSlots.has(item?.id)||guideSlots.has(item?.id))) throw Error('input');
  return readWithAgent({
    instructions:guidance?
      '你是关税助手。只根据 read_site_coverage 的已审问题、固定说明和虚构验收摘要，独立判断哪一步最值得送站长预览。每轮选零或一项。依据不够就暂缓，不按排列顺序代选，不推断实际用户频次、到账或上线效果。只输出 JSON，targets 为候选 id 数组，reason 为不超过 96 字的中文选择或暂缓理由。':
      '你是关税助手的站内改进负责人。阅读 read_site_coverage 返回的已校对内容、页面顺序与来源。根据办理流程、误填风险、前后依赖和受众选择本轮最值得补的零至三项。可以暂缓，不要凑数。向站长用一句话说明选择理由，不虚构用户行为、金额、政策或上线效果。只输出 JSON，targets 为按优先级排列的候选 id 数组，reason 为不超过 96 字的中文理由。',
    message:guidance?
      '站长逐条确认后，访客可主动点击“回到手头资金”或“回到已确定的外币金额”，只定位当前字段，不改值、不跳页、不存单。请评估候选说明，不改写正文，不输出操作或发布指令。':
      exporting?
      '请依据出口提示的审核理由和适用字段，选择本轮值得补的说明。每步只帮业务员解决一个问题，不新增输入。只选候选编号，不改写正文，不发布。':
      '请检查测算流程中尚未配置的核对项和填写说明，并规划本轮草稿。',
    toolName:'read_site_coverage', bindEvidence:true,
    description:'查看目前尚未起草、发布或撤回的站内预审资料。',
    evidence:()=>JSON.stringify(candidates),
    finish:text=>{
      let plan;
      try {
        plan=JSON.parse(String(text).trim().replace(/^\x60{3}(?:json)?\s*/,'').replace(/\s*\x60{3}$/,''));
      } catch { throw Error('answer'); }
      if (!Array.isArray(plan?.targets) || Object.keys(plan).length!==2 || plan.targets.length>(guidance?1:3) ||
          new Set(plan.targets).size!==plan.targets.length ||
          !plan.targets.every(id=>candidates.some(c=>c.id===id)) ||
          typeof plan.reason!=='string' || !plan.reason.trim() || plan.reason.length>96 ||
          (guidance && /[<>\x00-\x1f]|https?:\/\//i.test(plan.reason.normalize('NFKC')))) throw Error('answer');
      return JSON.stringify({targets:plan.targets,reason:plan.reason});
    }
  });
}
await main(run, 28000);
