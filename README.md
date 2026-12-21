# Astra Desktop

English · [简体中文](README_zh-CN.md)

Astra Desktop is a macOS app for running Astra agents in your project folders. Organize conversations by project, follow tool calls as they happen, review file changes after a task, and resume or branch conversations from checkpoints. The app runs tasks through your local Astra CLI.

[Download for macOS](https://github.com/matrixorigin/astra-desktop/releases/latest) · [Core capabilities](#core-capabilities) · [Local development](#local-development) · [Contributing](CONTRIBUTING.md)

## Download and installation

1. **Install the desktop app.** Under **Assets** on the latest release, choose the DMG ending in `-arm64.dmg` for Apple Silicon or `-x64.dmg` for Intel. Open it and drag **Astra Desktop** to **Applications**.
2. **Install a compatible Astra CLI.** For hosted MOI, follow the [official Astra client installation guide](https://docs.matrixorigin.cn/moi/en/5.0/tutorials/astra-cli-first-use.html#install-the-client). If your deployment supplies its own Astra / MOI installer, use that installer. Run `astra --version` in Terminal and check that it reports **0.2.15 or later**.
3. **Connect and start a conversation.** Open Astra Desktop, choose **Sign in and connect** (登录并连接), and complete authorization in your browser. If you already ran `astra login` in Terminal, choose **Refresh sign-in status** (刷新登录状态) under **Settings → Connection** (设置 → 连接). Once connected, select a project workspace and choose **New conversation** (新建会话).

Preview DMGs use ad hoc signing and may be blocked on first launch. After confirming the DMG came from the release page, follow [Apple's Open Anyway instructions](https://support.apple.com/en-us/102445).

### Runtime requirements

- macOS and a working model account or provider configuration. Installation and acceptance testing currently use Apple Silicon.
- An executable Astra CLI 0.2.15 or later. For an existing managed installation, run `astra update check` to check for a newer build.

The desktop app and Terminal share local Astra credentials. Signing out or switching accounts in either one affects both.

If Terminal finds `astra` but the app reports it missing or outdated, check **Settings → Connection** (设置 → 连接). The app searches its own `PATH` and common install locations, including `~/.local/bin`, `/opt/homebrew/bin`, and `/usr/local/bin`. For a custom path, set the following in the shell that launches the app.

```sh
export ASTRA_DESKTOP_BIN=/absolute/path/to/astra
```

## Core capabilities

![Astra Desktop workspace with a conversation list, model picker, and Astra connection status](docs/blog/images/01-workspace.png)

### Agent workflows

- Manage multiple workspaces and sessions. Queue messages, edit and resend them, regenerate responses, and branch conversations.
- Transcribe Chinese and English speech locally. When recording ends, the app inserts editable text into the active input field.
- View subagent activity, collaborate across sessions, and use workspace memory and context compression. A new task sends the current input by default. Workspace briefs and memory are displayed locally. Add an explicit reference to include context from another session.
- Follow commands, file reads, tool calls, and task status in real time.
- Select the models and reasoning levels offered by the Astra CLI. The interface supports the providers exposed by the CLI.

### Workspace changes and conversation checkpoints

- After a task ends, review the saved workspace diff. It can include edits made by you, your editor, or another session during the same period. Large snapshots open a paginated file list and load text diffs in chunks. The review identifies entries it could not display, including binary files, non-UTF-8 content, changes over 16 MiB per file, and entries beyond the 128 MiB snapshot storage limit.
- Conversation checkpoints capture message snapshots at task start and end and when you save manually. In a Git workspace or a regular folder, you can use a checkpoint to continue chatting with the files in their current state or branch into a new session.
- If a conversation snapshot is corrupt or unreadable, the app preserves the original file. Check file permissions or restore from a backup, then retry from the affected session.

### Session collaboration

- Each Astra execution process gets its own collaboration token. A conversation ID alone cannot authenticate another local session as the source.
- Tasks for different targets can run in parallel. Tasks sent to the same target by multiple sources run in queue order. Duplicate request IDs create only one task.
- After a restart, the app restores queued collaboration tasks that have yet to start. It marks tasks that were running as stopped and asks you to confirm before retrying to avoid repeating side effects.
- The capability center shows the local collaboration service status and failure details and lets you restart it manually.

### Persistent goals and Work

- Use `astra work` to start persistent goals that span sessions and track completion criteria, the Task Graph, the delivery branch, verification progress, and artifacts.
- The Work center lets you filter by workspace, sync status, view timelines, and add instructions to a goal in progress.
- The Astra CLI reports Work status and failure reasons. The desktop app reports local process status separately.
- Older indexes without `restrictWorkspaces` default to unrestricted. Workspace restrictions apply when explicitly enabled.

### Scheduled tasks

- Schedule daily, weekly, or interval tasks with their own workspace, model, permissions, and run history. Each task runs in a dedicated session while you continue your current conversation.
- Approval prompts offer one-time approval or denial. An unanswered prompt automatically denies the request after 120 seconds.
- Scheduling stops while the app is closed. On restart, the app runs one catch-up occurrence for runs missed in the past 24 hours and marks older occurrences as skipped.

### Codex compatibility

This comparison covers Astra Desktop `0.1.14` (commit `f34183e`), Astra CLI `0.2.16`, and Codex CLI `0.171.0-alpha.13.2`.

| Layer | Current support | Gaps |
| --- | --- | --- |
| Astra Desktop | Sessions across workspaces, subagents, session collaboration, message queuing and interruption, MCP and OAuth, skill and plugin diagnostics, an embedded browser, macOS automation, read-only Codex import, checkpoints with resume and branching, and local releases. Writable delegated tasks use isolated Git worktrees. | A dedicated Review workflow ([#100](https://github.com/matrixorigin/astra-desktop/issues/100)), general-purpose worktree management, remote control, and Cloud Tasks. |
| Astra CLI | `astra review`, `astra review head`, `astra review working`, and `astra review rev <TARGET>` run agent reviews for Git changes. The named commands review the current HEAD, working tree, and selected revision respectively. | Codex's `migrate-rollouts` command has no listed Astra equivalent. |
| App Server protocol | Astra Desktop connects to the Astra CLI over its local stdio App Server protocol. | The Codex App Server protocol is a separate integration tracked in [#102](https://github.com/matrixorigin/astra-desktop/issues/102). |
| Codex Hooks and Apps | Astra Desktop reports compatibility diagnostics. | Codex Hook execution and Apps/Connector hosting are tracked in [#96](https://github.com/matrixorigin/astra-desktop/issues/96) and [#97](https://github.com/matrixorigin/astra-desktop/issues/97). |

### Independent collaboration tasks

- Use **Delegate to a new conversation** to start each task with a new Astra thread. The task receives its own instruction and reports back to the source conversation. Only the explicit dispatch action on an existing conversation continues that conversation's history.
- On macOS, a read-only task shares the project directory through a CLI process that cannot write there. A writable task checks out the current Git HEAD to its own worktree and branch. The source index, working files, and untracked files stay in the source checkout. A non-Git project can use read-only tasks. Worktrees stay on disk after completion, cancellation, or restart so you can recover unfinished changes. From a terminal task's collaboration result, choose **Release worktree** to remove its clean checkout. The app keeps the conversation history and any branch with task commits, and refuses to remove a checkout with local files or changes.
- The local write boundary uses macOS Seatbelt for Astra CLI and its descendant processes, including local commands and any local MCP or Hook subprocesses they launch. Read access and network access follow ordinary system permissions. Writable locations are the task's scratch directory, plus its checkout for writable tasks. The CLI can open existing advisory lock files for installation and credential coordination. The credential files themselves are outside the write scope. The source repository's Git metadata stays outside the allowed write roots. Remote services, already-running servers, and desktop file or browser actions run outside that process boundary. Scoped tasks do not receive the desktop automation or collaboration bridge. CLI approval is displayed separately from the scope.
- In the collaboration center, open **Custom agents** to edit project or user JSON definitions. The project file is `.astra/agents.json`. Matching project IDs override the user definition, including when disabled. Existing task conversations retain the definition they were started with. Delegation from an agent is allowed only when `allowDelegation` is true.

```json
{
  "version": 1,
  "agents": [
    {
      "id": "reviewer",
      "name": "Reviewer",
      "prompt": "Review the requested changes and report concrete findings.",
      "mode": "read-only",
      "enabled": true,
      "allowDelegation": false,
      "allowedTools": ["read_file", "grep"],
      "remoteAccess": "deny",
      "maxMinutes": 15,
      "maxSteps": 20
    }
  ]
}
```

Optional `model` and `reasoningEffort` use identifiers shown by the connected Astra CLI. `maxSteps` is an optional positive execution-round budget (up to 1000). `allowedTools` contains exact CLI tool names and is passed as repeated `--allowed-tools` arguments; an empty array disables all tools. `remoteAccess: "deny"` adds CLI denials for the built-in `web_fetch` and `web_search` tools and rejects a conflicting allowlist. This is a tool policy, not a general network sandbox: model traffic and any separately allowed Shell or MCP tools retain their own permissions, so use a narrow allowlist for least privilege. The desktop passes `maxMinutes` and `maxSteps` to the CLI as runtime-enforced time and round limits and retains the desktop deadline as a fallback. Existing task conversations keep the complete policy captured at dispatch. Tool policy arguments require CLI support; if the CLI rejects an argument, process startup fails rather than silently dropping the restriction. Round budgets require CLI support for `ASTRA_MAX_TURNS` and `ASTRA_PLAN_SUBTASK_MAX_TURNS` and were verified with Astra CLI 0.2.18. The desktop also enforces local write scope, and unsupported definition fields are rejected rather than silently discarded.

During a turn, text follow-ups and questions go to the same active run when the Astra CLI advertises active-run guidance. The conversation shows whether the Server accepted the input and whether the run applied it. Explicit stop, redirect, and new-task actions can interrupt the turn. With older CLIs such as 0.2.16, ordinary follow-ups are queued. Attachments and conversation references can also be queued for the next turn.

### Automation and resource compatibility

- The embedded browser supports reading pages, clicking, typing, taking screenshots, and downloading files in the background.
- Users can take over macOS desktop automation manually.
- Import Codex and Astra sessions, skills, MCP configurations, and plugins. Codex conversations are saved as Astra snapshots. Regular workspaces reuse the original project folder, where file edits from continued conversations are written.
- When a Codex session comes from a Git worktree, Astra creates a separate worktree for that source. It shares the Git object database and preserves staged and uncommitted changes and non-ignored work. The import skips common untracked runtime outputs and symlinks pointing outside the workspace.
- Imported conversations remain available when their working directory is unavailable. Existing workspace copies created by older Astra versions remain usable and are reused on reimport.
- Older Astra sessions without a linked MOI account appear as **Unclaimed** (待认领) under **Import Astra history** (导入 Astra 历史). Select sessions and confirm the import to link them to your current account.
- Plugin diagnostics check skills, MCP, Hooks, Apps, and built-in alternatives individually.

### MCP configuration

- Configure MCP at the project or user level, test connections, list tools, and enable or disable servers.
- The configuration wizard supports API keys, tokens, environment variables, request headers, and `auth_token`.
- OAuth 2.0 uses the authorization code flow with PKCE, a random state value, a local loopback callback, and token exchange.
- The advanced JSON editor preserves values for redacted fields and keeps secrets hidden after saving.

### Desktop experience and releases

- Choose from Clay, Forest, Mint, and Ocean themes in light, dark, or system mode.
- The local release manifest records the commit, build time, and SHA-256 hashes of the DMG and `app.asar`.
- Build, back up, install, verify the running version, and roll back on failure with one command.
- Settings shows the app version and build commit so you can identify an older installation.

## Local development

Building from source requires macOS, Git, Node.js 26, pnpm 11, and the Xcode Command Line Tools. Install dependencies and check the Electron runtime.

```sh
pnpm install --frozen-lockfile
pnpm exec electron --version
```

Start the development app.

```sh
pnpm dev
```

`electron-vite` builds the Electron app. The preload exposes a limited IPC API to the React renderer. The main process handles the Astra CLI, files, Git, MCP, automation, and local data.

The CLI's stdio responses determine session binding and task results. The desktop app stores the local conversation view, workspace state, and file interaction state. See [turn execution](src/main/turn-execution.ts), [conversation persistence](src/main/conversation-persistence.ts), and [desktop IPC](src/main/desktop-ipc.ts) for the entry points. The desktop app uses the CLI's `--expected-auth-generation` check when available.

## Checks and tests

```sh
pnpm typecheck
pnpm test
pnpm build
```

Run all routine checks together on a feature branch.

```sh
./scripts/check-worktree.sh
```

The script refuses to run on `main`. After merging, run `pnpm typecheck`, `pnpm test`, and `pnpm build` individually in the main checkout.

Electron acceptance scripts using CDP are in `tests/cdp-*.mjs`. For parallel acceptance testing, give each instance its own `--user-data-dir` and `ASTRA_LOCAL_STATE_ROOT`, separate from the installed app's data directory.

## Worktree development workflow

Make source, test, documentation, and packaging changes on a dedicated task branch.

```sh
./scripts/new-worktree.sh feat/my-feature --install
cd /path/to/astra-desktop-worktrees/feat/my-feature
./scripts/check-worktree.sh
```

After the PR is merged into `main`, rerun the checks in the main checkout, then clean up the merged worktree once it is clean.

```sh
./scripts/remove-worktree.sh feat/my-feature
```

Manage Codex-owned directories under `$CODEX_HOME/worktrees` through Codex Handoff or archiving.

## Build and update an installed copy

### One-command local release

```sh
ASTRA_DESKTOP_PREVIEW_SIGNING=1 pnpm release:sync
```

The default workflow does the following.

1. Requires a clean Git worktree and records the release commit.
2. Runs type checks and the full test suite.
3. Builds the app and packages a DMG for the current Mac architecture.
4. Writes the architecture-specific DMG and `release/release-manifest.json`.
5. Quits the existing app, backs it up, and installs the new build into `/Applications/Astra Desktop.app`.
6. Verifies the DMG, installed files, signature, running build commit, and Settings page.
7. Restores the previous version on failure or reopens the app on success.

Package the app without replacing the installed copy.

```sh
ASTRA_DESKTOP_PREVIEW_SIGNING=1 pnpm release:sync -- --no-install
```

Verify an existing release separately.

```sh
pnpm release:verify
```

The standard `pnpm dist` builds Intel and Apple Silicon DMGs and generates the release manifest. See the [release guide](docs/RELEASE.md) for cleanup of unpacked apps, acceptance evidence, and the pre-release checklist.

### Distribution and updates

Builds with a GitHub Releases update feed check at startup and hourly. Open **Upgrade** (升级) in the lower-left corner and choose **Update and restart** (更新并重启) to download, verify, and install the new version. To enable updates on an older build without a feed, install the latest DMG manually.

For maintainers, merging a version bump to `main` starts the [GitHub release workflow](docs/RELEASE.md#github-发布与自动更新).

## Configuration and data security

- Default desktop data directory is `~/Library/Application Support/astra-desktop/`.
- Default Astra state directory is `~/.astra/`. Set `ASTRA_LOCAL_STATE_ROOT` to isolate it.
- MCP configuration is written to files with permissions `0600`. Sensitive fields are redacted when read and in the interface.
- Use HTTPS for production OAuth URLs. HTTP is reserved for local tests on `127.0.0.1`, `localhost`, or `::1`.
- Keep sign-in state, tokens, private keys, and user sessions out of the repository, test screenshots, and logs.
- Codex imports read the source without writing back to the original application data.

## Repository layout

```text
src/
  main/        Electron main process, Astra CLI, Git, MCP, automation, and releases
  preload/     Restricted IPC API
  renderer/    React and Ant Design interface
  shared/      Types and protocols shared by main, preload, and renderer
scripts/       Worktree, build, release, install, and acceptance scripts
tests/         Unit tests and Electron/CDP acceptance tests
docs/          Release and maintenance documentation
```

## Version management

Prepare a version bump using the [release guide](docs/RELEASE.md#版本自动递增). Before publishing an installer, check the source, test evidence, and release artifacts for credentials or private data, and verify the signing and distribution licenses.

## Feedback and contributions

Search existing issues before [reporting a bug or suggesting an improvement](https://github.com/matrixorigin/astra-desktop/issues/new/choose). Include your app version, environment, reproduction steps, and redacted screenshots or logs where available. See [CONTRIBUTING.md](CONTRIBUTING.md) for the pull request workflow.
