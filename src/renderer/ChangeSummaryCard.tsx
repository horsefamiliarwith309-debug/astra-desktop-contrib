import { productText, ui } from '@shared/ui-language'
import { useEffect, useState } from 'react'
import { Alert, Button, Drawer, Pagination, Spin } from 'antd'
import { CheckCircleFilled, CodeOutlined, DownOutlined, RightOutlined } from '@ant-design/icons'
import type { WorkspaceChangeSet, WorkspaceReviewFile, WorkspaceReviewPage } from '@shared/types'
import { DiffCommentEditor } from './DiffCommentEditor'

function actionErrorMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  const separator = ': Error: '
  const index = text.lastIndexOf(separator)
  return index >= 0 ? text.slice(index + separator.length) : text
}

const fileUnavailableLabels: Record<NonNullable<WorkspaceReviewFile['unavailable']>, string> = {
  binary: '二进制文件无法显示文本 Diff。',
  encoding: 'Diff 包含非 UTF-8 内容。',
  'file-limit': '单文件 Diff 超过 16 MiB。',
  'snapshot-limit': '该快照的 Diff 已达到 128 MiB 保存上限。',
  unreadable: '无法保存该文件的 Diff。',
}

function FileReview({ conversationId, changeSet, onDraft }: { conversationId: string; changeSet: WorkspaceChangeSet; onDraft?: (text: string) => void }) {
  const [filePage, setFilePage] = useState(1)
  const [file, setFile] = useState<WorkspaceReviewFile | null>(null)
  const [chunk, setChunk] = useState(1)
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{
    request: string; list?: WorkspaceReviewPage; patch?: string; error?: string;
  }>()
  const fileIndex = file?.index
  const request = JSON.stringify([conversationId, changeSet.messageId, fileIndex, filePage, chunk, attempt])
  const current = result?.request === request ? result : undefined

  useEffect(() => {
    let active = true
    const { messageId } = changeSet
    const read = fileIndex === undefined
      ? window.astraDesktop.listConversationChangeFiles(conversationId, messageId, filePage).then((list) => ({ list }))
      : window.astraDesktop.readConversationChangeChunk(conversationId, messageId, fileIndex, chunk).then((patch) => ({ patch }))
    void read.then(
      (value) => { if (active) setResult({ request, ...value }) },
      (error: unknown) => { if (active) setResult({ request, error: actionErrorMessage(error) }) },
    )
    return () => { active = false }
  }, [attempt, changeSet.messageId, chunk, conversationId, fileIndex, filePage, request])

  const unavailable = changeSet.fileReview?.unavailable ?? 0
  return (
    <div className="change-file-review">
      <p className="change-review-version">{ui("此处显示任务结束时保存的 Diff 快照。")}</p>
      {file ? (
        <div className="change-file-review-toolbar">
          <Button onClick={() => { setFile(null); setChunk(1) }}>{ui("返回文件列表")}</Button>
          <strong title={file.path}>{file.path}</strong>
          {file.chunks > 1 && (
            <Pagination
              aria-label={ui("Diff 分段")} simple current={chunk} pageSize={1}
              total={file.chunks} showSizeChanger={false} onChange={setChunk}
            />
          )}
        </div>
      ) : (
        <p className="change-file-review-count">{ui`共 ${changeSet.fileCount} 个文件，${unavailable} 个无法显示文本 Diff`}</p>
      )}
      {!current && <div className="change-file-review-loading" role="status"><Spin size="small" />{ui("正在加载")}</div>}
      {current?.error && (
        <Alert type="error" showIcon title={productText(current.error)} action={
          <Button onClick={() => setAttempt((value) => value + 1)}>{ui("重试")}</Button>
        } />
      )}
      {current?.list && (
        <>
          <ul className="change-file-review-list" aria-label={ui("改动文件列表")}>
            {current.list.files.map((entry) => (
              <li key={entry.index}>
                <div>
                  {entry.unavailable ? (
                    <span className="change-file-review-path">{entry.path}</span>
                  ) : (
                    <Button
                      className="change-file-review-file" type="link" title={entry.path}
                      onClick={() => { setFile(entry); setChunk(1) }}
                    >{entry.path}</Button>
                  )}
                  {entry.previousPath && <p>{ui`原路径 ${entry.previousPath}`}</p>}
                  {entry.unavailable && <p>{ui(fileUnavailableLabels[entry.unavailable])}</p>}
                </div>
                <span className="change-summary-file-stats">
                  <span className="change-summary-additions">+{entry.additions}</span>
                  <span className="change-summary-deletions">−{entry.deletions}</span>
                </span>
              </li>
            ))}
          </ul>
          <Pagination
            aria-label={ui("文件分页")} simple current={filePage} total={current.list.total}
            pageSize={current.list.pageSize} showSizeChanger={false} hideOnSinglePage onChange={setFilePage}
          />
        </>
      )}
      {current?.patch !== undefined && (
        <DiffCommentEditor key={request} patch={current.patch} path={file?.path} sourceMessageId={changeSet.messageId} onDraft={onDraft} />
      )}
    </div>
  )
}

export function ChangeSummaryCard({
  conversationId,
  changeSet,
  onCommentDraft,
}: {
  conversationId: string
  changeSet: WorkspaceChangeSet
  onCommentDraft?: (text: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [patch, setPatch] = useState('')
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const visibleFiles = expanded ? changeSet.files : changeSet.files.slice(0, 3)
  const hiddenCount = Math.max(0, changeSet.files.length - 3)
  const unavailable = Boolean(changeSet.unavailableReason)
  const remainingFiles = Math.max(0, changeSet.fileCount - changeSet.files.length)

  const review = async () => {
    setActionError('')
    if (changeSet.fileReview) {
      setReviewOpen(true)
      return
    }
    setBusy(true)
    try {
      const result = await window.astraDesktop.reviewConversationChanges(conversationId, changeSet.messageId)
      setPatch(result.patch)
      setReviewOpen(true)
    } catch (error) {
      setActionError(actionErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const draft = onCommentDraft && ((text: string) => {
    onCommentDraft(text)
    setReviewOpen(false)
  })
  return (
    <section className={`change-summary-card${changeSet.undoneAt ? ' is-undone' : ''}`} aria-label={ui("任务期间的工作区变化")}>
      <div className="change-summary-main">
        <div className="change-summary-icon">{changeSet.undoneAt ? <CheckCircleFilled /> : <CodeOutlined />}</div>
        <div className="change-summary-copy">
          <strong>{changeSet.undoneAt ? ui("历史记录已撤销") : ui`任务期间有 ${changeSet.fileCount} 个文件变化`}</strong>
          <div className="change-summary-stats">
            <span className="change-summary-additions">+{changeSet.additions}</span>
            <span className="change-summary-deletions">−{changeSet.deletions}</span>
          </div>
        </div>
        <div className="change-summary-actions">
          <Button type="primary" size="small" loading={busy} disabled={unavailable} onClick={() => void review()}>{ui("审阅")}</Button>
        </div>
      </div>
      {unavailable && <div className="change-summary-warning" role="status">{changeSet.unavailableReason}</div>}
      {actionError && <div className="change-summary-warning" role="alert">{actionError}</div>}
      {changeSet.files.length > 0 && (
        <div className="change-summary-files" aria-label={ui("改动文件列表")}>
          {visibleFiles.map((file) => (
            <div className="change-summary-file" key={`${file.status}:${file.previousPath || ''}:${file.path}`} title={file.path}>
              <span className="change-summary-path">{file.path}</span>
              <span className="change-summary-file-stats">
                <span className="change-summary-additions">+{file.additions}</span>
                <span className="change-summary-deletions">−{file.deletions}</span>
              </span>
            </div>
          ))}
          {hiddenCount > 0 && (
            <button type="button" className="change-summary-more" onClick={() => setExpanded((current) => !current)} aria-expanded={expanded}>
              {expanded ? <RightOutlined /> : <DownOutlined />}
              {expanded ? ui("收起文件列表") : ui`再显示 ${hiddenCount} 个文件`}
            </button>
          )}
          {expanded && remainingFiles > 0 && (
            <p className="change-summary-remaining">{changeSet.fileReview
              ? ui`另有 ${remainingFiles} 个文件，可在审阅中查看。`
              : ui`此历史快照未列出其余 ${remainingFiles} 个文件。`}</p>
          )}
        </div>
      )}
      <div className="change-summary-footer">{ui("包含任务运行期间工作区内的全部变化。")}</div>
      <Drawer title={ui("审阅改动")} open={reviewOpen} onClose={() => setReviewOpen(false)} size="min(720px, 100vw)" className="change-review-drawer" styles={{ body: { padding: 16 } }}>
        {changeSet.fileReview ? (
          reviewOpen && <FileReview conversationId={conversationId} changeSet={changeSet} onDraft={draft} />
        ) : (
          reviewOpen && <DiffCommentEditor patch={patch} sourceMessageId={changeSet.messageId} onDraft={draft} />
        )}
      </Drawer>
    </section>
  )
}
