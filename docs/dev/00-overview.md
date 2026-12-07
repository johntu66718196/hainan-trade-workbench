# 海南工贸工作台开发概览

团队使用独立分支和 PR 保护主线。人和代码助手共享 [AGENTS.md](../../AGENTS.md)，协作步骤及 GitHub 合并条件见 [CONTRIBUTING.md](../../CONTRIBUTING.md)。

生产站运行 Python、DSH 和数据服务。GitHub Pages 仅包含公开前端及随版本生成的采购快照，使用独立浏览器存储。Pages 页面内的助手能查找与回填，云端功能通过页首链接进入生产站。正式 GitHub Release 发布后，Pages 工作流重新构建静态站，也支持手动运行。

本地开发分支为 interaction-preview，起点为 v1.18.35 的 4a23caa，本次助手版本为 v1.18.36。四个 HTML 入口共用 tariff-companion.js。测算、路线、采购、专业台、课堂、税则、资料复核各自持有业务状态。

助手读取当前页的操作说明，调用页面已有的导航、输入和选择事件。数值回填沿用网页的业务校验。本地订单和示例按原有作用域隔离。用户在 2026-12-07 确认普通编辑可直接执行，删除已保存数据和向外部提交资料需要单独确认。

companion-actions.js 负责当前页面操作与跨页目录查找。assistant-site-index.json 保存可重建的公开结构参考，不保存访客输入。opening-film.js 独立处理影片点击，开场提醒复用站内助手头像。
