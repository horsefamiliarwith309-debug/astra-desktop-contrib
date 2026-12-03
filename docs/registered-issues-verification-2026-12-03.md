# 已登记 35 项问题的统一修复验证

2026-12-03，Asia/Shanghai。统一 PR：[Astra Desktop #39](https://github.com/matrixorigin/astra-desktop/pull/39)。本记录说明代码与隔离测试覆盖，不代表安装包已发布。

## 结果与范围

- 将桌面本地修复 `621915c`、`6c6fd2d` 与 Astra PR #1437 的发送/取消/工具状态/历史恢复修复整合；只移植对应桌面代码，不引入 Astra 的 Rust、服务端或工作流变更。
- 整合时补充空重新生成分支与历史丢失判定的区分；写盘失败且未受理时恢复原会话输入。
- 不增加 Astra Desktop 应用内 issue 面板，反馈继续通过仓库 Issues 与贡献规范进行。
- 70 个测试文件、486 项测试及类型检查、生产构建通过；4 个变更界面的 Ant Design lint 均为零问题。

## 逐项验证索引

以下文件均位于 `tests/`。生产边界由实际实现、对应测试与隔离 Electron 操作共同核对；纯存取/协议条目不声称做了独立生产 UI 验收。

| Issue | 问题 | 本轮验证依据 |
| --- | --- | --- |
| [#3](https://github.com/matrixorigin/astra-desktop/issues/3) | [Astra Desktop BUG][附件] JPEG 扩展名图片无法通过附件协议正常预览 | attachments.test.ts |
| [#4](https://github.com/matrixorigin/astra-desktop/issues/4) | [Astra Desktop BUG][模型] 模型选择器仍展示服务端已停用的模型 | cli.test.ts |
| [#5](https://github.com/matrixorigin/astra-desktop/issues/5) | [Astra Desktop BUG][Codex 导入] 补齐完整历史后仍保留仅元数据导入标记 | codex-import-preservation.test.ts |
| [#6](https://github.com/matrixorigin/astra-desktop/issues/6) | [Astra Desktop BUG][会话恢复] Codex 快照不可读时缺少明确的恢复提示 | conversation-persistence.test.ts |
| [#7](https://github.com/matrixorigin/astra-desktop/issues/7) | [Astra Desktop BUG][重新生成] 重新生成回答时原用户输入被重复拼入请求 | conversation-actions.test.ts；cdp-review-hardening.mjs（重新生成仅发送一次） |
| [#8](https://github.com/matrixorigin/astra-desktop/issues/8) | [Astra Desktop BUG][Work] 工作中心未读取真实 Task Graph 分页中的任务节点 | work.test.ts；真实 Work Task Graph 契约夹具 |
| [#9](https://github.com/matrixorigin/astra-desktop/issues/9) | [Astra Desktop BUG][Work] 交付被阻塞时任务仍显示执行完成 | work.test.ts（交付阻塞与失败） |
| [#10](https://github.com/matrixorigin/astra-desktop/issues/10) | [Astra Desktop BUG][Work] 本地 Work 进程仍运行时可以再次点击继续 | work-center-utils.test.ts；cdp-review-hardening.mjs（运行中禁止继续） |
| [#11](https://github.com/matrixorigin/astra-desktop/issues/11) | [Astra Desktop BUG][退出应用] 退出确认漏算 Work 进程且未停止对应执行 | turn-shutdown.test.ts；退出路径审查 |
| [#12](https://github.com/matrixorigin/astra-desktop/issues/12) | [Astra Desktop BUG][工作区] Work 启动或运行中仍允许移除所属工作区 | cdp-review-hardening.mjs（Work 运行时移除保护） |
| [#13](https://github.com/matrixorigin/astra-desktop/issues/13) | [Astra Desktop BUG][协作] 移除工作区后遗留其协作任务记录 | cdp-collaboration-reliability.mjs（删除工作区后无残留协作任务） |
| [#14](https://github.com/matrixorigin/astra-desktop/issues/14) | [Astra Desktop BUG][MCP] 高级配置中的内联凭据参数未正确脱敏与还原 | mcp.test.ts（内联参数脱敏与还原） |
| [#15](https://github.com/matrixorigin/astra-desktop/issues/15) | [Astra Desktop BUG][定时任务] 手动运行定时任务未检查工作区已有任务 | scheduled-task-service.test.ts（工作区忙时拒绝运行） |
| [#16](https://github.com/matrixorigin/astra-desktop/issues/16) | [Astra Desktop BUG][定时任务] CLI 尚未接受审批响应时提前清除审批状态 | turn-execution.test.ts（CLI 接受审批后再清理） |
| [#17](https://github.com/matrixorigin/astra-desktop/issues/17) | [Astra Desktop BUG][定时任务] 定时执行被注入普通会话协作控制指令 | turn-execution.test.ts；任务 instructions 分流代码核对 |
| [#18](https://github.com/matrixorigin/astra-desktop/issues/18) | [Astra Desktop BUG][用量统计] Token 用量只统计已加载的部分会话历史 | cdp-review-hardening.mjs（2 个会话汇总为 240 Token） |
| [#19](https://github.com/matrixorigin/astra-desktop/issues/19) | [Astra Desktop BUG][归档会话] 归档会话发送消息后仍保持归档状态 | cdp-review-hardening.mjs（归档会话发送后解除归档） |
| [#20](https://github.com/matrixorigin/astra-desktop/issues/20) | [Astra Desktop BUG][发送] 发送失败时无法可靠区分已记录消息与未记录草稿 | cdp-review-hardening.mjs（受理前失败/写盘失败恢复草稿，受理后不重复恢复） |
| [#21](https://github.com/matrixorigin/astra-desktop/issues/21) | [Astra Desktop BUG][错误状态] CLI 异常断开被误标为用户主动中断 | cdp-review-hardening.mjs（异常断开为失败并通知） |
| [#22](https://github.com/matrixorigin/astra-desktop/issues/22) | [Astra Desktop BUG][Codex 导入] 清空 Codex 导入时错误清除了原生会话删除标记 | cdp-codex-import-reset.mjs（保留原生删除标记） |
| [#23](https://github.com/matrixorigin/astra-desktop/issues/23) | [Astra Desktop BUG][内置浏览器] 切换会话时网页历史与登录状态没有独立保存 | cdp-queue-and-history.mjs（Cookie、地址与前后历史隔离） |
| [#24](https://github.com/matrixorigin/astra-desktop/issues/24) | [Astra Desktop BUG][模型] 底部模型选择跟随全局默认而非当前会话 | cdp-queue-and-history.mjs（模型和推理强度进入对应会话请求） |
| [#25](https://github.com/matrixorigin/astra-desktop/issues/25) | [Astra Desktop BUG][输入框] 切换会话时未发送草稿和附件串到其他会话 | cdp-queue-and-history.mjs（草稿与文件隔离） |
| [#26](https://github.com/matrixorigin/astra-desktop/issues/26) | [Astra Desktop BUG][检查点] 点击历史检查点继续会创建分支而非原地续聊 | cdp-queue-and-history.mjs（较早检查点在原会话继续） |
| [#27](https://github.com/matrixorigin/astra-desktop/issues/27) | [Astra Desktop BUG][重命名] 任务运行或等待审批时无法重命名会话 | cdp-queue-and-history.mjs（审批等待时仍可改名） |
| [#28](https://github.com/matrixorigin/astra-desktop/issues/28) | [Astra Desktop BUG][插话] 运行中发送新指令只排队而不能立即改变执行方向 | cdp-queue-and-history.mjs（中断对应轮次后插话） |
| [#29](https://github.com/matrixorigin/astra-desktop/issues/29) | [Astra Desktop BUG][发送] 点击发送后切换会话会把正文和附件投递到新会话 | cdp-review-hardening.mjs（发送途中切换工作区，正文与附件仍归原目标） |
| [#30](https://github.com/matrixorigin/astra-desktop/issues/30) | [Astra Desktop BUG][定时任务] 启动回执尚未返回时取消任务未中断实际 CLI 执行 | cdp-review-hardening.mjs（延迟受理时取消与中断拒绝后重试） |
| [#31](https://github.com/matrixorigin/astra-desktop/issues/31) | [Astra Desktop BUG][排队执行] CLI 已受理任务时本地保存失败会丢弃真实执行结果 | cdp-queue-and-history.mjs（受理后单次写盘失败仍消费终态） |
| [#32](https://github.com/matrixorigin/astra-desktop/issues/32) | [Astra Desktop BUG][会话恢复] CLI 日志暂时不可读时空快照长期遮蔽历史 | conversation-persistence.test.ts（读取/解析失败后重试） |
| [#33](https://github.com/matrixorigin/astra-desktop/issues/33) | [Astra Desktop BUG][工具状态] 并发工具尚未完成却被新工具或文本提前标为完成 | run-steps.test.ts（同名工具交错完成） |
| [#34](https://github.com/matrixorigin/astra-desktop/issues/34) | [Astra Desktop BUG][会话恢复] 原生会话快照与 journal 暂缺时失去后续恢复机会 | conversation-persistence.test.ts（原生快照与日志暂缺后补回） |
| [#35](https://github.com/matrixorigin/astra-desktop/issues/35) | [Astra Desktop BUG][会话恢复] 只找回部分 journal 后误认为历史已完整恢复 | conversation-persistence.test.ts（部分日志补齐到完整历史） |
| [#36](https://github.com/matrixorigin/astra-desktop/issues/36) | [Astra Desktop BUG][检查点恢复] 从完整 journal 恢复后旧检查点消息 ID 失效 | conversation-persistence.test.ts；task-checkpoints.test.ts（恢复原消息 ID 并实际使用检查点） |
| [#37](https://github.com/matrixorigin/astra-desktop/issues/37) | [Astra Desktop BUG][空会话恢复] 已保存但从未发送消息的空会话无法重建快照 | conversation-persistence.test.ts（已保存空会话/旧格式重建并写入首条消息） |

## Electron 与证据

- `node tests/cdp-review-hardening.mjs`：跨工作区发送、归档发送、重新生成、完整 Token 汇总、异常断开、草稿恢复、延迟启动取消与重试、Work 继续/移除保护。
- `node tests/cdp-queue-and-history.mjs`：排队编辑/取消、受理后保存失败、历史检查点、分支引用、Diff 隔离，以及浏览器/模型/草稿/插话六项交互。
- `node tests/cdp-codex-import-reset.mjs`：导入清理、原生删除标记与 390px 布局。
- `node tests/cdp-collaboration-reliability.mjs`：协作服务重试、身份验证、并发与队列、会话模型选择、重启恢复以及工作区删除清理。
- 每个 Electron 实例使用独立 user-data、Astra 状态与测试工作区；使用离线 CLI 夹具，没有重跑真实账号业务。协作验证使用短路径，避免 macOS Unix socket 的长度上限。
- 截图展示 1440×900 与 390×844 下的用量、草稿和 Work 禁用状态；图片为隔离测试，不作为线上或正式安装版验收。未取得全部历史问题的修复前截图，具体条目仍保留原有缺失说明。

## 合并和发布

PR 通过 `Fixes #编号` 关联全部 35 项；仅在实际合并后才由 GitHub 关闭 issue。合并前须满足仓库的人工 review 保护；当前保护未被关闭。合并不等于发布 DMG，安装版需要后续正常发布与验证。
