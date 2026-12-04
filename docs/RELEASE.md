# Astra Desktop 预览包发布

首次通过 DMG 安装时，请从发布页下载适合本机架构的文件并核对 SHA-256。预览版使用 macOS 临时签名，正式版使用 Developer ID 签名和 Apple 公证。

## 构建与核验

```sh
ASTRA_DESKTOP_PREVIEW_SIGNING=1 pnpm release:sync -- --no-install
```

本命令运行类型检查和测试，构建当前架构的 DMG，并输出 `release/release-manifest.json`。清单包含构建提交、DMG 的 SHA-256 和应用 `app.asar` 的 SHA-256。

使用 `--all-archs --no-install` 同时构建 Intel 和 Apple Silicon 的 DMG。双架构构建会分别使用对应架构的 Electron，并在生成清单前校验实际可执行文件架构。使用 `pnpm release:verify` 核对发布清单。标准 `pnpm dist` 在清理展开应用前生成清单。清理只移除展开的应用，保留 DMG 和验证记录。

## 发布前检查

- 类型检查、测试和生产构建通过。
- 确认发布清单与交付的提交、DMG 和应用内容一致。
- 在隔离的桌面和 CLI 数据目录中启动安装包，检查版本、工作区、首轮对话和审批。
- 在两种架构的实机上验证对应的 DMG，正式分发前完成签名与公证验收。

## GitHub 发布与自动更新

在 Actions 中打开 **Package Astra Desktop**，点击 **Run workflow**。两种模式都会生成双架构 DMG、更新 ZIP 和更新清单。选 `preview` 使用临时签名，更新源固定为运行 Action 的 GitHub 仓库，无需 Apple Secrets。选 `signed` 使用 Developer ID 签名和 Apple 公证。构建完成后，可在运行记录的 Artifacts 下载文件。

两种模式的更新源都固定到运行 Action 的仓库。组织仓库使用 `https://github.com/matrixorigin/astra-desktop/releases/latest/download`。`signed` 需在仓库设置中配置以下 Secrets。

| Secret | 内容 |
| --- | --- |
| `DESKTOP_CSC_LINK` | Developer ID Application 证书及私钥的 Base64 P12 |
| `DESKTOP_CSC_KEY_PASSWORD` | P12 密码 |
| `DESKTOP_APPLE_NOTARY_KEY` | App Store Connect 公证密钥的 P8 文件内容 |
| `DESKTOP_APPLE_API_KEY_ID` | 公证密钥 ID |
| `DESKTOP_APPLE_API_ISSUER` | 公证密钥发行者 ID |

日常发布先按下节自动准备版本，通过 PR 合入 `main`。版本文件变更会自动触发 Action，无需再手动打包或上传；Action 创建对应的 `vX.Y.Z` tag，并自动以 `preview` 模式构建、校验双架构附件，上传到草稿 Release，再核对远端附件的数量、大小与 SHA-256，全部通过才公开为 Latest。构建或上传失败时不会公开不完整版本；修复后可重新运行。也支持推送与包版本一致的 `vX.Y.Z` tag 触发发布。已公开的版本不能覆盖，需提升版本号。

### 版本自动递增

用户要求发布时，Agent 在独立任务分支中自动运行以下命令，不等待用户手动填写版本号：

```sh
pnpm release:prepare
```

命令查询目标仓库的 Releases（含草稿）和远端 tags，按数值比较稳定版本。包版本已高于所有占用版本时保留；否则把最高占用版本的 patch 加一，例如 `0.1.9` 自动变成 `0.1.10`。新版本尚未被远端占用时重复运行不会再次递增。远端查询失败或查询期间包文件发生其他修改时，不覆盖文件。`--dry-run` 只预览；`--repo OWNER/REPO` 可指定仓库，默认 `matrixorigin/astra-desktop`。

把版本变更和适用测试结果提交到关联 issue 的 PR，review 无阻塞且获得合并授权后合入。随后确认打包 Action 成功、Latest 的版本和双架构附件完整，再报告发布完成。不要只合并源码就声称新版已可更新；也不要由 CI 修改未经 review 的源码版本。已经失败的 Action 可重跑同一版本及提交，不需要再次准备版本；准备下一次独立发布时再自动递增。

手动运行默认只生成 Artifacts。勾选 `publish` 才会发布；提交必须已合入仓库默认分支，tag 若存在必须与包版本一致。需要正式签名时，选择 `signed` 并勾选 `publish`；不要为同一版本同时运行两种签名模式。发布任务使用最小范围的 `contents: write`，无需额外 GitHub Token。

更新清单中的 ZIP 链接固定到具体 tag。只有新的正式 Latest Release 才会触发客户端更新提示，普通 commit 或合并 PR 不会直接更新应用。首次从没有更新功能或未配置更新源的旧版切换时，需要手动安装一次该 Action 发布的新 DMG。

启用了更新的安装版在启动时和每小时检查更新。发现新版后，左下角版本号旁显示小型「升级」提示；点击可查看当前与目标版本，确认后才下载、验证并重启。取消不会下载或重启，下载时原位置显示进度；也可从设置中检查更新。预览版信任打包时指定仓库的发布附件，并检查 ZIP 校验值、应用标识、版本、架构和临时签名。正式版仍要求匹配的 Developer ID 签名。每个更新源的 Latest Release 只交付一种签名模式，切换签名模式时通过对应的 DMG 安装。

若有运行中的任务、未发送的草稿或附件，应用保留更新包并提示处理，之后可再次点击安装。
