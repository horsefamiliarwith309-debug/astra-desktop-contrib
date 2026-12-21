import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import type {
  AgentReviewCheckpoint,
  AgentReviewDiffExcerpt,
  AgentReviewFinding,
  AgentReviewRecord,
  AgentReviewScope,
  AgentReviewSeverity,
  AgentReviewStartInput,
} from '@shared/types'

const execute = promisify(execFile)
const MAX_DIFF_BYTES = 32 * 1024 * 1024
const MAX_OUTPUT_CHARS = 512_000
const MAX_EXCERPT_CHARS = 200_000
const REVIEW_TIMEOUT_MS = 30 * 60_000

export interface AgentReviewContext {
  workspacePath: string
  executable: string
  cliVersion: string
  owner?: string
  argsPrefix?: string[]
  environment?: Record<string, string>
}

interface RunningReview {
  child: ChildProcessWithoutNullStreams
  timeout: NodeJS.Timeout
}

function cleanTerminal(value: string): string {
  return value
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '')
    .replace(/\r/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
}

function appendOutput(current: string, chunk: string): string {
  const next = `${current}${chunk}`
  return next.length <= MAX_OUTPUT_CHARS ? next : `${next.slice(0, MAX_OUTPUT_CHARS)}\n[输出过长，已截断]`
}

export function agentReviewArgs(scope: AgentReviewScope): string[] {
  if (scope.kind === 'revision') {
    const target = typeof scope.target === 'string' ? scope.target.trim() : ''
    if (!target || target.length > 300 || target.includes('\0')) throw new Error('请输入有效且不超过 300 字符的 revision。')
    return ['review', 'rev', target]
  }
  return ['review', scope.kind]
}

function severity(value: string): AgentReviewSeverity {
  const prefix = value.slice(0, 100).toLowerCase().replace(/[*_`[\]():]/g, ' ')
  const has = (pattern: RegExp) => pattern.test(prefix)
  if (has(/(?:^|\s)(critical|p0|严重)(?:\s|$)/)) return 'critical'
  if (has(/(?:^|\s)(high|p1|高)(?:\s|$)/)) return 'high'
  if (has(/(?:^|\s)(medium|moderate|p2|中)(?:\s|$)/)) return 'medium'
  if (has(/(?:^|\s)(low|p3|低)(?:\s|$)/)) return 'low'
  if (has(/(?:^|\s)(info|informational|提示)(?:\s|$)/)) return 'info'
  return 'unrated'
}

const severityRank: Record<AgentReviewSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  unrated: 4,
  info: 5,
}

function findingLocation(value: string): { filePath?: string; line?: number } {
  const match = value.match(/(?:`|^|[\s(])((?:[A-Za-z0-9_@.-]+\/)+[A-Za-z0-9_@ .[\]()-]+\.[A-Za-z0-9]+|[A-Za-z0-9_@.-]+\.[A-Za-z0-9]+):(\d+)(?:-\d+)?(?:`|\b)/)
  if (!match) return {}
  return { filePath: match[1], line: Number(match[2]) }
}

export function parseAgentReviewOutput(rawOutput: string): {
  verdict: AgentReviewRecord['verdict']
  outcome: AgentReviewRecord['outcome']
  findings: AgentReviewFinding[]
} {
  const raw = cleanTerminal(rawOutput)
  const verdict = /\bVerdict\s*:\s*(?:\*\*)?\s*LGTM\b/i.test(raw)
    ? 'lgtm'
    : /\bVerdict\s*:\s*(?:\*\*)?\s*Needs changes\b/i.test(raw) ? 'needs_changes' : 'unavailable'
  const candidates: Array<{ text: string; order: number }> = []
  let current: { text: string; order: number } | undefined
  let order = 0
  for (const line of raw.split('\n')) {
    const bullet = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.+)$/)
    if (bullet) {
      if (/\bVerdict\s*:/i.test(bullet[1])) {
        current = undefined
        continue
      }
      current = { text: bullet[1].trim(), order: order++ }
      candidates.push(current)
    } else if (current && /^\s{2,}\S/.test(line) && !/\bVerdict\s*:/i.test(line)) {
      current.text = `${current.text}\n${line.trim()}`
    } else if (line.trim()) {
      current = undefined
    }
  }
  const findings = candidates
    .map((candidate, index) => ({
      id: `finding-${index + 1}`,
      severity: severity(candidate.text),
      reason: candidate.text,
      raw: candidate.text,
      ...findingLocation(candidate.text),
      state: 'open' as const,
      order: candidate.order,
    }))
    .sort((a, b) => severityRank[a.severity] - severityRank[b.severity] || a.order - b.order)
    .map(({ order: _order, ...finding }, index) => ({ ...finding, id: `finding-${index + 1}` }))
  return {
    verdict,
    outcome: findings.length > 0 ? 'findings' : verdict === 'lgtm' ? 'no_findings' : 'unstructured',
    findings,
  }
}

async function captureDiff(cwd: string, scope: AgentReviewScope): Promise<{ patch: string; resolvedRevision?: string }> {
  const target = scope.kind === 'revision' ? scope.target.trim() : 'HEAD'
  const revisionArgs = target.includes('..') ? ['rev-parse', target] : ['rev-parse', '--verify', target]
  const { stdout: revision } = await execute('git', ['-C', cwd, ...revisionArgs], {
    timeout: 15_000,
    maxBuffer: 1024 * 1024,
  })
  const diffArgs = scope.kind === 'working'
    ? ['diff', 'HEAD']
    : scope.kind === 'head'
      ? ['show', '--format=fuller', 'HEAD']
      : target.includes('..') ? ['diff', target] : ['show', '--format=fuller', target]
  const { stdout } = await execute('git', [
    '-C', cwd, ...diffArgs, '--no-ext-diff', '--no-textconv', '--no-color', '--unified=3', '--',
  ], { timeout: 30_000, maxBuffer: MAX_DIFF_BYTES, encoding: 'buffer' })
  if (stdout.length >= MAX_DIFF_BYTES) throw new Error('评审 Diff 超过 32 MiB，无法保存检查点。')
  return { patch: stdout.toString('utf8'), resolvedRevision: revision.trim() || undefined }
}

async function saveCheckpoint(
  root: string,
  reviewId: string,
  phase: 'before' | 'after',
  cwd: string,
  scope: AgentReviewScope,
): Promise<AgentReviewCheckpoint> {
  const captured = await captureDiff(cwd, scope)
  const directory = path.join(root, reviewId)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const patchPath = path.join(directory, `${phase}.patch`)
  await writeFile(patchPath, captured.patch, { encoding: 'utf8', mode: 0o600 })
  return {
    id: `${reviewId}:${phase}`,
    capturedAt: new Date().toISOString(),
    resolvedRevision: captured.resolvedRevision,
    patchPath,
    sha256: createHash('sha256').update(captured.patch).digest('hex'),
  }
}

export function extractAgentReviewDiff(
  source: string,
  filePath?: string,
  line?: number,
): AgentReviewDiffExcerpt {
  const truncate = (patch: string) => ({
    patch: patch.slice(0, MAX_EXCERPT_CHARS),
    filePath,
    line,
    lineFound: false,
    truncated: patch.length > MAX_EXCERPT_CHARS,
  })
  if (!filePath) return truncate(source)
  const lines = source.split('\n')
  const fileHeader = lines.findIndex((entry) => entry === `+++ b/${filePath}` || entry === `+++ "b/${filePath}"`)
  if (fileHeader < 0) return truncate(source)
  let start = fileHeader
  while (start > 0 && !lines[start].startsWith('diff --git ')) start -= 1
  let end = fileHeader + 1
  while (end < lines.length && !lines[end].startsWith('diff --git ')) end += 1
  const section = lines.slice(start, end)
  if (!line) return truncate(section.join('\n'))
  const headers: string[] = []
  let hunkStart = -1
  let newLine = 0
  let targetIndex: number | undefined
  for (let index = 0; index < section.length; index += 1) {
    const entry = section[index]
    if (hunkStart < 0) {
      headers.push(entry)
      const hunk = entry.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/)
      if (hunk) {
        hunkStart = index
        newLine = Number(hunk[1])
      }
      continue
    }
    if (entry.startsWith('@@')) {
      if (targetIndex !== undefined) break
      hunkStart = index
      newLine = Number(entry.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/)?.[1] || 0)
      continue
    }
    if (entry.startsWith('+') || entry.startsWith(' ') || entry === '') {
      if (newLine === line && targetIndex === undefined) targetIndex = index
      newLine += 1
    }
  }
  if (targetIndex === undefined) return truncate(section.join('\n'))
  let hunkEnd = hunkStart + 1
  while (hunkEnd < section.length && !section[hunkEnd].startsWith('@@')) hunkEnd += 1
  const excerpt = [...headers.filter((entry) => !entry.startsWith('@@')), ...section.slice(hunkStart, hunkEnd)]
  const headerCount = headers.filter((entry) => !entry.startsWith('@@')).length
  return {
    ...truncate(excerpt.join('\n')),
    lineFound: true,
    targetIndex: headerCount + targetIndex - hunkStart,
  }
}

export class AgentReviewService {
  private reviews: AgentReviewRecord[] = []
  private readonly running = new Map<string, RunningReview>()
  private readonly waiters = new Map<string, Array<() => void>>()

  constructor(
    private readonly root: string,
    private readonly persist: (reviews: AgentReviewRecord[]) => Promise<void>,
  ) {}

  async restore(records: AgentReviewRecord[]): Promise<void> {
    const now = new Date().toISOString()
    let recovered = false
    this.reviews = records.map((review) => {
      if (review.status !== 'running') return review
      recovered = true
      return {
        ...review,
        status: 'failed' as const,
        outcome: 'failed' as const,
        verdict: 'unavailable' as const,
        error: 'Astra Desktop 重启后无法确认原 CLI 评审结果；请重新评审。',
        completedAt: now,
        cancelRequested: false,
      }
    })
    if (recovered) await this.persist(this.snapshot())
  }

  snapshot(): AgentReviewRecord[] {
    return this.reviews.map((review) => ({ ...review, findings: review.findings.map((finding) => ({ ...finding })) }))
  }

  get(id: string): AgentReviewRecord {
    const review = this.reviews.find((item) => item.id === id)
    if (!review) throw new Error('评审记录不存在或已移除。')
    return review
  }

  whenSettled(id: string): Promise<void> {
    if (this.get(id).status !== 'running') return Promise.resolve()
    return new Promise((resolve) => {
      const waiters = this.waiters.get(id) || []
      waiters.push(resolve)
      this.waiters.set(id, waiters)
    })
  }

  private settle(id: string): void {
    for (const resolve of this.waiters.get(id) || []) resolve()
    this.waiters.delete(id)
  }

  private async changed(): Promise<void> {
    await this.persist(this.snapshot())
  }

  async start(input: AgentReviewStartInput, context: AgentReviewContext): Promise<AgentReviewRecord> {
    if (!context.executable) throw new Error('尚未检测到 Astra CLI。')
    if (this.reviews.some((review) => review.workspaceId === input.workspaceId && review.status === 'running')) {
      throw new Error('当前工作区已有评审在运行，请等待完成或先取消。')
    }
    const args = agentReviewArgs(input.scope)
    let parent: AgentReviewRecord | undefined
    let finding: AgentReviewFinding | undefined
    if (input.parentReviewId || input.findingId) {
      if (!input.parentReviewId || !input.findingId) throw new Error('复验必须关联原评审和发现项。')
      parent = this.get(input.parentReviewId)
      if (parent.workspaceId !== input.workspaceId) throw new Error('不能跨工作区复验发现项。')
      finding = parent.findings.find((item) => item.id === input.findingId)
      if (!finding) throw new Error('原发现项不存在。')
    }
    const id = randomUUID()
    const startedAt = new Date().toISOString()
    const before = await saveCheckpoint(this.root, id, 'before', context.workspacePath, input.scope)
    const review: AgentReviewRecord = {
      id,
      workspaceId: input.workspaceId,
      workId: input.workId || parent?.workId,
      owner: context.owner,
      parentReviewId: parent?.id,
      findingId: finding?.id,
      kind: parent ? 'reverification' : 'initial',
      cliVersion: context.cliVersion,
      command: [context.executable, ...(context.argsPrefix || []), ...args],
      scope: input.scope,
      status: 'running',
      outcome: 'pending',
      verdict: 'unavailable',
      findings: [],
      rawOutput: '',
      startedAt,
      before,
    }
    this.reviews.push(review)
    this.workspacePaths.set(input.workspaceId, context.workspacePath)
    await this.changed()
    const child = spawn(context.executable, [...(context.argsPrefix || []), ...args], {
      cwd: context.workspacePath,
      env: { ...process.env, ...context.environment, NO_COLOR: '1', TERM: 'dumb' },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    child.stdin.end()
    let stdout = ''
    let stderr = ''
    let timedOut = false
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => { stdout = appendOutput(stdout, chunk) })
    child.stderr.on('data', (chunk: string) => { stderr = appendOutput(stderr, chunk) })
    child.on('error', (error) => { stderr = appendOutput(stderr, `\n${error.message}`) })
    const timeout = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
      setTimeout(() => child.kill('SIGKILL'), 2_000).unref()
    }, REVIEW_TIMEOUT_MS)
    timeout.unref()
    this.running.set(id, { child, timeout })
    child.once('close', (code, signal) => {
      void this.finish(id, code, signal, () => `${stdout}${stderr ? `\n${stderr}` : ''}`, timedOut).catch(async (error) => {
        review.status = 'failed'
        review.outcome = 'failed'
        review.error = error instanceof Error ? error.message : String(error)
        review.completedAt = new Date().toISOString()
        this.running.delete(id)
        clearTimeout(timeout)
        await this.changed()
        this.settle(id)
      })
    })
    return { ...review }
  }

  private async finish(
    id: string,
    code: number | null,
    signal: NodeJS.Signals | null,
    output: () => string,
    timedOut: boolean,
  ): Promise<void> {
    const review = this.get(id)
    const running = this.running.get(id)
    if (running) clearTimeout(running.timeout)
    this.running.delete(id)
    review.rawOutput = cleanTerminal(output())
    const workspacePath = await this.workspacePath(review.workspaceId)
    let after: AgentReviewCheckpoint | undefined
    let checkpointError = ''
    try {
      after = await saveCheckpoint(this.root, id, 'after', workspacePath, review.scope)
      review.after = after
    } catch (error) {
      checkpointError = error instanceof Error ? error.message : String(error)
    }
    review.completedAt = new Date().toISOString()
    if (review.cancelRequested) {
      review.status = 'cancelled'
      review.outcome = 'cancelled'
      review.error = '用户取消了评审；部分输出不构成评审结论。'
      review.findings = []
    } else if (timedOut) {
      review.status = 'failed'
      review.outcome = 'failed'
      review.error = '评审超过 30 分钟，已终止 CLI。'
      review.findings = []
    } else if (code !== 0) {
      review.status = 'failed'
      review.outcome = 'failed'
      review.error = `astra review 未完成（${code === null ? signal || '未知信号' : `退出码 ${code}`}）。${checkpointError ? ` ${checkpointError}` : ''}`
      review.findings = []
    } else if (checkpointError) {
      review.status = 'failed'
      review.outcome = 'failed'
      review.error = `CLI 已结束，但无法保存复验 Diff 检查点：${checkpointError}`
      review.findings = []
    } else {
      const parsed = parseAgentReviewOutput(review.rawOutput)
      review.status = 'completed'
      review.outcome = parsed.outcome
      review.verdict = parsed.verdict
      review.findings = parsed.findings
      review.error = undefined
    }
    if (review.parentReviewId && review.findingId) {
      const parent = this.reviews.find((item) => item.id === review.parentReviewId)
      const original = parent?.findings.find((item) => item.id === review.findingId)
      if (parent && original) {
        original.state = review.status === 'completed' ? 'rechecked' : parent ? original.state : 'open'
        original.verification = {
          reviewId: review.id,
          outcome: review.outcome,
          completedAt: review.completedAt,
        }
      }
    }
    await this.changed()
    this.settle(id)
  }

  private workspacePaths = new Map<string, string>()

  private async workspacePath(workspaceId: string): Promise<string> {
    const workspacePath = this.workspacePaths.get(workspaceId)
    if (!workspacePath) throw new Error('无法确定评审工作区，无法保存完成后 Diff。')
    return workspacePath
  }

  dispose(): void {
    for (const { child, timeout } of this.running.values()) {
      clearTimeout(timeout)
      child.kill('SIGTERM')
    }
    this.running.clear()
  }

  async cancel(id: string): Promise<AgentReviewRecord> {
    const review = this.get(id)
    if (review.status !== 'running') return { ...review }
    review.cancelRequested = true
    await this.changed()
    const running = this.running.get(id)
    running?.child.kill('SIGTERM')
    if (running) setTimeout(() => running.child.kill('SIGKILL'), 2_000).unref()
    return { ...review }
  }

  async accept(id: string): Promise<AgentReviewRecord> {
    const review = this.get(id)
    if (review.status !== 'completed') throw new Error('只有实际完成的 Agent 评审才能由人工接受。')
    if (!review.acceptedAt) {
      review.acceptedAt = new Date().toISOString()
      await this.changed()
    }
    return { ...review }
  }

  async markFindingDispatched(
    id: string,
    findingId: string,
    dispatch: { conversationId: string; prompt: string },
  ): Promise<AgentReviewRecord> {
    const review = this.get(id)
    if (review.status !== 'completed') throw new Error('评审尚未完成，不能派发发现项。')
    const finding = review.findings.find((item) => item.id === findingId)
    if (!finding) throw new Error('发现项不存在。')
    if (!dispatch.conversationId.trim() || !dispatch.prompt.trim()) throw new Error('修复会话和指令不能为空。')
    finding.state = 'dispatched'
    finding.dispatch = {
      conversationId: dispatch.conversationId,
      prompt: dispatch.prompt.slice(0, 12_000),
      dispatchedAt: new Date().toISOString(),
    }
    await this.changed()
    return { ...review }
  }

  async readDiff(id: string, findingId?: string, phase: 'before' | 'after' = 'before'): Promise<AgentReviewDiffExcerpt> {
    const review = this.get(id)
    const checkpoint = phase === 'after' ? review.after : review.before
    if (!checkpoint) throw new Error('该阶段的 Diff 检查点不存在。')
    const finding = findingId ? review.findings.find((item) => item.id === findingId) : undefined
    if (findingId && !finding) throw new Error('发现项不存在。')
    const patch = await readFile(checkpoint.patchPath, 'utf8').catch((error) => {
      throw new Error('无法读取评审 Diff 检查点。', { cause: error })
    })
    return extractAgentReviewDiff(patch, finding?.filePath, finding?.line)
  }
}
