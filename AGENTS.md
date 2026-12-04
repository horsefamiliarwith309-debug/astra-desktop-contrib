# Astra Desktop Agent 入口

## 任务路由

- 修复、优化或功能开发前，必须先创建或复用对应的公开 issue；按 [贡献与反馈规范](CONTRIBUTING.md) 一事一单、保留原始描述和证据，PR 关联编号。维护者自己的修改同样遵守。
- 他人的 PR 必须由 `@horsefamiliarwith309-debug` 本人 review；维护者本人的 PR 允许使用本人账号的合并例外。Agent 仅在用户明确授权后执行合并，不代审他人的 PR，不为其他账号添加例外或启用自动合并。
- 任何源码、测试、脚本、配置、文档、Skill 或打包修改，编辑前必须加载 [astra-desktop-worktree](.agents/skills/astra-desktop-worktree/SKILL.md)，使用独立 worktree 和任务分支。
- 修改 React/Ant Design 可见界面时，同时遵循 `frontend-ui-standards`。
- 涉及本地运行、浏览器或真实 UI 验收时，为每个 worktree 使用独立运行数据目录。
- 用户要求发布新版本时，按 [发布指南](docs/RELEASE.md#版本自动递增) 自动准备版本递增及发版 PR，不让用户手工补版本号，不复用已占用的版本。
- Skill 发现索引位于 [.agents/skills/README.md](.agents/skills/README.md)，索引只做跳转，不复制流程正文。

## 仓库不变量

- 本目录是独立 Git 仓库；父目录 `A to A` 不跟踪本目录。
- `main` 只保存已验证的稳定状态，不直接用于功能修改或实验。
- 各 worktree 不共享 `node_modules`、`out`、`release` 或默认应用运行数据。
- `$CODEX_HOME/worktrees` 下的目录由 Codex 管理，不得用项目脚本或手动命令删除；需要长期继续的会话先 Hand off 到 Local，或保持置顶。
- Astra 登录态和模型凭据只由使用者本机管理，不进入 worktree、日志、截图或提交。
- Codex 导入保持来源只读，不修改、回写或自动同步来源应用数据。
