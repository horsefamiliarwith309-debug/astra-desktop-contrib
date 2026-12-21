# Astra Desktop

[English](README.md) · 简体中文

Astra Desktop 是一个 macOS 应用，通过本机 Astra CLI 在项目目录中运行智能体。你可以按项目管理会话，实时查看工具调用，在任务结束后审阅文件改动，也可以从检查点继续对话或创建分支。

[下载 macOS 版](https://github.com/matrixorigin/astra-desktop/releases/latest) · [核心功能](#核心功能) · [本地开发](#本地开发) · [参与贡献](CONTRIBUTING.md)

## 下载和安装

1. **安装桌面应用。** 在最新发布页的 **Assets** 中，Apple Silicon 机型下载以 `-arm64.dmg` 结尾的安装包，Intel 机型下载以 `-x64.dmg` 结尾的安装包。打开 DMG，将 **Astra Desktop** 拖到「应用程序」。
2. **安装兼容的 Astra CLI。** 使用托管 MOI 时，按 [Astra 客户端官方安装指南](https://docs.matrixorigin.cn/moi/zh/5.0/tutorials/astra-cli-first-use.html#1-安装客户端)操作。如果你的部署提供了配套的 Astra / MOI 安装程序，请使用该安装程序。在终端运行 `astra --version`，确认版本为 **0.2.15 或更新版本**。
3. **连接并开始对话。** 打开 Astra Desktop，点击「登录并连接」，在浏览器中完成授权。如果已在终端运行过 `astra login`，可到「设置 → 连接」点击「刷新登录状态」。连接成功后，选择项目工作区并点击「新建会话」。

预览版 DMG 使用临时签名，macOS 可能拦截首次启动。确认安装包来自上方发布页后，可按 [Apple 的说明](https://support.apple.com/zh-cn/102445)在「系统设置 → 隐私与安全性」中选择「仍要打开」。

### 运行要求

- macOS，以及可用的模型账号或供应商配置。当前安装与验收使用 Apple Silicon 机型。
- 可执行的 Astra CLI 0.2.15 或更新版本。已通过配套安装程序安装的用户，可以运行 `astra update check` 检查更新。

桌面应用和终端共用本机 Astra 凭据。在任意一端退出登录或切换账号，另一端也会受到影响。

如果终端能找到 `astra`，但应用提示找不到或版本过低，请查看「设置 → 连接」。应用会搜索自身的 `PATH` 以及 `~/.local/bin`、`/opt/homebrew/bin`、`/usr/local/bin` 等常见安装目录。如需指定其他路径，在启动应用的 shell 中设置以下环境变量。

```sh
export ASTRA_DESKTOP_BIN=/absolute/path/to/astra
```

## 核心功能

![Astra Desktop 工作区，显示会话列表、模型选择器和 Astra 连接状态](docs/blog/images/01-workspace.png)

### 智能体工作流

- 管理多个工作区和会话，支持消息排队、编辑重发、重新生成和创建会话分支。
- 在本机将中文或英文语音转成文字。录音结束后，可编辑的文字会插入当前输入框。
- 查看子智能体活动，在会话之间协作，使用工作区记忆和上下文压缩。新任务默认发送当前输入，工作区简报和记忆在本机展示。需要带入其他会话的上下文时，可以主动添加引用。
- 实时查看命令执行、文件读取、工具调用和任务状态。
- 选择 Astra CLI 提供的模型和推理强度，界面可使用 CLI 提供的模型供应商。

### 工作区改动与会话检查点

- 任务结束后可以审阅保存的工作区 Diff，其中可能包含你、编辑器或其他会话在同一期间做的改动。大型快照按文件分页，文本 Diff 按段加载。页面会具体标明无法显示的条目，包括二进制文件、非 UTF-8 内容、单文件 Diff 超过 16 MiB，以及超出 128 MiB 快照保存上限的条目。
- 在任务开始、结束和手动保存时，检查点会保留消息快照。无论是 Git 工作区还是普通文件夹，都可以在当前文件状态下继续对话，或从检查点创建新会话。
- 如果会话快照损坏或无法读取，应用会保留原文件。检查文件权限或从备份恢复后，可在受影响的会话中重试。

### 会话协作

- 每个 Astra 执行进程使用独立的协作令牌。本机会话无法仅凭会话 ID 验证来源身份。
- 发往不同目标的任务可以并行执行。多个来源发往同一目标的任务按队列执行，相同的请求 ID 只创建一次任务。
- 重启后，应用会恢复尚未开始的协作任务。重启前正在运行的任务会标记为已停止，经用户确认后才重试，以免重复执行有副作用的操作。
- 能力中心显示本机协作服务的状态和失败详情，并提供手动重启入口。

### 持久目标与 Work

- 用 `astra work` 启动跨会话持续运行的目标，跟踪完成标准、任务图、交付分支、验收进度和产物。
- 工作中心支持按工作区筛选、同步状态、查看时间线，以及向进行中的目标补充指令。
- Astra CLI 提供 Work 状态和失败原因。桌面应用单独显示本地进程是否运行。
- 旧版索引缺少 `restrictWorkspaces` 时默认不限制工作区。显式开启后才应用限制。

### 定时任务

- 支持每日、每周或按间隔运行。每个任务有自己的工作区、模型、权限和运行历史，并在独立会话中执行。
- 审批支持单次允许或拒绝，120 秒未响应时自动拒绝。
- 应用关闭时暂停调度。重启后，从过去 24 小时遗漏的运行中补跑一次，更早的遗漏会标记为跳过。

### Codex 兼容性

本次对照基于 Astra Desktop `0.1.14`（提交 `f34183e`）、Astra CLI `0.2.16` 和 Codex CLI `0.171.0-alpha.13.2`。

| 层级 | 当前支持 | 能力差距 |
| --- | --- | --- |
| Astra Desktop | 多工作区会话、子智能体、会话协作、消息排队与中断、MCP 和 OAuth、Skill 和插件诊断、内置浏览器、macOS 自动化、Codex 只读导入、会话检查点及继续与分支、本地发布。可写协作子任务使用隔离的 Git worktree。 | 独立的桌面评审流程（[#100](https://github.com/matrixorigin/astra-desktop/issues/100)）、通用 worktree 管理、远程控制、Cloud Tasks。 |
| Astra CLI | `astra review`、`astra review head`、`astra review working` 和 `astra review rev <TARGET>` 可调用 Agent 评审 Git 改动。三个子命令分别评审当前 HEAD、工作区改动和指定修订。 | 命令列表中未发现 Codex `migrate-rollouts` 的对应命令。 |
| App Server 协议 | Astra Desktop 通过本地 stdio 连接 Astra CLI 的 App Server。 | Codex App Server 是独立的协议接入项，由 [#102](https://github.com/matrixorigin/astra-desktop/issues/102) 跟踪。 |
| Codex Hooks 和 Apps | Astra Desktop 提供兼容性诊断。 | Codex Hook 执行与 Apps/Connector 宿主分别由 [#96](https://github.com/matrixorigin/astra-desktop/issues/96) 和 [#97](https://github.com/matrixorigin/astra-desktop/issues/97) 跟踪。 |

### 独立协作子任务

- 点击「派发到新会话」可以为每个子任务创建独立会话。子会话只接收自己的任务指令，结果会回传给来源会话。需要带着已有聊天记录继续时，请明确选择那个会话。
- 在 macOS 上，只读任务共享项目目录，可写任务从当前 Git HEAD 创建独立 worktree 和分支。原目录的暂存、未暂存和未跟踪文件都会保留。非 Git 项目可以用只读模式。完成、取消或应用重启时，任务目录会保留下来以便恢复改动。可在已结束的协作结果中选择「释放 worktree」。应用仅移除干净的任务目录，保留历史记录和含任务提交的分支，目录有本地文件或未提交改动时会拒绝清理。
- 本地写入限制由 macOS Seatbelt 执行，覆盖 Astra CLI 及它启动的本地命令、MCP 和 Hook 子进程。允许写入任务临时目录以及可写任务的 worktree。CLI 可打开安装和凭据协调所需的现有锁文件。网络、只读访问、远端执行、已在运行的服务以及桌面文件和浏览器操作各自沿用原有权限。协作任务的审批模式单独显示。
- 在协作中心打开「自定义 Agent」，可编辑项目级或用户级 JSON 定义。项目定义保存在 `.astra/agents.json`。同 ID 的项目级定义优先，停用后也不会回退到用户级同名定义。已创建的子任务沿用派发时的定义。只有 `allowDelegation` 为 `true` 的 Agent 允许被协作命令调用。

[查看 Agent 定义示例](README.md#independent-collaboration-tasks)。可选配置 `model` 和 `reasoningEffort` 使用已连接的 Astra CLI 提供的标识。`maxSteps` 是可选的正整数执行轮次预算，最大 1000。`allowedTools` 使用准确的 CLI 工具名并转换为重复的 `--allowed-tools` 参数；空数组表示禁用全部工具。`remoteAccess: "deny"` 通过 CLI 禁止内置 `web_fetch` 和 `web_search`，并拒绝与之冲突的白名单。这是工具策略，不是通用网络沙箱：模型流量以及另行允许的 Shell 或 MCP 工具仍遵循各自权限，应按最小权限收窄白名单。桌面版把 `maxMinutes` 和 `maxSteps` 分别传给 CLI 的运行时时间与轮次限制，并保留桌面超时作为后备；已创建的子任务沿用派发时的完整策略。工具参数需要 CLI 支持；CLI 拒绝参数时进程启动失败，不会静默放弃工具限制。轮次预算需要 CLI 支持 `ASTRA_MAX_TURNS` 和 `ASTRA_PLAN_SUBTASK_MAX_TURNS`，本次以 Astra CLI 0.2.18 验证。本地写入限制保持不变，不支持的定义字段仍会明确报错。

当 Astra CLI 支持运行中投递时，普通文字补充和提问会进入当前任务。对话会显示服务端是否接收，以及任务是否采纳。明确停止、改向或开始新任务可以中断当前轮次。使用 0.2.16 等旧版 CLI 时，普通补充会排队。带附件或会话引用的消息可在下一轮发送。

### 自动化与资源兼容

- 内置浏览器支持在后台读取页面、点击、输入、截图和下载文件。
- macOS 桌面自动化支持人工接管。
- 可以导入 Codex 和 Astra 会话、Skill、MCP 配置和插件。Codex 会话保存为 Astra 快照。普通工作区沿用原项目目录，续聊时的文件改动写入该目录。
- 如果 Codex 会话来自 Git worktree，Astra 会为该来源创建独立 worktree，共享 Git 对象库，并保留暂存改动、未提交改动及未被忽略的成果。导入会跳过常见的未跟踪运行产物和指向工作区外的符号链接。
- 工作目录不可用时，仍可查看已导入的会话。旧版 Astra 创建的工作区副本仍可用，重新导入时会复用。
- 尚未绑定 MOI 账号的旧 Astra 会话，会在「导入 Astra 历史」中显示为「待认领」。选中会话并确认导入后，即可将其绑定到当前账号。
- 插件诊断会逐项检查 Skill、MCP、Hooks、Apps 和内置替代能力。

### MCP 配置

- 支持项目级和用户级配置、连接测试、工具列表，以及启用或停用服务器。
- 配置向导支持 API Key、Token、环境变量、请求头和 `auth_token`。
- OAuth 2.0 使用授权码流程和 PKCE，包含随机 state 参数、本机回环回调和令牌交换。
- 高级 JSON 编辑器保留已脱敏字段的值，保存后仍隐藏密钥。

### 桌面体验与发布

- 提供陶土、森林、薄荷、海洋四套主题，支持浅色、深色和跟随系统。
- 本地发布清单记录构建提交、构建时间和 DMG、`app.asar` 的 SHA-256。
- 一条命令完成构建、备份、安装、运行版本校验，失败时回滚。
- 设置页显示应用版本和构建提交，方便识别旧版安装。

## 本地开发

从源码构建需要 macOS、Git、Node.js 26、pnpm 11 和 Xcode 命令行工具。先安装依赖并确认 Electron 运行时版本。

```sh
pnpm install --frozen-lockfile
pnpm exec electron --version
```

启动开发版。

```sh
pnpm dev
```

应用通过 `electron-vite` 构建。预加载脚本为 React 渲染进程提供受限的 IPC 接口。主进程负责 Astra CLI、文件、Git、MCP、自动化和本地数据。

CLI 的 stdio 回执决定会话绑定和任务结果。桌面应用保存本地会话视图、工作区状态和文件交互状态。代码入口见[任务执行](src/main/turn-execution.ts)、[会话持久化](src/main/conversation-persistence.ts)和[桌面 IPC](src/main/desktop-ipc.ts)。当 CLI 支持 `--expected-auth-generation` 时，桌面应用使用该参数校验账号代际。

## 检查与测试

```sh
pnpm typecheck
pnpm test
pnpm build
```

在任务分支上，可以一次执行全部常规检查。

```sh
./scripts/check-worktree.sh
```

该脚本拒绝在 `main` 上运行。合入后，在主工作区分别执行 `pnpm typecheck`、`pnpm test` 和 `pnpm build`。

通过 CDP 驱动 Electron 的验收脚本位于 `tests/cdp-*.mjs`。并行验收时，每个实例都应使用独立的 `--user-data-dir` 和 `ASTRA_LOCAL_STATE_ROOT`，与正式安装版的数据目录隔离。

## Worktree 开发流程

源码、测试、文档和打包相关的修改都在独立任务分支上完成。

```sh
./scripts/new-worktree.sh feat/my-feature --install
cd /path/to/astra-desktop-worktrees/feat/my-feature
./scripts/check-worktree.sh
```

PR 合入 `main` 后，在主工作区重新运行检查。确认已合入的 worktree 干净后，即可清理。

```sh
./scripts/remove-worktree.sh feat/my-feature
```

`$CODEX_HOME/worktrees` 下由 Codex 管理的目录，通过 Codex Handoff 或归档机制处理。

## 构建和更新安装版

### 一键本地发布

```sh
ASTRA_DESKTOP_PREVIEW_SIGNING=1 pnpm release:sync
```

默认发布流程包括以下步骤。

1. 确认 Git worktree 干净并记录发布提交。
2. 执行类型检查和完整测试。
3. 构建应用并打包当前 Mac 架构的 DMG。
4. 生成当前架构的 DMG 和 `release/release-manifest.json`。
5. 退出并备份当前应用，将新版安装到 `/Applications/Astra Desktop.app`。
6. 校验 DMG、安装文件、签名、运行中的构建提交和设置页。
7. 失败时恢复旧版，成功时重新打开应用。

如需仅打包并保留现有安装，使用以下命令。

```sh
ASTRA_DESKTOP_PREVIEW_SIGNING=1 pnpm release:sync -- --no-install
```

单独校验已有的发布产物。

```sh
pnpm release:verify
```

常规的 `pnpm dist` 会构建 Intel 和 Apple Silicon 两种 DMG，并生成发布清单。展开应用的清理方式、验收证据和发布前检查清单见[发布指南](docs/RELEASE.md)。

### 分发和更新

配置了 GitHub Releases 更新源的版本会在启动时和每小时检查更新。发现新版后，点击左下角的「升级」并选择「更新并重启」，应用会下载、校验并安装新版。未配置更新源的旧版本可以手动安装最新 DMG 来启用更新。

维护者将版本号变更合入 `main` 后，会启动 [GitHub 发布工作流](docs/RELEASE.md#github-发布与自动更新)。

## 配置和数据安全

- 默认桌面数据目录为 `~/Library/Application Support/astra-desktop/`。
- 默认 Astra 状态目录为 `~/.astra/`，可通过 `ASTRA_LOCAL_STATE_ROOT` 隔离。
- MCP 配置文件权限为 `0600`。敏感字段在读取和界面展示时会脱敏。
- OAuth 生产地址使用 HTTPS。HTTP 仅用于 `127.0.0.1`、`localhost` 或 `::1` 上的本地测试。
- 提交仓库、测试截图或日志前，移除登录凭据、Token、私钥和用户会话数据。
- 导入 Codex 时以只读方式访问来源数据。

## 仓库结构

```text
src/
  main/        Electron 主进程、Astra CLI、Git、MCP、自动化和发布
  preload/     受限的 IPC 接口
  renderer/    React 和 Ant Design 界面
  shared/      主进程、预加载脚本和渲染进程共享的类型与协议
scripts/       Worktree、构建、发布、安装和验收脚本
tests/         单元测试及 Electron/CDP 验收测试
docs/          发布与维护文档
```

## 版本管理

按[发布指南](docs/RELEASE.md#版本自动递增)准备版本号变更。发布安装包前，检查源码、测试证据和发布产物，确保其中没有凭据或私人数据，并核对签名和分发许可证。

## 反馈和贡献

[反馈问题或建议](https://github.com/matrixorigin/astra-desktop/issues/new/choose)前，请先搜索现有 Issue。尽量提供应用版本、运行环境、复现步骤，以及脱敏后的截图或日志。提交 PR 的流程见[贡献指南](CONTRIBUTING.md)。

### 本地界面验收

项目可以在 .astra/ui-checks.json 中登记可重复运行的界面验收用例。仅在可信工作区登记项目自己的 Node.js 脚本。每个用例包含 id、项目相对路径 entry 和参数 args，配置版本为 1，列表键为 checks。脚本通过 ASTRA_UI_CHECK_OUTPUT 获取本次证据目录，写入 result.json，包含 build、checks 和 screenshots。断言包含 name、passed、width 与 height，可选 actual。截图使用同目录的 PNG 文件名。

构建或启动步骤由脚本管理。脚本启动 Electron 时应显式指定隔离的 user-data-dir；运行器为每次验收提供单独的 HOME、状态和凭据目录。脚本应在完成后关闭部署或窗口。普通会话可通过 astra-desktop-automate verify_local_ui 调用登记的用例。断言失败仍会发布验收报告和可用截图。

本仓库的 desktop-inbox 用例验收自身 Electron 界面。先执行 pnpm build，再运行 node tests/cdp-verify-inbox.mjs。加 --bridge 可通过测试会话验证调用和成果发布链路。历史负例采用临时恢复窄窗顶栏入口并限制标题压缩的样式，验证 390px 截图和溢出断言，再恢复主线样式复验。
