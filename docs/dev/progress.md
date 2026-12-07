# 交接快照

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
