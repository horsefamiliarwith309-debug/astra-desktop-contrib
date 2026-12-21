import { productText, ui } from '@shared/ui-language'
import { useMemo, useState } from 'react'
import { App as AntApp, Alert, Button, Descriptions, Drawer, Empty, Input, Select, Spin, Tag } from 'antd'
import {
  ArrowLeftOutlined,
  CheckOutlined,
  CodeOutlined,
  PlayCircleOutlined,
  ReloadOutlined,
  SendOutlined,
  StopOutlined,
} from '@ant-design/icons'
import type {
  AgentReviewDiffExcerpt,
  AgentReviewFinding,
  AgentReviewRecord,
  AgentReviewScope,
  AgentReviewSeverity,
  AgentReviewStatus,
  DesktopSnapshot,
} from '@shared/types'

const statusLabels: Record<AgentReviewStatus, string> = {
  get running() { return ui('Agent 评审中') },
  get completed() { return ui('Agent 已完成') },
  get failed() { return ui('评审失败') },
  get cancelled() { return ui('已取消') },
}

const statusColors: Record<AgentReviewStatus, string> = {
  running: 'processing', completed: 'blue', failed: 'error', cancelled: 'warning',
}

const severityLabels: Record<AgentReviewSeverity, string> = {
  get critical() { return ui('严重') },
  get high() { return ui('高') },
  get medium() { return ui('中') },
  get low() { return ui('低') },
  get info() { return ui('提示') },
  get unrated() { return ui('未分级') },
}

const severityColors: Record<AgentReviewSeverity, string> = {
  critical: 'magenta', high: 'red', medium: 'orange', low: 'gold', info: 'blue', unrated: 'default',
}

function scopeText(scope: AgentReviewScope): string {
  if (scope.kind === 'revision') return `rev ${scope.target}`
  return scope.kind === 'head' ? 'HEAD' : ui('工作区')
}

function time(value?: string): string {
  return value ? new Date(value).toLocaleString() : '—'
}

function outcomeAlert(review: AgentReviewRecord) {
  if (review.status === 'running') return <Alert type="info" showIcon title={ui('正在执行真实 astra review；完成前没有评审结论。')} />
  if (review.status === 'failed') return <Alert type="error" showIcon title={ui('Review 失败，不代表评审通过')} description={productText(review.error || ui('CLI 未完成评审。'))} />
  if (review.status === 'cancelled') return <Alert type="warning" showIcon title={ui('Review 已取消，不代表评审通过')} description={review.error} />
  if (review.outcome === 'no_findings') return <Alert type="info" showIcon title={ui('Agent 已完成 · 无发现（不是人工通过）')} description={ui(`实际评审范围：${scopeText(review.scope)}；已保存原始输出和 Diff 检查点。`)} />
  if (review.outcome === 'findings') return <Alert type="warning" showIcon title={ui`Agent 已完成 · ${review.findings.length} 项发现`} description={ui('发现按严重度排序；请逐项定位、修复和复验。')} />
  return <Alert type="warning" showIcon title={ui('Agent 已结束，但输出无法形成结构化结论')} description={ui('请查看原始输出；这不是“无发现”，也不会自动视为通过。')} />
}

export function AgentReviewCenter({
  snapshot,
  onBack,
  onRefreshSnapshot,
  onOpenConversation,
}: {
  snapshot: DesktopSnapshot
  onBack: () => void
  onRefreshSnapshot: () => Promise<unknown>
  onOpenConversation: (id: string) => void
}) {
  const { modal } = AntApp.useApp()
  const reviews = useMemo(() => (snapshot.reviews || []).slice().sort((a, b) => b.startedAt.localeCompare(a.startedAt)), [snapshot.reviews])
  const [workspaceFilter, setWorkspaceFilter] = useState(snapshot.settings.activeWorkspaceId || 'all')
  const [selectedId, setSelectedId] = useState('')
  const [scopeKind, setScopeKind] = useState<AgentReviewScope['kind']>('working')
  const [revision, setRevision] = useState('HEAD~1')
  const [workId, setWorkId] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [diff, setDiff] = useState<{ title: string; loading: boolean; excerpt?: AgentReviewDiffExcerpt; error?: string } | null>(null)
  const visible = reviews.filter((review) => workspaceFilter === 'all' || review.workspaceId === workspaceFilter)
  const selected = visible.find((review) => review.id === selectedId) || visible[0] || null
  const workspaceId = workspaceFilter === 'all' ? snapshot.settings.activeWorkspaceId : workspaceFilter
  const workspaceName = (id: string) => snapshot.workspaces.find((workspace) => workspace.id === id)?.name || ui('已移除工作区')
  const availableWorks = (snapshot.works || []).filter((work) => work.workspaceId === workspaceId)

  const run = async (key: string, action: () => Promise<void>) => {
    if (busy) return
    setBusy(key)
    setError('')
    try {
      await action()
      await onRefreshSnapshot()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy('')
    }
  }

  const start = (parent?: AgentReviewRecord, finding?: AgentReviewFinding) => run('start', async () => {
    const targetWorkspaceId = parent?.workspaceId || workspaceId
    if (!targetWorkspaceId) throw new Error(ui('请先选择工作区。'))
    const scope: AgentReviewScope = scopeKind === 'revision' ? { kind: 'revision', target: revision.trim() } : { kind: scopeKind }
    const review = await window.astraDesktop.startAgentReview({
      workspaceId: targetWorkspaceId,
      workId: parent?.workId || workId || undefined,
      scope,
      parentReviewId: parent?.id,
      findingId: finding?.id,
    }, snapshot.authRevision)
    setWorkspaceFilter(review.workspaceId)
    setSelectedId(review.id)
  })

  const dispatch = (review: AgentReviewRecord, finding: AgentReviewFinding) => run(`dispatch:${finding.id}`, async () => {
    const prompt = [
      ui('请修复以下来自 Agent Review 的问题，并运行与改动相关的必要测试；不要只给修改建议。'),
      `${ui('严重度')}：${severityLabels[finding.severity]}`,
      `${ui('位置')}：${finding.filePath || ui('CLI 未提供文件')}${finding.line ? `:${finding.line}` : ''}`,
      `${ui('具体理由')}：${finding.reason}`,
      `${ui('原评审')}：${review.id} / ${finding.id}`,
      ui('完成后说明实际修改和已运行的验证。修复不会自动被视为通过，我会对新 Diff 复验。'),
    ].join('\n')
    await window.astraDesktop.activateWorkspace(review.workspaceId)
    const conversation = await window.astraDesktop.newConversation()
    if (conversation.workspaceId !== review.workspaceId) throw new Error(ui('工作区已切换，未派发修复。'))
    const result = await window.astraDesktop.sendMessage(prompt, [], {
      workspaceId: review.workspaceId,
      conversationId: conversation.id,
    }, undefined, snapshot.authRevision)
    if (!result.ok) throw new Error(result.error)
    await window.astraDesktop.markAgentReviewFindingDispatched(review.id, finding.id, { conversationId: conversation.id, prompt })
  })

  const openDiff = (review: AgentReviewRecord, finding: AgentReviewFinding | undefined, phase: 'before' | 'after') => {
    const title = finding ? `${finding.filePath || ui('发现项')}${finding.line ? `:${finding.line}` : ''}` : `${scopeText(review.scope)} · ${phase === 'before' ? ui('评审前') : ui('完成后')}`
    setDiff({ title, loading: true })
    void window.astraDesktop.readAgentReviewDiff(review.id, finding?.id, phase)
      .then((excerpt) => setDiff({ title, loading: false, excerpt }))
      .catch((cause: unknown) => setDiff({ title, loading: false, error: cause instanceof Error ? cause.message : String(cause) }))
  }

  const accept = (review: AgentReviewRecord) => {
    modal.confirm({
      title: ui('人工接受这次 Agent Review？'),
      content: ui('这仅记录你的交付判断。它不会替代用户明确要求的测试，也不会自动完成关联 Work。'),
      okText: ui('确认人工接受'),
      cancelText: ui('取消'),
      onOk: () => run(`accept:${review.id}`, async () => { await window.astraDesktop.acceptAgentReview(review.id) }),
    })
  }

  return (
    <div className="agent-review-view">
      <header className="main-header import-header">
        <div className="header-title">
          <Button type="text" icon={<ArrowLeftOutlined />} aria-label={ui('返回聊天')} onClick={onBack} />
          <div><h1>Agent Review</h1><div className="header-subtitle">{ui('真实 CLI 评审 · 发现定位 · 修复复验 · Work 验收证据')}</div></div>
        </div>
        <div className="header-actions">
          <Select
            className="agent-review-workspace-filter"
            aria-label={ui('筛选 Review 工作区')} value={workspaceFilter} onChange={(value) => { setWorkspaceFilter(value); setSelectedId('') }}
            options={[{ value: 'all', label: ui('全部工作区') }, ...snapshot.workspaces.map((workspace) => ({ value: workspace.id, label: workspace.name }))]}
          />
          <Button type="primary" icon={<PlayCircleOutlined />} loading={busy === 'start'} disabled={!workspaceId || snapshot.auth.state !== 'signed_in' && snapshot.auth.state !== 'not_configured'} onClick={() => void start()}>{ui('启动评审')}</Button>
        </div>
      </header>
      <div className="agent-review-scroll">
        <div className="agent-review-content">
          <Alert type="info" showIcon title={ui('仅查看 Diff、失败、取消或无发现都不会显示为“评审通过”')} description={ui('Agent 结论与人工接受分开记录；Review 证据不能替代测试和人工交付决定。')} />
          {error && <Alert type="error" showIcon title={ui('Review 操作失败')} description={productText(error)} />}
          <section className="agent-review-launcher" aria-label={ui('新建 Agent Review')}>
            <div className="agent-review-scope">
              <label htmlFor="agent-review-scope">{ui('评审范围')}</label>
              <Select id="agent-review-scope" value={scopeKind} onChange={setScopeKind} options={[
                { value: 'head', label: ui('HEAD 提交') },
                { value: 'working', label: ui('工作区改动') },
                { value: 'revision', label: ui('指定 revision') },
              ]} />
              {scopeKind === 'revision' && <Input aria-label={ui('Review revision')} value={revision} onChange={(event) => setRevision(event.target.value)} placeholder="HEAD~2 / main..HEAD / commit" maxLength={300} />}
              <Select
                aria-label={ui('关联 Work（可选）')} value={workId} onChange={setWorkId}
                options={[{ value: '', label: ui('不关联 Work') }, ...availableWorks.map((work) => ({ value: work.id, label: work.goal }))]}
              />
              <small>{ui(`将在 ${workspaceName(workspaceId)} 中执行 astra review；启动和结束时分别保存 Diff。`)}</small>
            </div>
          </section>
          {visible.length === 0 ? (
            <Empty description={ui('尚无 Review 记录。请选择范围并启动真实 CLI 评审。')} />
          ) : (
            <div className="agent-review-layout">
              <aside className="agent-review-history" aria-label={ui('Review 历史')}>
                {visible.map((review) => (
                  <button type="button" key={review.id} className={selected?.id === review.id ? 'active' : ''} onClick={() => setSelectedId(review.id)}>
                    <span><strong>{scopeText(review.scope)}</strong><Tag color={statusColors[review.status]}>{statusLabels[review.status]}</Tag></span>
                    <small>{workspaceName(review.workspaceId)} · {time(review.startedAt)}</small>
                    <small>{review.kind === 'reverification' ? ui('复验') : ui('首次评审')} · {review.status === 'completed' ? review.outcome === 'findings' ? ui`${review.findings.length} 项发现` : review.outcome === 'no_findings' ? ui('无发现') : ui('输出待解读') : statusLabels[review.status]}{review.acceptedAt ? ` · ${ui('人工已接受')}` : ''}</small>
                  </button>
                ))}
              </aside>
              {selected && (
                <article className="agent-review-detail" data-review-id={selected.id}>
                  <header className="agent-review-detail-header">
                    <div><span>{selected.kind === 'reverification' ? ui('修复后复验') : ui('独立 Agent Review')}</span><h2>{scopeText(selected.scope)}</h2></div>
                    <Tag color={statusColors[selected.status]}>{statusLabels[selected.status]}</Tag>
                  </header>
                  {outcomeAlert(selected)}
                  {selected.acceptedAt && <Alert type="success" showIcon title={ui('人工已接受')} description={ui`接受时间：${time(selected.acceptedAt)}。测试和最终交付决定仍需独立确认。`} />}
                  <div className="agent-review-actions">
                    {selected.status === 'running' && <Button danger icon={<StopOutlined />} loading={busy === `cancel:${selected.id}`} onClick={() => void run(`cancel:${selected.id}`, async () => { await window.astraDesktop.cancelAgentReview(selected.id) })}>{ui('取消评审')}</Button>}
                    {selected.status === 'completed' && !selected.acceptedAt && <Button icon={<CheckOutlined />} onClick={() => accept(selected)}>{ui('人工接受')}</Button>}
                    <Button icon={<CodeOutlined />} onClick={() => openDiff(selected, undefined, 'before')}>{ui('评审前 Diff')}</Button>
                    {selected.after && <Button icon={<ReloadOutlined />} onClick={() => openDiff(selected, undefined, 'after')}>{ui('完成后 Diff')}</Button>}
                  </div>
                  <Descriptions
                    className="agent-review-descriptions" size="small" column={1}
                    items={[
                      { key: 'scope', label: ui('实际范围'), children: scopeText(selected.scope) },
                      { key: 'revision', label: ui('解析后的 revision'), children: selected.before.resolvedRevision || '—' },
                      { key: 'cli', label: 'Astra CLI', children: selected.cliVersion || '—' },
                      { key: 'workspace', label: ui('工作区'), children: workspaceName(selected.workspaceId) },
                      { key: 'work', label: 'Work', children: selected.workId || ui('未关联') },
                      { key: 'parent', label: ui('原评审 / 发现'), children: selected.parentReviewId ? `${selected.parentReviewId} / ${selected.findingId}` : '—' },
                      { key: 'started', label: ui('开始时间'), children: time(selected.startedAt) },
                      { key: 'completed', label: ui('完成时间'), children: time(selected.completedAt) },
                      { key: 'command', label: ui('真实命令'), children: <code>{selected.command.join(' ')}</code> },
                    ]}
                  />
                  <section className="agent-review-findings">
                    <div className="agent-review-section-heading"><h3>{ui('结构化发现')}</h3><span>{selected.findings.length}</span></div>
                    {selected.findings.length === 0 ? <p className="agent-review-muted">{selected.status === 'completed' ? ui('没有可展示的发现项；请结合实际范围和原始输出判断。') : ui('失败、取消或运行中的评审不提供发现结论。')}</p> : (
                      <ul>
                        {selected.findings.map((finding) => (
                          <li key={finding.id} data-finding-id={finding.id}>
                            <div className="agent-review-finding-heading">
                              <Tag color={severityColors[finding.severity]}>{severityLabels[finding.severity]}</Tag>
                              <Button type="link" disabled={!finding.filePath} onClick={() => openDiff(selected, finding, 'before')}>
                                {finding.filePath ? `${finding.filePath}${finding.line ? `:${finding.line}` : ''}` : ui('CLI 未提供位置')}
                              </Button>
                              <Tag>{finding.state === 'open' ? ui('待处理') : finding.state === 'dispatched' ? ui('已派发修复') : ui('已复验')}</Tag>
                            </div>
                            <pre>{finding.reason}</pre>
                            {finding.verification && <p className="agent-review-verification">{ui('最近复验')}：<Button type="link" onClick={() => setSelectedId(finding.verification!.reviewId)}>{finding.verification.reviewId}</Button> · {finding.verification.outcome}</p>}
                            <div className="agent-review-finding-actions">
                              <Button size="small" icon={<SendOutlined />} loading={busy === `dispatch:${finding.id}`} disabled={finding.state === 'dispatched'} onClick={() => void dispatch(selected, finding)}>{finding.dispatch ? ui('已派发') : ui('派发修复')}</Button>
                              {finding.dispatch && <Button size="small" onClick={() => onOpenConversation(finding.dispatch!.conversationId)}>{ui('打开修复会话')}</Button>}
                              <Button size="small" icon={<ReloadOutlined />} disabled={selected.status !== 'completed'} onClick={() => void start(selected, finding)}>{ui('按所选范围复验新 Diff')}</Button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                  <details className="agent-review-raw">
                    <summary>{ui('原始 CLI 输出与诊断')}</summary>
                    <pre>{selected.rawOutput || ui('尚无输出。')}</pre>
                  </details>
                </article>
              )}
            </div>
          )}
        </div>
      </div>
      <Drawer title={diff?.title} open={Boolean(diff)} onClose={() => setDiff(null)} size="min(820px, 100vw)" className="agent-review-diff-drawer">
        {diff?.loading && <Spin />}
        {diff?.error && <Alert type="error" showIcon description={productText(diff.error)} />}
        {diff?.excerpt && (
          <>
            {!diff.excerpt.lineFound && diff.excerpt.filePath && <Alert type="info" showIcon title={ui('未找到精确行，已显示对应文件或 Diff 范围。')} />}
            {diff.excerpt.truncated && <Alert type="warning" showIcon title={ui('Diff 过大，仅显示截断片段。')} />}
            <pre className="agent-review-diff">{diff.excerpt.patch.split('\n').map((line, index) => <span key={index} className={index === diff.excerpt?.targetIndex ? 'target-line' : ''}>{line}{'\n'}</span>)}</pre>
          </>
        )}
      </Drawer>
    </div>
  )
}
