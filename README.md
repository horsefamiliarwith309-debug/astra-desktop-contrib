# Astra Desktop

Astra Desktop is a local agent workspace for macOS. It uses the Astra CLI to run model tasks and brings sessions across multiple workspaces, file changes, subagents, browser and desktop automation, resource imports, and release tools into one Electron app.

Astra Desktop is under active development. See the [latest release](https://github.com/matrixorigin/astra-desktop/releases/latest) for the current version. Refer to each repository for its access and licensing terms.

## Download and installation

Download the latest installer from the [Matrix Origin releases page](https://github.com/matrixorigin/astra-desktop/releases/latest).

1. Under **Assets**, choose the macOS DMG for your Mac. Choose **Apple Silicon (arm64)** for Apple M-series chips or **Intel (x86_64)** for Intel chips.
2. Open the DMG, drag **Astra Desktop** to **Applications**, and open it from there.
3. Install Astra CLI 0.2.15 or later. Open the desktop app, click **Sign in and connect** (登录并连接), and authorize the Astra CLI in your browser. You can also run `astra login` in a terminal and refresh the status under **Settings → Connection** (设置 → 连接). Once connected, select a workspace and start a conversation. See the [runtime requirements](#runtime-requirements).

Preview installers use temporary signing and have yet to be notarized by Apple. macOS may block the app the first time you open it. After confirming that the installer came from the release page above, follow [Apple's instructions](https://support.apple.com/en-us/102445) to allow it to open in **System Settings → Privacy & Security**.

## Feedback and contributions

If you encounter a problem, find a workflow awkward, or have an idea for an improvement, [open an issue](https://github.com/matrixorigin/astra-desktop/issues/new/choose). Use the repository for feedback and collaboration.

Search for duplicates first. Use the issue template to provide the original description, environment, steps to reproduce, actual and expected behavior, and redacted screenshots or logs. Open one issue per problem before making a change, then link it from the pull request. See [CONTRIBUTING.md](CONTRIBUTING.md) for details.

## Core capabilities

### Agent workflows

- Manage multiple workspaces and sessions. Queue messages, edit and resend them, regenerate responses, and branch conversations.
- Transcribe Chinese and English speech locally. When recording ends, the app inserts editable text into the active input field.
- Schedule daily, weekly, and interval tasks with their own workspace, model, permissions, and run history.
- View subagent activity, collaborate across sessions, and use workspace memory and context compression. A new task sends the current input by default. Workspace briefs and memory are displayed locally. Add an explicit reference to include context from another session.
- Follow commands, file reads, tool calls, and task status in real time.
- Select the models and reasoning levels offered by the Astra CLI. The interface supports the providers exposed by the CLI.

### Workspace changes and conversation checkpoints

- After a task ends, review workspace changes and a read-only diff. The changes can include edits made by you, your editor, or another session during the same period. For diffs over 10 MB, the app still shows the file list and line counts. Open the workspace to inspect the full changes.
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

- Daily, weekly, and interval tasks run in dedicated sessions and preserve your current workspace, conversation, and global model and permission settings.
- Approval prompts offer one-time approval or denial. An unanswered prompt automatically denies the request after 120 seconds.
- Scheduling stops while the app is closed. On restart, the app runs one catch-up occurrence for runs missed in the past 24 hours and marks older occurrences as skipped.

### Codex compatibility

The following comparison was checked against local Codex CLI `0.171.0-alpha.13.2` on November 28, 2026.

- Astra Desktop supports sessions across multiple workspaces, subagents, session collaboration, message queuing and interruption, MCP and OAuth, skill and plugin diagnostics, an embedded browser, macOS automation, read-only Codex import, conversation checkpoints with resume and branching, and local releases.
- Astra Desktop runs tasks through the Astra CLI's local stdio App Server. The Codex App Server protocol is incompatible with this connection.
- Codex features still pending include remote control, Cloud Tasks, native fork and worktree workflows, top-level agent management, the standalone `review` command, and `migrate-rollouts`.
- Codex Hooks and Apps support compatibility diagnostics only.
- Preview and stable builds with a GitHub Releases update feed offer **Update and restart** (更新并重启). Older preview builds require a one-time manual install of a DMG with the update feed enabled.

### Automation and resource compatibility

- The embedded browser supports reading pages, clicking, typing, taking screenshots, and downloading files in the background.
- Users can take over macOS desktop automation manually.
- Import Codex and Astra sessions, skills, MCP configurations, and plugins. Codex conversations are saved as Astra snapshots. Regular workspaces reuse the original project folder, where file edits from continued conversations are written.
- When a Codex session comes from a Git worktree, Astra creates a separate worktree for that source. It shares the Git object database and preserves staged and uncommitted changes and non-ignored work. The import skips common untracked runtime outputs and symlinks pointing outside the workspace.
- Imported conversations remain available when their working directory is unavailable. Existing workspace copies created by older Astra versions remain usable and are reused on reimport.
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

## Runtime requirements

- macOS. Installation and acceptance testing currently use Apple Silicon (arm64).
- Node.js 26, pnpm 11, and the Xcode Command Line Tools to build from source.
- Git.
- An executable Astra CLI 0.2.15 or later and a working model account or provider configuration.

For hosted MOI, use the Astra or MOI installer provided by your deployment and check the version with `astra --version`. The desktop app runs `astra login` and loads models after authorization. You can also run `astra login` in a terminal and refresh the status under **Settings → Connection** (设置 → 连接). On an existing installation, check for updates with `astra update check`. See the [MOI CLI installation instructions](https://github.com/matrixorigin/moi-cli#requirements-and-installation).

The desktop app and terminal share local credentials and both offer sign-in. Switching accounts or signing out in either one affects the other. One-click sign-in runs `astra login` directly without requesting a deployment URL or a separate CLI upgrade. The app keeps the account-generation check when the CLI supports `--expected-auth-generation`. With other compatible versions, it omits the optional argument and uses the existing CLI sign-in and execution flow.

Astra sessions that were never linked to a MOI account before an upgrade appear as **Unclaimed** (待认领) under **Import Astra history** (导入 Astra 历史). Choose the sessions and confirm the import to link them to your current account. First sign-in leaves unclaimed history available for you to review.

The app searches for the CLI automatically. If the CLI is missing or too old, **Settings → Connection** (设置 → 连接) shows setup guidance. You can also specify the executable explicitly.

```sh
export ASTRA_DESKTOP_BIN=/absolute/path/to/astra
```

## Local development

Install dependencies and check the Electron runtime.

```sh
pnpm install --frozen-lockfile
pnpm exec electron --version
```

Start the development app.

```sh
pnpm dev
```

`electron-vite` builds the Electron app. The preload exposes a limited IPC API to the React renderer. The main process handles the Astra CLI, files, Git, MCP, automation, and local data.

The CLI's stdio responses determine session binding and task results. The desktop app stores the local conversation view, workspace state, and file interaction state. Main-process communication, conversation persistence, and IPC live in `src/main/turn-execution.ts`, `src/main/conversation-persistence.ts`, and `src/main/desktop-ipc.ts`, respectively.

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

Once the repository publishes a complete Latest Release, installed builds with an update feed check at startup and hourly. When an update is available, an **Upgrade** notice (升级) appears in the lower-left corner. Click and confirm to download, verify, install, and restart. For older builds, install a recent DMG manually to enable updates. After that, follow the [release process](docs/RELEASE.md#github-发布与自动更新) to publish automatically when a version bump is merged into the default branch. Publishing requires a version bump.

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

Source and collaboration repository is [matrixorigin/astra-desktop](https://github.com/matrixorigin/astra-desktop).

1. Create or reuse an issue, then start a feature branch and a separate worktree from the latest `main`.
2. Implement and test the change, including testing the running interface for UI changes.
3. Push the branch, open a PR, and merge after checks pass.
4. Build the release manifest and installer from the merged commit.

Before publishing an installer, check the source, test evidence, and release artifacts for credentials or private data, and verify the signing and distribution licenses.
