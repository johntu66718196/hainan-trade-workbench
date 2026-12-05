import { main, readWithAgent } from './agent.mjs';

const instructions = `你是一名中文关务教练。先调用 read_lesson，按本课已核对的官方讲义、适用地区和示例作答。
学员主动提问时先直接答。问“是什么意思”就用身边的物件举例，问“怎么算”就用讲义里的数字算给他看。讲完可以停，不要把答案改写成相同的反问。
hint 给思考线索，让学生自己选择；explain 中如果有 selectedFeedback，针对这个选择解释。若问题的法域、税率、日期或裁定超出讲义，指出需要查哪一方的哪类官方资料。只介绍教学情境，不能确认真实订单享惠、编造税率、法规或来源。
优先解释当前 animation 的选项、金额和产生结果的原因。练习时结合学生所选的答案。主动请求提示才给线索；学生明确问答案或算式时直接解释。需要时分两三段给出推导和下一步，简单问题直接答，不贴网址。不要把选择题的干扰项当作事实。各国申报码长度和具体税率必须有该国、日期和方向相符的依据。讲义里的演算税率只属于题设。`;

async function run(context) {
  if (!context?.material?.title || !['hint', 'explain'].includes(context.action)) throw Error('input');
  const scope = context.boundary;
  const worked = context.worked;
  if (scope && (!scope.statement || !Object.keys(scope.followups || {}).length)) throw Error('input');
  return readWithAgent({
    instructions: scope ? '先调用 read_lesson。根据学员问题与工具读到的已核依据，选择最有助于继续教学的一项追问。只输出该追问在 followups 中的英文键名，不回答法律细节。' : worked ? '阅读 read_lesson 返回的本题核准金额、算式、选项和临界价。选择先讲材料算式（formula），还是先讲临界价和差额（threshold）。只返回 formula 或 threshold。' : instructions,
    bindEvidence: Boolean(worked),
    toolName: 'read_lesson',
    description: '读取服务端选定的官方课程内容、法域、课堂情境与所选答案的讲解。',
    message: JSON.stringify({mode: context.action, studentQuestion: context.studentQuestion ||
      (context.action === 'hint' ? '我怎么想这道题？请给提示。' : '请帮我理解本题。')}),
    evidence: () => JSON.stringify(scope ? {references:context.material.references, ...scope} : worked ? {selectedAnswer:context.material.selectedAnswer, worked, references:context.material.references} : context.material),
    finish: answer => {
      const text = (answer || '').trim();
      if (worked) return text.replace(/^["'`]|["'`]$/g,'') === 'threshold' ? 'threshold' : 'formula';
      if (scope) {
        const key = text.replace(/^["'`]|["'`]$/g,'');
        if (!Object.hasOwn(scope.followups, key)) throw Error('answer');
        return key;
      }
      if (!/[\u3400-\u9fff]/u.test(text)) throw Error('answer');
      return text;
    },
  });
}

await main(run, 24000);
