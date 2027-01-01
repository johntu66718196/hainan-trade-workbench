# 当前交接

## 2027-01-01 · V1.18.49 选港、测距与进口询价

保留 PR #13 与 codefarmerman 的 07a181e。港口卡、图例和助手分开说明历史报道和里程估算。按国家辨认奥克兰，同名询价和模糊搜索要点选。箱数无效或换港立即撤下旧询价。更改运河选项后，30 对港口可同步显示绕行示意、距离和天数。虚构价不能写入测算。本次运行 `node ops/import-freight-rates.cjs --empty`，未附货代报价。

本机 `node test-shipping-globe-links.cjs` 12 项通过，运价 17 项、港口 13 项通过。Chrome 1440 和 390 模拟触屏同题对照 110 项通过，旧提交 36 项未通过。鹿特丹到洋浦经苏伊士约 9,640 海里，绕好望角约 12,990 海里。另用默认图形设置重放运河场景，桌面截图核对了绕行走向。静态测试未发询价，未测真机或真实承运服务。

本地回归覆盖后端、助手、Node 套件、资料索引和 Pages 构建。版本检查用 `python -B ops/check-release.py --version 1.18.49 --frozen`。GitHub 源码标签与官网部署分开，未确认公开展示和业务条件前不据此上线。

## 2026-12-31 · 地图点选港口查航线（待评审，未发布）

在 PR #13 的货运页改版之上开发。点击地图上的港口，与它有航线的港口标绿并连线，点击绿色港口或连线查看航线。点击空白处、“复位”或按 Esc 取消。“按港口查航线”按钮提供同样内容的列表，供键盘和读屏使用。

航线对照表 shipping-globe-links.js 只列一端为洋浦或海口的航线，分两类：报道过的 11 条航线（实线），以及 freight-ports-data.js 中能测算里程的线路（虚线，标明不代表有船在开）。没有资料的港口如实说明。

测算线路的走线 shipping-globe-ways.js 由 ops/build-globe-ways.cjs 按仓库内海岸线生成，只用于画线，里程仍取 freight-ports-data.js。港口清单或海岸线变动后须重新生成。纽约和海口至墨尔本有两条长短相近的路径，按里程数据经过的通道指定。核验命令为 `node test-shipping-globe-links.cjs`。

## 2026-12-31 · 海南货运与三页界面改版（待评审，未发布）

基线为主线 V1.18.48，版本号未变。货运页新增航线运价查询、平陆运河分组和卫星影像演示图，货运、测算、路线比较三页共用 tokens.css，各页另有一份最后加载的 *-refine.css，只改外观。首页和路线比较页菜单新增“海南货运”，首页宽度不足 900 时隐藏，由正文链接进入。负数金额统一写作“-¥8,000”。选品链接新增 canal 方向，切到平陆运河后刷新仍保留所选产品。

运价由 ops/import-freight-rates.cjs 从货代周报表生成 freight-rates-data.js，原表放 .freight-sheets/，不进仓库。当前数据和 ops/freight-demo/ 均为虚构，页面逐处标明，ops/check-release.py 会拦截发布。

核验命令为 `for suite in test-*.cjs; do node "$suite"; done`、`python -B -m unittest ops.test_release ops.test_freight_kit` 和 `python -B ops/check-release.py --version 1.18.48`。依赖 playwright 的浏览器测试本机未运行，其中 test-route-first、test-desk-merge-browser、test-filing-after-desk-browser 的预期文字已更新，须补跑。

发布前须替换或清空虚构运价（`node ops/import-freight-rates.cjs --empty`），确认货运代理备案和地图审图号，核对金牌、龙湾、乌场、铺前、南山、红塘、乐东 7 处大致港位。

## 2026-12-25 · V1.18.41 政府企业名录

首页可直接浏览首批转备案和三期海南自产货物公告。enterprise-registry.js 在本机筛选企业、信用代码、货物或市县，按发布日期列出原文。筛选结果和资料更新状态均与订单隔离。新增首批官方附件存档，构建仅允许指定文件名和已核实的文件摘要。

本机复核四份通知及一份附件。390 和 1440 视口实测首页、直达、异常回退、嵌套返回和原单恢复。单元回归 157 项 Python、92 份 Node。可运行 node test-enterprise-registry.cjs、python -B -m unittest ops.test_release 及 python -B ops/check-release.py --version 1.18.41。发布后再验官方链接和存档。商务厅来源可能在部分网络不可读，不保证下一批公告已收录或本批资格有效。

## 2026-12-25 · V1.18.40 受理程序与申请材料

独立测试发现“加工增值备案首次申请找谁？”会先显示产业条目 0 个，真正的办理路径需要展开。policy-search.js、policy-match.js 改为办理问题先显示申请入口及对应依据，双问按享惠主体认定、加工增值备案分别显示。保留企业名单、税号、商品规格等路径。新增 test-policy-match.cjs 原问和对照。

本机执行助手、等待、登记、同步、后端与采购 9 组共 135 项，首跑一个回环连接中断，整组原样重跑通过。88 个根目录 Node 套件与 ops 下政策案例、助手和站内搜索 3 份验证通过。目录从原始公开页面重建后只变更两份说明，原件摘要不变。用 V1.18.39 的原答和指定引用组合分别回放分派真、假和未给定三种情况。此处回放未调用模型，原答引用的具体编号未知。

V1.18.39 线上能回答但误称第七条没写受理部门。对照[海关总署公告](https://www.mofcom.gov.cn/zcfb/zgdwjjmywg/art/2026/art_5f02e313bdac4d45aca1e8358d46a98b.html)和[省政府办法](https://hq.mof.gov.cn/tongzhitonggao/202509/t20250929_3973464.htm)，修正 hainan_agent.py 的第七条、主体审核摘要和双事项取证，更新 harness/turn.mjs 分派说明、目录生成器及公开索引。两个新增反例先失败，修正后 `python -B -m unittest test_consult_authorities` 20 项通过。上线前仍须完整验收，不能将答复收到的引用数当作逐句核验。商务厅公告源访问受限，保留历史名单和待核链接。

## 2026-12-25 · 产品、企业与税号检索

V1.18.39 候选以 V1.18.38 为基线。首页与助手共用 policy-match.js、policy-search.js 及四份公开 JSON，详情见 README。服务端 policy_match_sync.py 定期检查政府文件，按快照读取，资料更新独立于订单。上一版目录和订单仍保留。浏览器已测手机和桌面视口，尚需正式服务验证模型与定时检查。核验命令为 `node test-policy-match.cjs`、`python -B -m unittest test_policy_match_sync test_policy_match_notices test_supplier_registry`、`python -B ops/check-release.py --version 1.18.39`。

## 2026-12-07 · 移除产品中的比赛案例

- 首页保留 4 个行业示例和 12 个算法验证示例。课堂、报告、助手目录和法规检索不再提供退役案例。现行说明已更新，历史归档与个人订单未改。
- 两个屏宽下，16 个示例均可走到报告；课堂切换、练习反馈、原订单返回与隐私流程已验证。公开 Pages 构建包含 97 项静态资源，未检出退役案例标识。
- 分支 `chore/retire-competition-cases` 的验证与范围见 [TASK-004](tasks/TASK-004.md)。对话分流另见 [PR #2](https://github.com/johntu66718196/hainan-trade-workbench/pull/2)。清理见 [PR #3](https://github.com/johntu66718196/hainan-trade-workbench/pull/3)。两个改动可无冲突合并，已在临时合并版本联测；均须经独立审查后发布。
- 本分支 Python 完整测试运行 381 项，9 项因环境条件跳过。联测已复验咖啡原句不进招标、显式查招标仍可用、在线或离线来源标签、完整课堂和原订单返回。
- 新会话恢复：先读此快照和当前计划，再查 PR #2、#3 的评审状态。用户另行确认发布后再同步生产站与 GitHub Pages。

# 交接快照

## v1.18.37 正式发布准备

合入对话分派与比赛案例清理。主开发者自己的 PR 无需他人批准，其他人的修改需要主开发者批准。保留主线保护、两项 CI 与 PR 合并要求。

## 2026-12-07 · 对话分派与页面状态回归
- 与[清理比赛案例 PR #3](https://github.com/johntu66718196/hainan-trade-workbench/pull/3)联测通过。课堂里的“为什么正好到门槛”沿用当前增值率演示，开放经营咨询继续进入 DSH。两个提交待团队独立评审，未部署。


[全站审计和验证记录](tasks/TASK-003.md)覆盖业务描述、采购、路线、专业台、税则、课堂和资料复核。修复已通过桌面、手机回归，待独立评审合并，未部署。线上两次公开实测一项成功、一项 503。下一步按保护规则评审，并在另一次获准的服务排查中定位 503。

## 2026-12-07 · 配置团队协作

- 从无保护的基线开始搭建，保留原有成员权限与现有发布流程。改动和最后的线上验收保存在[初始化 PR #1](https://github.com/johntu66718196/hainan-trade-workbench/pull/1)。仅此初始化 PR 在正式独立评审规则启用前合并。
- 入门从 [CONTRIBUTING.md](../../CONTRIBUTING.md) 和 [AGENTS.md](../../AGENTS.md) 开始。配置文件在 .github/，PR 正文校验和对应测试在 ops/。未改动业务或生产站。
- 线上验收覆盖正常与失败两条路径。[首次检查](https://github.com/johntu66718196/hainan-trade-workbench/actions/runs/47786092161)通过。去掉必填验证小节后，[负向验收](https://github.com/johntu66718196/hainan-trade-workbench/actions/runs/47786269994)的记录检查失败，合并状态变为 blocked。随后恢复完整正文。
- 工作流运行 `python -m unittest discover -s ops -p test_pr_record.py`、42 项后端核心用例、24 份 Node 测试及 Pages 构建。正式主线合并还需独立批准，敏感文件需负责人评审，依据[当前规则](https://github.com/johntu66718196/hainan-trade-workbench/rules)。
- 下一位成员从最新 main 建个人分支，在 PR 中记录范围、验证、风险及交接。用 PR 的 Commits、Files changed、Checks 和评审记录追溯每个人的修改。

## 2026-12-07 · GitHub Pages 公网验收完成

- [工作台](https://johntu66718196.github.io/hainan-trade-workbench/)首页返回 HTTP 200。[部署记录](https://github.com/johntu66718196/hainan-trade-workbench/actions/runs/47785193610) 对应提交 `3b55fa7`，沿用 v1.18.36 功能。正式站未改动。
- 页面包含开场、本机测算、公开快照、本地助手搜索与回填。云端助手、实时数据通过页首链接在生产站打开，两站草稿独立。Pages 浏览器测试确认问答和订单 API 请求不会发给 GitHub。
- 对上述公网地址运行 `python ops/test-github-pages.py <地址>` 和 `python ops/test-site-actions.py <地址>`。1280px、390px 两组均通过，涉及四个入口、开场提醒、回填、非法值、重复字段、跨页查找和刷新保留。开场 MP4 与源码文件摘要相同。
- 后续正式 Release 自动触发重建；也可在 Actions 手动运行 Publish workbench to GitHub Pages。若有新反馈，先记录具体域名与操作。

## 2026-12-07 · 启用 GitHub Pages

仓库启用 Actions 部署，保留原生产站的同源接口限制。Pages 构建复用 server.py 的公开资源清单，仅上传前端、Pages 适配脚本及发布时的公告快照。下一步用公网地址复核桌面和手机访问。

## 2026-12-07 16:50（北京时间）· v1.18.36 已上线

- [GitHub Release](https://github.com/johntu66718196/hainan-trade-workbench/releases/tag/v1.18.36) 和[公网工作台](https://indusmind.ai/hainan-trade/)已发布同一份程序。发布标签锁定提交 `0ee1835d84e030a80492b870fd193f5c7912beac`。本次发布后的提交只补文档。
- 源码 ZIP 与 Git 的 380 个文件逐一相符。GitHub Release 附件摘要为 `fc6d4abbd782279e40d492a11f5c365489599f17f1a3bab92db3d4841ab9a1a7`。Windows 本地冻结使用 `git -c core.autocrlf=false archive`，避免改写换行。
- 运行批次 `V1.18.36-dcb075fd62b9`。发布器校验 194 个运行文件并保留上一批次 `V1.18.35-30192990ddc7`。此次没有执行回滚演练。
- 公网 `api/status` 返回 `ok=true`、`version=1.18.36`，从公网取得的四个 HTML 和七份助手相关资源均与标签原文逐字节相符。
- `python ops/test-site-actions.py https://indusmind.ai/hainan-trade` 在 1280px 和 390px 均通过。涉及开场点击、跳过、重播、跨页搜索、金额与选项回填、非法值保护及刷新保留。试验使用临时浏览器订单，拦截模型接口，无真实业务提交，未验证线上模型回答质量。
- 本地 `python -m unittest discover -q` 运行 378 项，其中 8 项跳过，其余通过。仓库根目录 24 份 `test-*.cjs` 全部通过。
- 下一步若有实际使用反馈，记录页面、原话、订单状态和预期结果，以本标签复现。没有待执行的发布操作。

## 2026-12-07 · v1.18.36 发布准备

已核对 GitHub main 与 v1.18.35 同源，公网状态接口也返回 1.18.35。更新后端版本、四个入口的静态资源版本及源码版本索引。以 v1.18.36 标签冻结源码、生成并核验运行包，保留上个运行目录。发布结果以本地发布回执和公网复验为准。

## 2026-12-07 · 全站操作助手和开场提醒已完成本地验收

- 开发分支 interaction-preview，基线 v1.18.35 / 4a23caa。变更保留在当前工作目录，未提交、推送或部署。开发服务仅监听 127.0.0.1:8875。
- 开场影片画面接受鼠标左键或触屏轻点。同一助手头像配“耐心看完哦，很快的！”，2.8 秒收起，跳过与声音按钮独立处理，重播清除上一轮提示。
- 四个 HTML 入口均装载页面操作助手。当前页面或弹窗的控件实时读取。跨页目录有 463 条参考记录，包含业务字段、问题、课堂选项和页面标题。目录计数并非可写字段数。
- 可直接查找、解释、定位、输入、勾选、选择以及执行已接入的页面操作。同名项让用户选具体行。助手沿用站点校验、锁定状态及订单作用域。用户已授权日常编辑，不需要再次询问。删除与对外提交须另外确认。
- 改动集中在 companion-actions.js、companion-interaction.js、tariff-companion.js/css、question-help.js、四个入口和 server.py 静态资源列表。开场涉及 opening-film.js/css、index.html。目录在 assistant-site-index.json，通过 ops/build-assistant-site-index.py 生成。

### 已验证

在项目目录运行。端口为本次本地预览端口。

- python ops/test-site-actions.py http://127.0.0.1:8875，两个视口均通过。覆盖开场左键、右键、跳过、重播、自动收起、跨页查找、字段写入、非法值、勾选、销售去向、未解锁步骤和同名料件消歧。验证第二行修改在刷新后仍保留。
- python ops/test-companion-interaction.py http://127.0.0.1:8875，1280px 和 390px 均通过。
- node ops/test-assistant-turn-browser.cjs http://127.0.0.1:8875，原有对话、假设问题、隔离与离线行为通过。
- Node 的 24 个 test-*.cjs 文件通过。python -m unittest test_backend test_assistant_turn test_procurement_assistant 运行 42 项，全部通过。

### 下一步

当前里程碑已验收。用户若反馈遗漏，先记录具体页面、问题原句、预期操作和订单状态，从同一入口复现，再补目录或操作适配及其回归。未逐一验收所有订单分支、每个动态字段或线上模型回答。
