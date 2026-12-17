import path from 'node:path'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { dialog } from 'electron'

const appRoot = process.env.ASTRA_DESKTOP_TEST_APP_ROOT
if (!appRoot) throw new Error('ASTRA_DESKTOP_TEST_APP_ROOT is required for the artifact test runtime.')
if (process.env.ASTRA_QA_SAVE_PATH) {
  dialog.showSaveDialog = async (...args) => {
    const options = args.at(-1)
    if (process.env.ASTRA_QA_SAVE_OPTIONS) writeFileSync(process.env.ASTRA_QA_SAVE_OPTIONS, JSON.stringify(options))
    return { canceled: false, filePath: process.env.ASTRA_QA_SAVE_PATH }
  }
}
if (process.env.ASTRA_QA_EXPORT_DIR) {
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [process.env.ASTRA_QA_EXPORT_DIR] })
}
await import(pathToFileURL(path.join(appRoot, 'out/main/index.js')).href)
