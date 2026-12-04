import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { constants, createReadStream } from 'node:fs'
import { access, lstat, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { inspect, promisify } from 'node:util'

const execute = promisify(execFile)
const appBundleName = 'Astra Desktop.app'

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function plistValue(appPath: string, key: string): Promise<string> {
  const { stdout } = await execute('/usr/libexec/PlistBuddy', ['-c', `Print:${key}`, path.join(appPath, 'Contents', 'Info.plist')])
  return stdout.trim()
}

async function waitForExit(pid: number): Promise<void> {
  for (let attempt = 0; attempt < 480; attempt++) {
    try {
      process.kill(pid, 0)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') return
      throw error
    }
    await delay(250)
  }
  throw new Error('旧应用未在更新安装前退出。')
}

function launch(appPath: string, launchArgs: string[], readyPath?: string): ChildProcess {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ASTRA_DESKTOP_UPDATE_READY_PATH
  if (readyPath) env.ASTRA_DESKTOP_UPDATE_READY_PATH = readyPath
  const child = spawn(path.join(appPath, 'Contents', 'MacOS', 'Astra Desktop'), launchArgs, {
    detached: true,
    stdio: 'ignore',
    env,
  })
  child.unref()
  return child
}

async function waitForReady(child: ChildProcess, readyPath: string, targetVersion: string): Promise<void> {
  for (let attempt = 0; attempt < 240; attempt++) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`新版在窗口就绪前退出（${child.exitCode ?? child.signalCode}）。`)
    }
    try {
      if (await readFile(readyPath, 'utf8') === `${child.pid}:${targetVersion}`) return
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    await delay(250)
  }
  throw new Error('新版未在 60 秒内完成启动。')
}

async function assertSafeArchive(archivePath: string): Promise<void> {
  const { stdout } = await execute('tar', ['-tf', archivePath])
  for (const rawEntry of stdout.split(/\r?\n/)) {
    const entry = rawEntry.trim().replace(/^\.\//, '').replace(/\/+$/, '')
    if (!entry || entry === appBundleName) continue
    if (path.isAbsolute(entry) || entry.split('/').includes('..') || !entry.startsWith(`${appBundleName}/`)) {
      throw new Error(`更新包包含不安全的文件路径：${rawEntry}`)
    }
  }
}

async function assertSafeSymlinks(rootPath: string): Promise<void> {
  async function walk(directory: string): Promise<void> {
    for (const entry of await readdir(directory)) {
      const entryPath = path.join(directory, entry)
      const details = await lstat(entryPath)
      if (details.isSymbolicLink()) {
        const target = await realpath(entryPath)
        if (target !== rootPath && !target.startsWith(`${rootPath}${path.sep}`)) {
          throw new Error(`更新包包含越界符号链接：${entryPath}`)
        }
      } else if (details.isDirectory()) {
        await walk(entryPath)
      }
    }
  }
  await walk(rootPath)
}

async function installAndRestart(): Promise<void> {
  const [appPath, previousPid, targetVersion, archivePath, expectedSha512, publisherCheck, failurePath, ...launchArgs] = process.argv.slice(2)
  const pid = Number(previousPid)
  if (!process.send || !appPath || !Number.isInteger(pid) || pid <= 0 || !targetVersion || !archivePath
    || !expectedSha512 || !failurePath || !['developer-id', 'preview', 'local-test'].includes(publisherCheck)) {
    throw new Error('更新安装参数无效。')
  }

  await access(path.dirname(appPath), constants.W_OK)
  const stagingRoot = await mkdtemp(path.join(path.dirname(appPath), '.astra-desktop-update-'))
  const extractedAppPath = path.join(stagingRoot, appBundleName)
  const backupPath = path.join(stagingRoot, 'previous.app')
  const readyPath = path.join(stagingRoot, 'ready')
  let committed = false
  let backedUp = false
  let oldExited = false
  let replaced = false
  let next: ChildProcess | undefined
  try {
    const digest = createHash('sha512')
    for await (const chunk of createReadStream(archivePath)) digest.update(chunk)
    if (digest.digest('base64') !== expectedSha512) throw new Error('更新包 SHA-512 校验失败。')
    await assertSafeArchive(archivePath)
    await execute('tar', ['-xf', archivePath, '-C', stagingRoot])
    const executable = path.join(extractedAppPath, 'Contents', 'MacOS', 'Astra Desktop')
    await access(executable, constants.X_OK)
    await assertSafeSymlinks(extractedAppPath)
    const verify = ['--verify', '--deep', '--strict']
    await execute('codesign', [...verify, extractedAppPath])
    if (publisherCheck === 'developer-id') {
      const developerId = 'anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'
      await execute('codesign', ['--verify', '--strict', '-R', `=${developerId}`, appPath])
      const { stderr } = await execute('codesign', ['-d', '-r-', appPath])
      const requirement = /^(?:# )?designated => (.+)$/m.exec(stderr)?.[1]
      if (!requirement) throw new Error('无法读取当前应用的发布者签名要求。')
      await execute('codesign', ['--verify', '--strict', '-R', `=(${developerId}) and (${requirement})`, extractedAppPath])
    } else if (publisherCheck === 'preview') {
      await execute('codesign', [...verify, appPath])
      for (const bundle of [appPath, extractedAppPath]) {
        const { stderr } = await execute('codesign', ['-dv', '--verbose=4', bundle], { env: { ...process.env, LC_ALL: 'C' } })
        if (!/^Signature=adhoc\s*$/m.test(stderr)) {
          throw new Error(`预览更新需要临时签名：${bundle}\n${stderr.trim()}`)
        }
      }
      const filename = path.basename(archivePath)
      const targetArch = /-(arm64|x64)\.zip$/.exec(filename)?.[1]
      const { stdout } = await execute('/usr/bin/file', ['-b', executable], { env: { ...process.env, LC_ALL: 'C' } })
      const actualArch = /^Mach-O 64-bit executable (arm64|x86_64)(?:\s|$)/.exec(stdout)?.[1]
      if (!targetArch || actualArch !== (targetArch === 'x64' ? 'x86_64' : targetArch)) {
        throw new Error(`更新包架构与附件名称不匹配：${filename}，实际 ${stdout.trim()}`)
      }
    }
    const currentIdentifier = await plistValue(appPath, 'CFBundleIdentifier')
    const nextIdentifier = await plistValue(extractedAppPath, 'CFBundleIdentifier')
    const nextVersion = await plistValue(extractedAppPath, 'CFBundleShortVersionString')
    if (nextIdentifier !== currentIdentifier || nextVersion !== targetVersion) {
      throw new Error(`更新包应用标识或版本不匹配（收到 ${nextIdentifier} ${nextVersion}）。`)
    }

    if (!process.connected) return
    committed = await new Promise<boolean>((resolve) => {
      process.once('message', (message) => resolve(message === 'commit'))
      process.once('disconnect', () => resolve(false))
      process.send?.('prepared')
    })
    if (!committed) return
    await waitForExit(pid)
    oldExited = true

    await rename(appPath, backupPath)
    backedUp = true
    await rename(extractedAppPath, appPath)
    replaced = true
    next = launch(appPath, launchArgs, readyPath)
    await once(next, 'spawn')
    await waitForReady(next, readyPath, targetVersion)
    backedUp = false
  } catch (error) {
    if (!committed) throw error
    let failure = error
    try {
      if (next?.pid && next.exitCode === null && next.signalCode === null) {
        const exited = once(next, 'exit')
        next.kill('SIGKILL')
        await exited
      }
      if (backedUp) {
        if (replaced) await rename(appPath, extractedAppPath)
        await rename(backupPath, appPath)
        backedUp = false
      }
    } catch (rollbackError) {
      failure = new AggregateError([error, rollbackError], `更新失败，恢复也失败。旧包保留在 ${backupPath}`)
    }
    const detail = inspect(failure, { depth: 6 })
    try {
      await writeFile(failurePath, detail, { mode: 0o600 })
    } catch (reportError) {
      failure = new AggregateError([failure, reportError], '无法保存更新诊断。')
    }
    if (!backedUp && oldExited) {
      try {
        await once(launch(appPath, launchArgs), 'spawn')
      } catch (launchError) {
        failure = new AggregateError([failure, launchError], '无法重新打开旧版本。')
      }
    }
    throw failure
  } finally {
    if (!backedUp) {
      try {
        await rm(stagingRoot, { recursive: true, force: true })
      } catch (error) {
        console.error('无法清理更新暂存目录：', error)
      }
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // For install and cleanup, app.asar is an ordinary file on disk.
  process.noAsar = true
  void installAndRestart().catch((error) => {
    console.error('Astra Desktop 更新失败：', error)
    if (process.connected) process.send?.({ error: error instanceof Error ? error.message : String(error), detail: inspect(error, { depth: 6 }) })
    process.exitCode = 1
  }).finally(() => {
    if (process.connected) process.disconnect?.()
  })
}
