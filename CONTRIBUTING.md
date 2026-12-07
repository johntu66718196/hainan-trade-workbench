# 团队贡献指南

第一次来，请先读[开发准则](AGENTS.md)和[最新交接](docs/dev/progress.md)。本仓库的默认分支是 `main`。你可以在 [Pull requests](https://github.com/johntu66718196/hainan-trade-workbench/pulls?q=is%3Apr) 查看每次改动的作者、提交、逐行差异、检查结果、评审及合并记录。

## 第一次参与

1. 使用自己的 GitHub 账号。已有写权限的成员可推送个人分支，其他人可以从 fork 提 PR。仓库所有者从 Settings → Collaborators 邀请成员。请勿共享账号、令牌或 SSH 密钥。
2. 在自己的克隆中运行 `git config --local user.name` 和 `git config --local user.email` 核对提交身份。如果需要修改，在命令末尾加上自己的名称和 GitHub 已验证的邮箱，也可以使用自己在 GitHub 邮箱设置中看到的 noreply 地址。
3. 从最新主线新建分支。例如工作目录干净时运行以下命令。示例假设 `origin` 指向团队仓库，使用 fork 时从团队仓库的 `upstream/main` 建分支。

```sh
git fetch origin
git switch -c feature/route-help origin/main
```

## 做完一项改动

1. 一个分支处理一件事。跨模块或改架构先在任务文档或 Issue 里写方案，请负责人确认。重要结论同步到 `docs/dev/`。
2. 按改动范围做本地验证。改页面要实际操作受影响的流程，写清页面、操作、预期和结果。纯文档改动可记录链接和内容核对结果。
3. 用自己的身份提交。多人合作时保留各自提交。结对完成同一提交时，经对方同意可写 `Co-authored-by`。不要改写已合入主线的历史。
4. 推送个人分支，用 GitHub 的 **Compare & pull request** 建一个以 `main` 为目标的 PR。照模板填写改了什么、怎么验证、风险与交接。关联已有 Issue 或任务即可，小改动无需额外建单。
5. 其他成员的修改由主开发者 @johntu66718196 批准。主开发者自己的 PR 无需他人批准，仍须通过自动检查。在 PR 的 **Files changed** 可以逐行讨论，**Checks** 可以查看测试日志。作者补交代码后要重新获得批准。讨论解决、检查通过且分支跟上最新主线后，使用 **Create a merge commit** 合并，保留原始提交。

## GitHub 会拦住什么

| 操作 | 生效规则 |
| --- | --- |
| 直接推送、强推或删除 `main` | 主线保护拦截，包括仓库所有者的日常 Git 操作。 |
| PR 缺少变更、验证或风险记录 | `team-pr-record` 检查失败。检查只验证记录齐全，评审人仍要判断内容是否真实充分。 |
| 业务回归失败、版本落后、讨论未解决、其他成员的修改没有主开发者批准 | 不允许合并。`workbench-tests` 运行后端核心用例、前端 Node 测试和 Pages 构建。功能专项测试由作者补充。 |
| 修改开发准则、工作流、运维脚本或指定的服务入口与权限文件 | 由 [CODEOWNERS](.github/CODEOWNERS) 指定仓库所有者评审。所有者可以在自己的 PR 内免除自审要求，仍须测试通过。所有路径都需要负责人评审。 |
| 普通成员创建正式版本标签，或移动、删除已有版本标签 | `v*` 标签只允许仓库所有者创建；已有标签禁止移动、删除。合并 PR 本身不会发布到生产站。 |

## 查一项改动是谁做的

打开合并的 PR 看作者、**Commits**、**Files changed** 和 **Review**。定位到一行时，用 GitHub 文件页的 **Blame** 找到最近修改它的提交，再回到关联 PR。Git 提交署名由本机配置，PR 提交人和批准人按实际 GitHub 账号记录，三者可以不同。

团队流程见[当前生效的 GitHub 规则](https://github.com/johntu66718196/hainan-trade-workbench/rules)。仓库管理员可以在设置中修改规则，这类调整应记录原因、影响范围和验证结果。
