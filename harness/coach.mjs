import { readWithAgent, main } from './agent.mjs';
const limits = {
  topic: ['cost', 'process', 'ingredient'], mode: ['branch', 'teach'], event: ['open', 'change', 'answer'],
  choice: ['none', 'cost', 'eligibility', 'both', 'use_case', 'recheck'],
  outcome: ['saving', 'loss', 'even', 'unknown', 'blocked', 'unconfirmed', 'discarded', 'retained'], basis: ['example', 'order'],
};

const evidenceByTopic = {
  cost: '同一批货、同样的客户售价，工序和材料也相同。改变的是把成品送到这个客户的运费。能否免关税的判断照旧；运费贵出来的钱会吃掉省下的关税。比较的是原做法和海南做法，不是让人挑货运公司。',
  process: '海关总署公告2025年第158号第十一条第二项将仅更换包装、粘贴标签等微小加工排除。另有制造加工尚需核实真实工序、其他条件。这里比较资格；仅凭工序描述不能确定实际金额。',
  ingredient: '珠宝玉石教学假设：两个不同的生产批次。本批首饰的进口主石、境内采购金托和本批实际耗用的境内采购配石按第四条计价。若配石整盒属于另一批首饰，不重复归给本批；若整盒镶入本批则按题设计入。让学员用领料单、材料清单和采购凭证核对。这是料件归属练习，不能据此判定整单免税。',
};

// Give a concrete clue while the learner is choosing; the page already asks the question.
const openingHints = {
  cost: '换报价后，用海南现在一共多花的钱和能省的关税比较。新差额替代旧差额，两笔差额不要加在一起。',
  process: '账面增值率一样，实际工序也要单独看。给出一个从车间工序单区分加工和换包装的小窍门。',
  ingredient: '看仓库领料单上的生产工单号，就能知道是哪批首饰领走了配石。',
};

const instructions = `你是海南工贸网站的关税教练。网站根据本票事实计算结果，用户已经看到了页面上的金额或规则结论。
先调用一次无参数的 get_case_evidence 读取本页业务依据，然后用一到两句纯中文给出下一步建议及原因，最多九十字。不要写代码、内部枚举词、标题、链接、数字、金额或税率；不要宣告实际获准免税。
cost是只改海南新增费用；saving/loss/even为整批净省、净增支或持平。process是工序；blocked指仅换包装，unconfirmed指另有制造。ingredient是料件归属；在教学样本中，discarded表示配石由另一批首饰领用，retained表示镶在本批首饰上。实际测算order只有抽象的试算选择，不能猜测具体产品、配料或处理工序。unknown表示条件尚未选定。
你在陪一位厂主看订单，像同事面对面解释。页面上已经有题目。即使学员还没选，也只补一句具体提示，不要反问或再出题。学员答完，说清哪个业务事实影响了结果。不要说“重新审视口径”“直接改变哪一项”。choice cost是仅成本、eligibility是资格、both是两者，use_case是可直接沿用旧案，recheck是重核工艺和口径。example仅为模拟案例，order指这批货的实际测算。
不要把案例推测写成核定结果。不要复述系统枚举，也不向用户转述“题内假设、本票净增支、计价口径”。费用题中免税条件固定，不能让学员重新判断资格或推荐货代。题目已给足信息时，直接讲这笔钱为什么省下或多花。只根据工具返回的适用条件判断。`;

async function run(state) {
  for (const [name, allowed] of Object.entries(limits)) {
    if (!allowed.includes(state[name])) throw Error('input');
  }
  if (Object.keys(state).length !== Object.keys(limits).length) throw Error('input');
  if (!process.env.DEEPSEEK_API_KEY) throw Error('credential');
  const quizOpen = state.mode === 'teach' && state.event !== 'answer';
  const orderIngredient=state.topic==='ingredient'&&state.basis==='order';
  const hint=orderIngredient?'看领料单上的生产工单号，确认是谁领走了这项材料。':openingHints[state.topic];
  const evidence=orderIngredient?'这是根据客户已填资料做的情景试算。仅知用户正在比较料件是否计入。请核对真实耗用、计价凭据和个案依据，不能从这一信号推断货物品种或实际获准情况。':evidenceByTopic[state.topic];
  let material = quizOpen ? evidence+' 本页提示：'+hint : evidence;
  if (state.topic==='cost' && state.event==='answer') {
    const outcome = {loss:'海南运费等开支贵出来的钱，比能省的关税还多，所以这一批在海南做反而更贵。',saving:'省下的关税够付海南多出的费用，还有剩余。',even:'省下的关税刚好够付海南多出的费用，所以两地算下来一样贵。'}[state.outcome];
    material += (state.choice==='cost'?' 学员选对了：':' 学员选错了，直接纠正：')+'这道题只改运费，影响的是这批货最终要花多少钱。工厂做的货和工序都没变。'+(outcome||'');
  }
  return readWithAgent({instructions, message:JSON.stringify(state), toolName:'get_case_evidence',
    description:'读取本票当前问题对应的业务假设、政策条款或已核实公开案例。',
    evidence: () => material,
    finish: guidance => {
      if (typeof guidance !== 'string' || guidance.trim().length < 6 || /[？?]/.test(guidance)) throw Error('answer');
      return guidance.trim();
    },
  });
}
await main(run, 512);
