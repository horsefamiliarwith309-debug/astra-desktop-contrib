import { chmodSync, closeSync, openSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { MAX_CONVERSATION_REFERENCES, MAX_FILE_ATTACHMENTS } from '@shared/constants'
import type { ComposerDraft, ComposerDraftPatch } from '@shared/types'
import { parseFileDataUrl } from './file-policy'

const empty: ComposerDraft = { text: '', files: [], references: [] }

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
        files TEXT NOT NULL DEFAULT '[]', refs TEXT NOT NULL DEFAULT '[]', attempt TEXT,
        PRIMARY KEY (owner, target)
      );
      CREATE TABLE IF NOT EXISTS recalled_queue (
        owner TEXT NOT NULL, target TEXT NOT NULL, message TEXT NOT NULL,
        PRIMARY KEY (owner, target, message)
      );
    `)
  }

  list(owner: string) {
    const rows = this.database.prepare('SELECT target, text, files, refs, attempt FROM drafts WHERE owner=?').all(owner) as unknown as
      Array<{ target: string; text: string; files: string; refs: string; attempt: string | null }>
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
    this.database.prepare(`
      INSERT INTO drafts(owner,target,text,files,refs) VALUES(?,?,coalesce(?,''),coalesce(?,'[]'),coalesce(?,'[]'))
      ON CONFLICT(owner,target) DO UPDATE SET text=coalesce(?,text), files=coalesce(?,files), refs=coalesce(?,refs), attempt=NULL
    `).run(owner, target, patch.text ?? null, patch.files === undefined ? null : JSON.stringify(patch.files),
      patch.references === undefined ? null : JSON.stringify(patch.references),
      patch.text ?? null, patch.files === undefined ? null : JSON.stringify(patch.files),
      patch.references === undefined ? null : JSON.stringify(patch.references))
    this.database.prepare("DELETE FROM drafts WHERE owner=? AND target=? AND text='' AND files='[]' AND refs='[]'").run(owner, target)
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
