import { chmodSync, closeSync, openSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { MAX_CONVERSATION_REFERENCES, MAX_FILE_ATTACHMENTS, MAX_PREVIEW_REFERENCES } from '@shared/constants'
import type { ComposerDraft, ComposerDraftPatch, ComposerPreviewReference } from '@shared/types'
import { parseFileDataUrl } from './file-policy'

const empty: ComposerDraft = { text: '', files: [], references: [], previewReferences: [] }

function parsePreviewReferences(value: unknown): ComposerPreviewReference[] {
  if (!Array.isArray(value) || value.length > MAX_PREVIEW_REFERENCES) throw new Error('草稿数据无效。')
  const ids = new Set<string>()
  for (const item of value) {
    if (!item || !['text', 'image'].includes(item.kind)
      || [item.id, item.path, item.name].some((field) => typeof field !== 'string' || !field || field.length > 4096)
      || ids.has(item.id)) throw new Error('草稿数据无效。')
    if (item.kind === 'text' && (typeof item.text !== 'string' || !item.text.trim() || item.text.length > 8_000
      || (item.viewMode !== undefined && !['rendered', 'source'].includes(item.viewMode)))) throw new Error('草稿数据无效。')
    if (item.kind === 'image') {
      const region = item.region
      if (!region || ['x', 'y', 'width', 'height'].some((field) => typeof region[field] !== 'number'
        || !Number.isFinite(region[field]) || region[field] < 0 || region[field] > 1)
        || region.width === 0 || region.height === 0 || region.x + region.width > 1 || region.y + region.height > 1) {
        throw new Error('草稿数据无效。')
      }
      parseFileDataUrl(item.file)
    }
    ids.add(item.id)
  }
  return value as ComposerPreviewReference[]
}

export class ComposerDraftStore {
  private readonly database: DatabaseSync

  constructor(file: string) {
    closeSync(openSync(file, 'a', 0o600))
    chmodSync(file, 0o600)
    this.database = new DatabaseSync(file)
    this.database.exec(`
      PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS drafts (
        owner TEXT NOT NULL, target TEXT NOT NULL, text TEXT NOT NULL DEFAULT '',
        files TEXT NOT NULL DEFAULT '[]', refs TEXT NOT NULL DEFAULT '[]',
        preview_refs TEXT NOT NULL DEFAULT '[]', attempt TEXT,
        PRIMARY KEY (owner, target)
      );
      CREATE TABLE IF NOT EXISTS recalled_queue (
        owner TEXT NOT NULL, target TEXT NOT NULL, message TEXT NOT NULL,
        PRIMARY KEY (owner, target, message)
      );
    `)
    const columns = this.database.prepare('PRAGMA table_info(drafts)').all() as unknown as Array<{ name: string }>
    if (!columns.some((column) => column.name === 'preview_refs')) {
      this.database.exec("ALTER TABLE drafts ADD COLUMN preview_refs TEXT NOT NULL DEFAULT '[]'")
    }
  }

  list(owner: string) {
    const rows = this.database.prepare('SELECT target, text, files, refs, preview_refs, attempt FROM drafts WHERE owner=?').all(owner) as unknown as
      Array<{ target: string; text: string; files: string; refs: string; preview_refs: string; attempt: string | null }>
    return rows.map((row) => {
      const draft: ComposerDraft = { ...empty, text: row.text, references: JSON.parse(row.refs) }
      const unavailableFiles: string[] = []
      for (const file of JSON.parse(row.files)) {
        try {
          parseFileDataUrl(file)
          draft.files = [...draft.files, file]
        } catch {
          unavailableFiles.push(typeof file?.name === 'string' ? file.name : '?')
        }
      }
      for (const reference of JSON.parse(row.preview_refs)) {
        try {
          parsePreviewReferences([reference])
          draft.previewReferences = [...draft.previewReferences, reference]
        } catch {
          unavailableFiles.push(typeof reference?.file?.name === 'string' ? reference.file.name : typeof reference?.name === 'string' ? reference.name : '?')
        }
      }
      return { target: row.target, draft, attempt: row.attempt, unavailableFiles }
    })
  }

  save(owner: string, target: string, patch: ComposerDraftPatch) {
    if (!patch || typeof patch !== 'object') throw new Error('草稿数据无效。')
    if (patch.text !== undefined && (typeof patch.text !== 'string' || patch.text.length > 1_000_000)) {
      throw new Error('草稿数据无效。')
    }
    if (patch.files !== undefined) {
      if (!Array.isArray(patch.files) || patch.files.length > MAX_FILE_ATTACHMENTS) throw new Error('草稿数据无效。')
      patch.files.forEach(parseFileDataUrl)
    }
    if (patch.references !== undefined && (!Array.isArray(patch.references)
      || patch.references.length > MAX_CONVERSATION_REFERENCES
      || patch.references.some((item) => !item || [item.conversationId, item.title, item.workspaceName].some((value) => typeof value !== 'string' || value.length > 4096)))) {
      throw new Error('草稿数据无效。')
    }
    if (patch.previewReferences !== undefined) parsePreviewReferences(patch.previewReferences)
    const previewReferences = patch.previewReferences === undefined ? null : JSON.stringify(patch.previewReferences)
    this.database.prepare(`
      INSERT INTO drafts(owner,target,text,files,refs,preview_refs) VALUES(?,?,coalesce(?,''),coalesce(?,'[]'),coalesce(?,'[]'),coalesce(?,'[]'))
      ON CONFLICT(owner,target) DO UPDATE SET text=coalesce(?,text), files=coalesce(?,files), refs=coalesce(?,refs), preview_refs=coalesce(?,preview_refs), attempt=NULL
    `).run(owner, target, patch.text ?? null, patch.files === undefined ? null : JSON.stringify(patch.files),
      patch.references === undefined ? null : JSON.stringify(patch.references), previewReferences,
      patch.text ?? null, patch.files === undefined ? null : JSON.stringify(patch.files),
      patch.references === undefined ? null : JSON.stringify(patch.references), previewReferences)
    this.database.prepare("DELETE FROM drafts WHERE owner=? AND target=? AND text='' AND files='[]' AND refs='[]' AND preview_refs='[]'").run(owner, target)
  }

  recall(owner: string, target: string, message: string, draft: ComposerDraft) {
    this.database.exec('BEGIN IMMEDIATE')
    try {
      this.database.prepare('INSERT INTO recalled_queue(owner,target,message) VALUES(?,?,?)').run(owner, target, message)
      this.save(owner, target, draft)
      this.database.exec('COMMIT')
    } catch (error) {
      this.database.exec('ROLLBACK')
      throw error
    }
  }

  recalled(owner: string, target: string): Set<string> {
    const rows = this.database.prepare('SELECT message FROM recalled_queue WHERE owner=? AND target=?').all(owner, target)
    return new Set(rows.map((row) => String(row.message)))
  }

  finishRecall(owner: string, target: string, message: string) {
    this.database.prepare('DELETE FROM recalled_queue WHERE owner=? AND target=? AND message=?').run(owner, target, message)
  }

  begin(owner: string, target: string, attempt: string) {
    this.database.prepare('UPDATE drafts SET attempt=? WHERE owner=? AND target=?').run(attempt, owner, target)
  }

  consume(owner: string, target: string, attempt: string) {
    this.database.prepare('DELETE FROM drafts WHERE owner=? AND target=? AND attempt=?').run(owner, target, attempt)
  }

  close() { this.database.close() }
}
