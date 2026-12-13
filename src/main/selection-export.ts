import { copyFile, mkdir, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Conversation, FileAttachment } from '@shared/types'
import { ui } from '@shared/ui-language'
import { conversationExportFileName, conversationToMarkdown } from './conversation-actions'
import { sanitizeAttachmentName } from './file-policy'

async function sourceAttachment(root: string, file: FileAttachment): Promise<string> {
  try {
    if (path.dirname(path.resolve(file.path)) !== root) throw new Error()
    const resolved = await realpath(file.path)
    if (path.dirname(resolved) !== await realpath(root) || !(await stat(resolved)).isFile()) throw new Error()
    return resolved
  } catch {
    throw new Error(ui`附件无法导出：${file.name}`)
  }
}

export async function exportMessageSelection(
  parent: string,
  conversation: Conversation,
  attachmentRoot: string,
  checkCurrent: () => void,
): Promise<string> {
  const files = new Map<string, { source: string; relative: string }>()
  for (const message of conversation.messages) {
    for (const file of message.attachments ?? []) {
      if (!files.has(file.id)) {
        files.set(file.id, {
          source: await sourceAttachment(attachmentRoot, file),
          relative: 'attachments/' + (files.size + 1) + '-' + sanitizeAttachmentName(file.name),
        })
      }
    }
  }
  checkCurrent()
  const name = path.basename(conversationExportFileName(conversation, 'markdown'), '.markdown')
  const output = await mkdtemp(path.join(parent, name + '-'))
  try {
    if (files.size) await mkdir(path.join(output, 'attachments'))
    for (const file of files.values()) {
      checkCurrent()
      await copyFile(file.source, path.join(output, file.relative))
    }
    checkCurrent()
    await writeFile(path.join(output, 'conversation.md'), conversationToMarkdown(conversation, (attachment) => {
      const relative = files.get(attachment.id)!.relative.split('/').map(encodeURIComponent).join('/')
      const label = attachment.name.replace(/[\[\]\\\r\n]/g, ' ')
      return '[' + label + '](' + relative + ')'
    }), { encoding: 'utf8', flag: 'wx' })
    checkCurrent()
    return output
  } catch (error) {
    await rm(output, { recursive: true, force: true })
    throw error
  }
}
