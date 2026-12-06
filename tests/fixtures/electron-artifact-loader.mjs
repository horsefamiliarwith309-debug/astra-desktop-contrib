import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { dialog } from 'electron'

const appRoot = process.env.ASTRA_DESKTOP_TEST_APP_ROOT
if (!appRoot) throw new Error('ASTRA_DESKTOP_TEST_APP_ROOT is required for the artifact test runtime.')
if (process.env.ASTRA_QA_SAVE_PATH) {
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: process.env.ASTRA_QA_SAVE_PATH })
}
await import(pathToFileURL(path.join(appRoot, 'out/main/index.js')).href)
