import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { deflateSync } from 'node:zlib'
import JSZip from 'jszip'

const require = createRequire(import.meta.url)
const electron = require('electron')
const appRoot = fileURLToPath(new URL('..', import.meta.url))
const legacyDirectory = process.argv[2]
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'astra-attachment-preview-')))
const userData = path.join(root, 'user-data')
const stateRoot = path.join(root, 'local-state')
const workspace = path.join(root, 'workspace')
const conversationRoot = path.join(userData, 'conversations', 'astra')
const attachmentRoot = path.join(userData, 'attachments')
const evidence = process.env.ASTRA_UI_CHECK_OUTPUT || path.join(appRoot, 'test-evidence', 'attachment-preview')
const downloaded = path.join(root, 'downloaded.pptx')
const saveOptions = path.join(root, 'save-options.json')
const executable = path.join(root, 'fake-preview-astra.mjs')
const runner = path.join(root, 'runner')
const now = new Date().toISOString()
await Promise.all([
  mkdir(workspace, { recursive: true }),
  mkdir(conversationRoot, { recursive: true }),
  mkdir(attachmentRoot, { recursive: true }),
  mkdir(evidence, { recursive: true }),
  mkdir(runner, { recursive: true }),
])
await Promise.all([
  copyFile(path.join(appRoot, 'tests', 'fixtures', 'fake-review-astra.mjs'), executable),
  copyFile(path.join(appRoot, 'tests', 'fixtures', 'electron-artifact-loader.mjs'), path.join(runner, 'loader.mjs')),
  writeFile(path.join(runner, 'package.json'), JSON.stringify({ name: 'astra-attachment-preview-test-runner', private: true, type: 'module', main: 'loader.mjs' })),
])

function png() {
  const crc32 = (buffer) => {
    let crc = 0xffffffff
    for (const byte of buffer) {
      crc ^= byte
      for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
    }
    return (crc ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const name = Buffer.from(type)
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const checksum = Buffer.alloc(4)
    checksum.writeUInt32BE(crc32(Buffer.concat([name, data])))
    return Buffer.concat([length, name, data, checksum])
  }
  const width = 240
  const height = 120
  const raw = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 3 + 1)
    for (let x = 0; x < width; x += 1) {
      const offset = row + 1 + x * 3
      raw[offset] = x < width / 2 ? 76 : 238
      raw[offset + 1] = y < height / 2 ? 128 : 174
      raw[offset + 2] = 97
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

function pdf(text) {
  const stream = (value) => `<< /Length ${Buffer.byteLength(`BT /F1 24 Tf 72 700 Td (${value}) Tj ET`)} >>\nstream\nBT /F1 24 Tf 72 700 Td (${value}) Tj ET\nendstream`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>',
    stream(text),
    stream(`${text} Page 2`),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let body = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(body))
    body += `${index + 1} 0 obj\n${object}\nendobj\n`
  })
  const xref = Buffer.byteLength(body)
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets.slice(1)) body += `${String(offset).padStart(10, '0')} 00000 n \n`
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body)
}

async function docx() {
  const zip = new JSZip()
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
  zip.file('word/document.xml', '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Attachment Preview DOCX</w:t></w:r></w:p><w:p><w:r><w:t>Word side panel acceptance.</w:t></w:r></w:p><w:sectPr/></w:body></w:document>')
  return zip.generateAsync({ type: 'nodebuffer' })
}

async function xlsx(macroEnabled = false) {
  const zip = new JSZip()
  const workbookType = macroEnabled ? 'application/vnd.ms-excel.sheet.macroEnabled.main+xml' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${workbookType}"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`)
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')
  zip.file('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Preview" sheetId="1" r:id="rId1"/><sheet name="Second" sheetId="2" r:id="rId2"/></sheets></workbook>')
  zip.file('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>')
  zip.file('xl/sharedStrings.xml', '<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="4" uniqueCount="4"><si><t>name</t></si><si><t>value</t></si><si><t>alpha</t></si><si><t>SECOND_SHEET</t></si></sst>')
  zip.file('xl/worksheets/sheet1.xml', '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>42</v></c></row></sheetData></worksheet>')
  zip.file('xl/worksheets/sheet2.xml', '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>3</v></c></row></sheetData></worksheet>')
  return zip.generateAsync({ type: 'nodebuffer' })
}

async function pptx() {
  const zip = new JSZip()
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/><Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>')
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>')
  zip.file('ppt/presentation.xml', '<?xml version="1.0" encoding="UTF-8"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId3"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>')
  zip.file('ppt/_rels/presentation.xml.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/></Relationships>')
  zip.file('ppt/slides/slide1.xml', '<?xml version="1.0" encoding="UTF-8"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="600000" y="600000"/><a:ext cx="7900000" cy="1200000"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="3200" b="1"/><a:t>Attachment Preview PPT</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Body"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="600000" y="2200000"/><a:ext cx="7900000" cy="1800000"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="2200"/><a:t>PowerPoint side panel acceptance.</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>')
  zip.file('ppt/slides/_rels/slide1.xml.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>')
  const firstSlide = await zip.file('ppt/slides/slide1.xml').async('string')
  zip.file('ppt/slides/slide2.xml', firstSlide.replace('Attachment Preview PPT', 'Attachment Preview PPT Page 2').replace('PowerPoint side panel acceptance.', 'Second slide acceptance.'))
  zip.file('ppt/slides/_rels/slide2.xml.rels', await zip.file('ppt/slides/_rels/slide1.xml.rels').async('string'))
  const emptyTree = '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree>'
  zip.file('ppt/slideLayouts/slideLayout1.xml', `<?xml version="1.0" encoding="UTF-8"?><p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" type="blank"><p:cSld>${emptyTree}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`)
  zip.file('ppt/slideLayouts/_rels/slideLayout1.xml.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>')
  zip.file('ppt/slideMasters/slideMaster1.xml', `<?xml version="1.0" encoding="UTF-8"?><p:sldMaster xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:cSld>${emptyTree}</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="1" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`)
  zip.file('ppt/slideMasters/_rels/slideMaster1.xml.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>')
  zip.file('ppt/theme/theme1.xml', '<?xml version="1.0" encoding="UTF-8"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Preview"><a:themeElements><a:clrScheme name="Preview"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="333333"/></a:dk2><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2><a:accent1><a:srgbClr val="4C8061"/></a:accent1><a:accent2><a:srgbClr val="C86442"/></a:accent2><a:accent3><a:srgbClr val="999999"/></a:accent3><a:accent4><a:srgbClr val="888888"/></a:accent4><a:accent5><a:srgbClr val="777777"/></a:accent5><a:accent6><a:srgbClr val="666666"/></a:accent6><a:hlink><a:srgbClr val="0000FF"/></a:hlink><a:folHlink><a:srgbClr val="800080"/></a:folHlink></a:clrScheme><a:fontScheme name="Preview"><a:majorFont><a:latin typeface="Arial"/></a:majorFont><a:minorFont><a:latin typeface="Arial"/></a:minorFont></a:fontScheme><a:fmtScheme name="Preview"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>')
  return zip.generateAsync({ type: 'nodebuffer' })
}

const safeHtml = '<!doctype html><html><body><h1>Safe HTML Preview</h1><p>Scripts must not run.</p><script>parent.window.__htmlScriptRan = "true"</script></body></html>'
const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAAaADAAQAAAABAAAAAQAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAAQABAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMAAgICAgICAwICAwUDAwMFBgUFBQUGCAYGBgYGCAoICAgICAgKCgoKCgoKCgwMDAwMDA4ODg4ODw8PDw8PDw8PD//bAEMBAgICBAQEBwQEBxALCQsQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEP/dAAQAAf/aAAwDAQACEQMRAD8A/fyiiigD/9k=', 'base64')
const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64')
const webp = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64')
const fixtures = [
  { name: 'slides.pptx', storageName: '550e8400-e29b-41d4-a716-446655440000.pptx', bytes: await pptx() },
  { name: 'report.docx', bytes: await docx() },
  { name: 'data.xlsx', bytes: await xlsx() },
  { name: 'data.xlsm', bytes: await xlsx(true) },
  { name: 'document.pdf', bytes: pdf('Attachment Preview PDF') },
  { name: 'pixel.png', bytes: png() },
  { name: 'pixel.jpg', bytes: jpeg },
  { name: 'pixel.jpeg', bytes: jpeg },
  { name: 'pixel.gif', bytes: gif },
  { name: 'pixel.webp', bytes: webp },
  { name: 'safe.html', bytes: Buffer.from(safeHtml) },
  { name: 'safe.htm', bytes: Buffer.from(safeHtml) },
  { name: 'data.csv', bytes: Buffer.from('name,value\nalpha,42\n') },
  { name: 'data.tsv', bytes: Buffer.from('name\tvalue\nalpha\t42\n') },
  { name: 'notes.md', bytes: Buffer.from('# Markdown Preview\n\nSide panel acceptance.') },
  { name: 'source.tex', bytes: Buffer.from('\\documentclass{article}\n\\begin{document}\nLaTeX source preview\n\\end{document}\n') },
  { name: 'broken.tex', bytes: Buffer.from('\\documentclass{article}\n\\begin{document}\n\\broken\n') },
  { name: 'sample.js', bytes: Buffer.from('export const attachmentPreview = true\n') },
  { name: 'plain.txt', bytes: Buffer.from('Plain text attachment preview\n') },
  { name: 'broken.ppt', bytes: Buffer.from('not a valid OLE PowerPoint file') },
]
if (legacyDirectory) {
  for (const name of ['legacy.ppt', 'legacy.doc', 'legacy.xls']) {
    fixtures.push({ name, bytes: await readFile(path.join(legacyDirectory, name)) })
  }
}
const attachments = []
for (const fixture of fixtures) {
  const filePath = path.join(attachmentRoot, fixture.storageName || fixture.name)
  await writeFile(filePath, fixture.bytes)
  const extension = path.extname(fixture.name)
  const imageMimeTypes = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }
  const kind = imageMimeTypes[extension] ? 'image' : ['.ppt', '.pptx', '.doc', '.docx', '.xls', '.xlsx', '.xlsm', '.pdf'].includes(extension) ? 'document' : 'text'
  const mimeType = imageMimeTypes[extension] || ({ '.html': 'text/html', '.htm': 'text/html', '.md': 'text/markdown', '.tex': 'text/x-tex', '.csv': 'text/csv', '.tsv': 'text/tab-separated-values' })[extension] || 'application/octet-stream'
  attachments.push({ ...fixture, filePath, attachment: { id: fixture.name, name: fixture.name, mimeType, size: fixture.bytes.length, path: filePath, kind, url: `astra-attachment://image/${encodeURIComponent(fixture.name)}` } })
}
const byName = Object.fromEntries(attachments.map((item) => [item.name, item.attachment]))
const conversation = {
  id: 'preview-chat', workspaceId: 'workspace', title: 'Attachment preview acceptance', model: 'test-model', createdAt: now, updatedAt: now, source: 'astra',
  messages: [
    { id: 'uploaded', role: 'user', text: 'Uploaded presentation and image', createdAt: now, status: 'completed', tools: [], attachments: [byName['slides.pptx'], byName['pixel.png']] },
    { id: 'generated', role: 'assistant', text: 'Generated attachment formats', createdAt: now, status: 'completed', tools: [], attachments: attachments.filter((item) => !['slides.pptx', 'pixel.png'].includes(item.name)).map((item) => item.attachment) },
  ],
}
conversation.sourcePath = path.join(conversationRoot, `${conversation.id}.json`)
const alternateConversations = ['B', 'C'].map((label) => {
  const id = `preview-chat-${label.toLowerCase()}`
  const messages = [{ id: `message-${id}`, role: 'assistant', text: `Attachment preview ${label}`, createdAt: now, status: 'completed', tools: [] }]
  const sourcePath = path.join(conversationRoot, `${id}.json`)
  return { id, workspaceId: 'workspace', title: `Attachment preview ${label}`, model: 'test-model', createdAt: now, updatedAt: now, source: 'astra', messages, sourcePath }
})
await writeFile(conversation.sourcePath, JSON.stringify({ version: 1, source: 'astra', id: conversation.id, title: conversation.title, model: conversation.model, createdAt: now, updatedAt: now, messages: conversation.messages }))
await Promise.all(alternateConversations.map((item) => writeFile(item.sourcePath, JSON.stringify({ version: 1, source: 'astra', id: item.id, title: item.title, model: item.model, createdAt: now, updatedAt: now, messages: item.messages }))))
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'workspace', path: workspace, name: 'preview-workspace', available: true }],
  conversations: [conversation, ...alternateConversations], collaborationTasks: [], subagents: [], works: [], scheduledTasks: [], scheduledRuns: [],
  codexImport: null, fileAccessGuideCompleted: true, restrictWorkspaces: false, deletedConversationIds: [],
  settings: { model: 'test-model', permissionMode: 'prompt', activeWorkspaceId: 'workspace', activeConversationId: conversation.id, notificationsEnabled: false },
}))

const listener = createServer()
listener.listen(0, '127.0.0.1')
await once(listener, 'listening')
const { port } = listener.address()
await new Promise((resolve) => listener.close(resolve))
const childEnvironment = { ...process.env }
delete childEnvironment.ELECTRON_RUN_AS_NODE
const sourceTectonicCache = path.join(os.userInfo().homedir, 'Library', 'Caches', 'TectonicProject.Tectonic')
const targetTectonicCache = path.join(os.homedir(), 'Library', 'Caches', 'TectonicProject.Tectonic')
if (sourceTectonicCache !== targetTectonicCache && existsSync(sourceTectonicCache)) {
  await mkdir(path.dirname(targetTectonicCache), { recursive: true })
  await cp(sourceTectonicCache, targetTectonicCache, { recursive: true, force: true })
}
const child = spawn(electron, [runner, `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
  cwd: appRoot,
  env: { ...childEnvironment, ASTRA_DESKTOP_BIN: executable, ASTRA_DESKTOP_TEST_APP_ROOT: appRoot, ASTRA_LOCAL_STATE_ROOT: stateRoot, ASTRA_CLI_CREDENTIALS_DIR: path.join(root, 'credentials'), ASTRA_QA_SAVE_PATH: downloaded, ASTRA_QA_SAVE_OPTIONS: saveOptions, CODEX_HOME: path.join(root, 'codex'), MOI_AUTH_DIR: path.join(root, 'moi') },
  stdio: ['ignore', 'ignore', 'pipe'],
})
let output = ''
child.stderr.on('data', (chunk) => { output = `${output}${chunk}`.slice(-16_000) })
let socket
let send
let evaluate
const checks = []
const screenshots = []
let viewportWidth = 1440
let viewportHeight = 900
const reportPath = path.join(evidence, 'result.json')
const screenshot = async (name) => {
  const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  const filePath = path.join(evidence, name)
  await writeFile(filePath, Buffer.from(result.data, 'base64'))
  screenshots.push(name)
  return filePath
}
const executionContexts = new Map()
const waitFor = async (read, description, timeout = 30_000) => {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const result = typeof read === 'string' ? await evaluate(read) : await read()
    if (result) return result
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`Timed out waiting for ${description}\n${output}`)
}
const deepText = `(() => { const walk = (node) => { let value = node.textContent || ''; for (const element of node.querySelectorAll('*')) if (element.shadowRoot) value += ' ' + walk(element.shadowRoot); return value }; return walk(document.querySelector('.document-panel')) })()`
const deepAll = (selector) => `(() => { const roots = [document]; for (let index = 0; index < roots.length; index += 1) { for (const element of roots[index].querySelectorAll('*')) if (element.shadowRoot) roots.push(element.shadowRoot) } return roots.flatMap((root) => Array.from(root.querySelectorAll(${JSON.stringify(selector)}))) })()`
const openPreview = async (name, timeout = 30_000) => {
  const selector = `button[aria-label=${JSON.stringify(`预览附件 ${name}`)}]`
  await waitFor(`Boolean(document.querySelector(${JSON.stringify(selector)}))`, `attachment ${name}`)
  await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
  await waitFor(`document.querySelector('.document-heading strong')?.textContent === ${JSON.stringify(name)}`, `side panel ${name}`, timeout)
}
const resizePreviewBy = async (delta) => {
  const start = await evaluate(`(() => { const rect = document.querySelector('.document-resize-handle').getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + 120 } })()`)
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...start, button: 'left', buttons: 1, clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: start.x - delta, y: start.y, button: 'left', buttons: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: start.x - delta, y: start.y, button: 'left', buttons: 0, clickCount: 1 })
}
const loadedImage = `(() => { const walk = (node) => { for (const image of node.querySelectorAll?.('img') || []) if (image.complete && image.naturalWidth > 0) return true; for (const element of node.querySelectorAll?.('*') || []) if (element.shadowRoot && walk(element.shadowRoot)) return true; return false }; return walk(document.querySelector('.document-panel')) })()`
const verifyImage = async (name) => {
  await openPreview(name)
  await waitFor(`Boolean(document.querySelector('.document-file-viewer'))`, `${name} image viewer`)
  await waitFor(loadedImage, `${name} decoded image`, 45_000)
  pass(`${name} renders a decoded image in the side panel`)
}
const verifyHtml = async (name, checkSource = false) => {
  await openPreview(name)
  await waitFor(async () => {
    const targets = await send('Target.getTargets')
    const frame = targets.targetInfos.find((item) => item.type === 'iframe' && item.url === 'about:srcdoc')
    if (!frame) return false
    let sessionId
    try {
      sessionId = (await send('Target.attachToTarget', { targetId: frame.targetId, flatten: true })).sessionId
      const result = await send('Runtime.evaluate', { expression: "document.body?.innerText || ''", returnByValue: true }, sessionId)
      return result.result.value?.includes('Safe HTML Preview')
    } catch {
      return false
    } finally {
      if (sessionId) await send('Target.detachFromTarget', { sessionId }).catch(() => {})
    }
  }, `${name} sandboxed content`)
  const html = await evaluate(`(() => { const frame = document.querySelector('.document-html-frame'); return { sandbox: frame.getAttribute('sandbox'), srcdoc: frame.srcdoc, script: window.__htmlScriptRan || null } })()`)
  assert.equal(html.sandbox, '')
  assert.match(html.srcdoc, /Safe HTML Preview/)
  assert.equal(html.script, null)
  if (checkSource) {
    await evaluate(`Array.from(document.querySelectorAll('.document-html-toolbar button')).find((button) => button.textContent.includes('查看源码')).click()`)
    await waitFor(`document.querySelector('.document-text')?.textContent.includes('<h1>Safe HTML Preview</h1>')`, 'HTML source')
  }
  pass(`${name} renders in a script-disabled sandbox${checkSource ? ' and switches to source' : ''}`)
}
const pass = (name) => { checks.push({ name, passed: true, width: viewportWidth, height: viewportHeight }); console.log(`PASS ${name}`) }
const writeResult = async () => {
  const manifest = JSON.parse(await readFile(path.join(appRoot, 'package.json'), 'utf8'))
  const result = {
    build: 'pnpm build',
    passed: checks.length > 0 && checks.every((check) => check.passed),
    version: manifest.version,
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: appRoot, encoding: 'utf8' }).trim(),
    platform: `${os.platform()} ${os.release()} ${os.arch()}`,
    checks,
    screenshots,
  }
  await writeFile(reportPath, `${JSON.stringify(result, null, 2)}\n`)
  console.log(JSON.stringify(result, null, 2))
}

try {
  const target = await waitFor(async () => {
    try {
      const pages = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())
      return pages.find((page) => page.type === 'page' && page.title === 'Astra Desktop')
    } catch { return undefined }
  }, 'desktop renderer')
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await once(socket, 'open')
  let sequence = 0
  const pending = new Map()
  socket.addEventListener('message', (event) => {
    const frame = JSON.parse(String(event.data))
    if (frame.method === 'Runtime.executionContextCreated') {
      const context = frame.params.context
      if (context.auxData?.frameId) executionContexts.set(context.auxData.frameId, context.id)
    }
    if (frame.method === 'Runtime.executionContextDestroyed') executionContexts.delete(frame.params.executionContextId)
    if (frame.method === 'Runtime.executionContextsCleared') executionContexts.clear()
    if (frame.method === 'Runtime.consoleAPICalled') {
      const values = frame.params.args.map((arg) => arg.value ?? arg.description ?? arg.unserializableValue ?? '').join(' ')
      output = `${output}\n[console.${frame.params.type}] ${values}`.slice(-16_000)
    }
    if (frame.method === 'Runtime.exceptionThrown') {
      output = `${output}\n[exception] ${JSON.stringify(frame.params.exceptionDetails)}`.slice(-16_000)
    }
    if (frame.method === 'Log.entryAdded') {
      const entry = frame.params.entry
      output = `${output}\n[log.${entry.level}] ${entry.text} ${entry.url || ''}`.slice(-16_000)
    }
    if (frame.method === 'Network.responseReceived' && frame.params.response.status >= 400) {
      output = `${output}\n[http ${frame.params.response.status}] ${frame.params.response.url}`.slice(-16_000)
    }
    if (frame.method === 'Network.loadingFailed') {
      output = `${output}\n[network] ${frame.params.errorText} ${frame.params.type}`.slice(-16_000)
    }
    const handlers = pending.get(frame.id)
    if (!handlers) return
    pending.delete(frame.id)
    frame.error ? handlers.reject(new Error(JSON.stringify(frame.error))) : handlers.resolve(frame.result)
  })
  send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++sequence
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
  })
  evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Log.enable')
  await send('Network.enable')
  await send('Target.setDiscoverTargets', { discover: true })
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await waitFor(`Boolean(document.querySelector('button[aria-label="预览附件 slides.pptx"]')) && Boolean(document.querySelector('button[aria-label="预览附件 broken.ppt"]'))`, 'persisted attachment rows')

  await openPreview('slides.pptx')
  await waitFor(`Boolean(document.querySelector('.document-file-viewer'))`, 'PPT viewer')
  await waitFor(`(${deepText}).includes('Attachment Preview PPT')`, 'PPT slide text', 45_000)
  await waitFor(`(${deepText}).includes('Second slide acceptance.')`, 'PPT second slide', 45_000)
  pass('uploaded PPTX opens in the side panel and renders both slides')
  assert.match(byName['slides.pptx'].path, /550e8400-e29b-41d4-a716-446655440000\.pptx$/)

  const secondSlideClicked = await evaluate(`(() => {
    const slide = ${deepAll('.flyfish-pptx-slide-slot')}.find((item) => item.dataset.slideNumber === '2')
    if (!slide) return false
    slide.click()
    return true
  })()`)
  assert.equal(secondSlideClicked, true)
  assert.deepEqual(await evaluate(`${deepAll('.flyfish-pptx-slide-slot.is-selected-slide')}.map((slide) => slide.dataset.slideNumber)`), ['2'])
  const playFromSecond = await evaluate(`(() => {
    const button = ${deepAll('.pptx-slideshow-button')}[0]
    if (!button) return false
    button.click()
    return true
  })()`)
  assert.equal(playFromSecond, true)
  await waitFor(`${deepAll('.flyfish-pptx-presentation .flyfish-pptx-slide-slot.is-active-slide')}[0]?.dataset.slideNumber === '2'`, 'PPTX playback starts from the second selected slide')
  assert.deepEqual(await evaluate(`${deepAll('.flyfish-pptx-slide-slot.is-selected-slide')}.map((slide) => slide.dataset.slideNumber)`), ['2'])
  await screenshot('desktop-pptx.png')
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await waitFor(`${deepAll('.flyfish-pptx-presentation')}.length === 0`, 'PPTX slideshow closes with Escape')

  const firstSlideFocused = await evaluate(`(() => {
    const slide = ${deepAll('.flyfish-pptx-slide-slot')}.find((item) => item.dataset.slideNumber === '1')
    if (!slide) return false
    slide.focus()
    return slide.getRootNode().activeElement === slide
  })()`)
  assert.equal(firstSlideFocused, true)
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await waitFor(async () => {
    const selected = await evaluate(`${deepAll('.flyfish-pptx-slide-slot.is-selected-slide')}.map((slide) => slide.dataset.slideNumber)`)
    return selected.length === 1 && selected[0] === '1'
  }, 'PPTX keyboard selection changes to the first slide')
  await evaluate(`${deepAll('.pptx-slideshow-button')}[0].click()`)
  await waitFor(`${deepAll('.flyfish-pptx-presentation .flyfish-pptx-slide-slot.is-active-slide')}[0]?.dataset.slideNumber === '1'`, 'PPTX playback follows the changed selection')
  await evaluate(`${deepAll('.pptx-slideshow-button')}[0].click()`)
  await waitFor(`${deepAll('.flyfish-pptx-presentation')}.length === 0`, 'PPTX slideshow closes after selection change')
  pass('PPTX playback starts from the selected slide and follows selection changes')

  const embeddedControlFocused = await evaluate(`(() => {
    const slide = ${deepAll('.flyfish-pptx-slide-slot')}.find((item) => item.dataset.slideNumber === '1')
    if (!slide) return false
    const button = slide.ownerDocument.createElement('button')
    button.type = 'button'
    button.dataset.testEmbeddedControl = 'true'
    button.textContent = 'Embedded PPTX control'
    window.__pptEmbeddedControlClicks = 0
    button.addEventListener('click', () => { window.__pptEmbeddedControlClicks += 1 })
    slide.append(button)
    button.focus()
    return button.getRootNode().activeElement === button
  })()`)
  assert.equal(embeddedControlFocused, true)
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r' })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
  await waitFor(`window.__pptEmbeddedControlClicks === 1`, 'PPTX embedded control keeps Enter activation', 3000)
  await evaluate(`(() => { ${deepAll('[data-test-embedded-control]')}.forEach((button) => button.remove()); delete window.__pptEmbeddedControlClicks })()`)
  pass('PPTX embedded controls keep keyboard activation')

  const initialPanelWidth = await evaluate(`document.querySelector('.document-panel').getBoundingClientRect().width`)
  await resizePreviewBy(140)
  await waitFor(`Math.abs(document.querySelector('.document-panel').getBoundingClientRect().width - ${initialPanelWidth + 140}) < 2`, 'expanded preview width')
  await screenshot('desktop-pptx-expanded.png')
  await resizePreviewBy(-60)
  await waitFor(`Math.abs(document.querySelector('.document-panel').getBoundingClientRect().width - ${initialPanelWidth + 80}) < 2`, 'narrowed preview width')
  const releasedWidth = await evaluate(`document.querySelector('.document-panel').getBoundingClientRect().width`)
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 40, y: 240, buttons: 0 })
  await new Promise((resolve) => setTimeout(resolve, 150))
  assert.equal(await evaluate(`document.querySelector('.document-panel').getBoundingClientRect().width`), releasedWidth)
  pass('preview divider drags wider and narrower, then stops following the released pointer')

  await evaluate(`document.querySelector('.document-resize-handle').focus()`)
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'End', code: 'End', windowsVirtualKeyCode: 35 })
  await waitFor(`document.querySelector('.document-resize-handle').getAttribute('aria-valuenow') === document.querySelector('.document-resize-handle').getAttribute('aria-valuemax')`, 'maximum preview width')
  assert(await evaluate(`(() => { const main = document.querySelector('.main-panel').getBoundingClientRect(); const panel = document.querySelector('.document-panel').getBoundingClientRect(); return panel.left >= 0 && panel.left - main.left >= 319 })()`))
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 })
  await waitFor(`document.querySelector('.document-resize-handle').getAttribute('aria-valuenow') === document.querySelector('.document-resize-handle').getAttribute('aria-valuemin')`, 'minimum preview width')
  pass('preview width clamps at accessible minimum and maximum bounds')
  await resizePreviewBy(initialPanelWidth - 360)
  await waitFor(`Math.abs(document.querySelector('.document-panel').getBoundingClientRect().width - ${initialPanelWidth}) < 2`, 'restored preview width')

  await evaluate(`document.querySelector('button[aria-label="另存为"]').click()`)
  await waitFor(async () => {
    if (!existsSync(downloaded) || !existsSync(saveOptions)) return false
    const [actual, expected] = await Promise.all([readFile(downloaded), readFile(byName['slides.pptx'].path)])
    return actual.equals(expected)
  }, 'explicit PPT download')
  const saveDialog = JSON.parse(await readFile(saveOptions, 'utf8'))
  assert.equal(path.basename(saveDialog.defaultPath), 'slides.pptx')
  pass('explicit download remains byte-identical')
  pass('download dialog uses the displayed attachment name instead of its UUID storage name')

  await evaluate(`document.querySelector('[data-conversation-id="preview-chat-b"] .conversation-select').click()`)
  await waitFor(`document.querySelector('.header-title h1')?.textContent === 'Attachment preview B' && !document.querySelector('.document-panel')`, 'switch A to B closes preview')
  await screenshot('switch-to-b.png')
  await evaluate(`document.querySelector('[data-conversation-id="preview-chat-c"] .conversation-select').click()`)
  await waitFor(`document.querySelector('.header-title h1')?.textContent === 'Attachment preview C' && !document.querySelector('.document-panel')`, 'switch B to C leaves preview closed')
  await evaluate(`document.querySelector('[data-conversation-id="preview-chat"] .conversation-select').click()`)
  await waitFor(`document.querySelector('.header-title h1')?.textContent === 'Attachment preview acceptance' && !document.querySelector('.document-panel')`, 'return to A does not reopen preview')
  pass('A to B to C conversation switches close the previous attachment preview without restoring it')

  await openPreview('report.docx')
  await waitFor(`(${deepText}).includes('Attachment Preview DOCX')`, 'DOCX text', 45_000)
  pass('generated DOCX renders in the same side panel')

  await openPreview('document.pdf')
  await waitFor(`Boolean(document.querySelector('.document-file-viewer'))`, 'PDF viewer')
  await waitFor(`(${deepText}).includes('Attachment Preview PDF')`, 'PDF content', 90_000)
  await waitFor(`(${deepText}).includes('Attachment Preview PDF Page 2')`, 'PDF second page', 90_000)
  pass('PDF renders both pages locally')

  if (legacyDirectory) {
    await openPreview('legacy.doc')
    await waitFor(`(() => { const text = ${deepText}; return text.length > 500 && !/预览失败|不支持|读取文件异常|加载文件异常/.test(text) })()`, 'legacy DOC content', 45_000)
    pass('legacy DOC renders document content')

    await openPreview('legacy.xls')
    await waitFor(`(${deepText}).includes('共 7 行，9 列') && (${deepText}).includes('已缓存 7 / 7 行')`, 'legacy XLS worksheet', 45_000)
    pass('legacy XLS renders worksheet data')

    await openPreview('legacy.ppt')
    await waitFor(`(() => {
      const canvas = document.querySelector('.legacy-ppt-viewer canvas[data-render-state="rendered"]');
      return canvas && canvas.width > 1 && canvas.height > 1 && !document.querySelector('.legacy-ppt-error');
    })()`, 'legacy PPT rendered slides', 60_000)
    assert.equal(await evaluate(`document.querySelectorAll('.legacy-ppt-viewer .legacy-ppt-slides > div').length`), 25)
    await waitFor(`Boolean(document.querySelector('button[aria-label="另存为"]'))`, 'legacy PPT download remains available')
    assert(await evaluate(`(() => {
      const viewer = document.querySelector('.legacy-ppt-viewer');
      return viewer && viewer.scrollWidth <= viewer.clientWidth + 1;
    })()`))
    await screenshot('legacy-ppt.png')
    pass('legacy PPT renders all slides in the side panel')
  }

  await openPreview('data.xlsx')
  await waitFor(`(${deepText}).includes('共 2 行，2 列') && (${deepText}).includes('已缓存 2 / 2 行')`, 'XLSX worksheet viewport', 45_000)
  await screenshot('xlsx.png')
  pass('XLSX renders a visible worksheet with the expected rows and columns')
  const secondSheetClicked = await evaluate(`(() => {
    const roots = [document]
    for (let index = 0; index < roots.length; index += 1) {
      for (const element of roots[index].querySelectorAll('*')) if (element.shadowRoot) roots.push(element.shadowRoot)
    }
    for (const root of roots) {
      const target = Array.from(root.querySelectorAll('*')).find((element) => element.children.length === 0 && element.textContent?.trim() === 'Second')
      if (target) { target.click(); return true }
    }
    return false
  })()`)
  assert.equal(secondSheetClicked, true)
  await waitFor(`(${deepText}).includes('正在准备「Second」') && (${deepText}).includes('已缓存 1 / 1 行') && (${deepText}).includes('共 1 行，1 列')`, 'second worksheet viewport', 45_000)
  await waitFor(`(() => {
    const roots = [document]
    for (let index = 0; index < roots.length; index += 1) {
      for (const element of roots[index].querySelectorAll('*')) if (element.shadowRoot) roots.push(element.shadowRoot)
    }
    return roots.some((root) => Array.from(root.querySelectorAll('canvas')).some((canvas) => {
      if (canvas.width <= 1 || canvas.height <= 1) return false
      const context = canvas.getContext('2d')
      if (!context) return true
      const pixels = context.getImageData(0, 0, Math.min(canvas.width, 20), Math.min(canvas.height, 20)).data
      for (let index = 0; index < pixels.length; index += 4) if (pixels[index] !== 255 || pixels[index + 1] !== 255 || pixels[index + 2] !== 255 || pixels[index + 3] !== 0) return true
      return false
    }))
  })()`, 'second worksheet non-empty canvas', 45_000)
  // Keep the published evidence within the eight-screenshot verification contract.
  pass('spreadsheet worksheet switching renders the selected sheet and a non-empty canvas')

  await openPreview('data.xlsm')
  await waitFor(`(${deepText}).includes('共 2 行，2 列') && (${deepText}).includes('已缓存 2 / 2 行')`, 'XLSM worksheet viewport', 45_000)
  pass('XLSM renders as tabular data')

  await verifyHtml('safe.html', true)
  await verifyHtml('safe.htm')

  for (const name of ['data.csv', 'data.tsv']) {
    await openPreview(name)
    await waitFor(`((${deepText}).includes('alpha') && (${deepText}).includes('42')) || ((${deepText}).includes('共 2 行，2 列') && (${deepText}).includes('已缓存 2 / 2 行'))`, `${name} tabular viewport`, 45_000)
    pass(`${name} renders as tabular data`)
  }

  await openPreview('notes.md')
  await waitFor(`document.querySelector('.document-scroll')?.textContent.includes('Markdown Preview')`, 'Markdown preview')
  await evaluate(`Array.from(document.querySelectorAll('.document-html-toolbar button')).find((button) => button.textContent.includes('查看源码')).click()`)
  await waitFor(`document.querySelector('.document-text')?.textContent.includes('# Markdown Preview')`, 'Markdown source')
  pass('Markdown keeps rich preview and switches to source')

  await openPreview('source.tex', 150_000)
  await waitFor(`Boolean(document.querySelector('.document-file-viewer')) && (${deepText}).includes('LaTeX source preview')`, 'compiled LaTeX PDF', 150_000)
  await screenshot('latex-pdf.png')
  pass('LaTeX compiles locally and renders the generated PDF')
  await evaluate(`Array.from(document.querySelectorAll('.document-html-toolbar button')).find((button) => button.textContent.includes('查看源码')).click()`)
  await waitFor(`document.querySelector('.document-text')?.textContent.includes('LaTeX source preview')`, 'LaTeX source')
  pass('LaTeX source remains available after successful compilation')

  await openPreview('broken.tex', 150_000)
  await waitFor(`Boolean(document.querySelector('.latex-compile-error')) && document.querySelector('.document-text')?.textContent.includes('\\\\broken')`, 'first LaTeX failure', 150_000)
  assert.equal(await evaluate(`Boolean(document.querySelector('.document-file-viewer'))`), false)
  assert.equal(await evaluate(`Array.from(document.querySelectorAll('.document-html-toolbar button')).find((button) => button.textContent.includes('PDF 预览'))?.disabled`), true)
  pass('first LaTeX failure shows an explicit error and readable source without a PDF')

  await writeFile(byName['source.tex'].path, '\\documentclass{article}\n\\begin{document}\n\\broken\n')
  await openPreview('source.tex', 150_000)
  await waitFor(`Boolean(document.querySelector('.latex-compile-error')) && (${deepText}).includes('最后一次成功 PDF') && Boolean(document.querySelector('.document-file-viewer'))`, 'stale LaTeX PDF fallback', 150_000)
  await waitFor(`(${deepText}).includes('LaTeX source preview')`, 'last successful LaTeX PDF content', 45_000)
  await screenshot('latex-stale-pdf.png')
  pass('later LaTeX failure preserves the last successful PDF and marks it stale')
  await evaluate(`Array.from(document.querySelectorAll('.document-html-toolbar button')).find((button) => button.textContent.includes('查看源码')).click()`)
  await waitFor(`document.querySelector('.document-text')?.textContent.includes('\\\\broken')`, 'broken LaTeX source remains readable')

  await openPreview('sample.js')
  await waitFor(`document.querySelector('.document-text')?.textContent.includes('attachmentPreview')`, 'code preview')
  await openPreview('plain.txt')
  await waitFor(`document.querySelector('.document-text')?.textContent.includes('Plain text attachment preview')`, 'plain text preview')
  pass('code and plain text files render in the side panel')

  for (const name of ['pixel.png', 'pixel.jpg', 'pixel.jpeg', 'pixel.gif', 'pixel.webp']) await verifyImage(name)

  await openPreview('broken.ppt')
  await waitFor(`Boolean(document.querySelector('.legacy-ppt-error'))`, 'corrupt legacy PPT error', 45_000)
  await waitFor(`Boolean(document.querySelector('button[aria-label="另存为"]'))`, 'corrupt PPT download remains available')
  pass('corrupt PPT shows an explicit error and preserves explicit download')

  await openPreview('slides.pptx')
  await waitFor(`(${deepText}).includes('Attachment Preview PPT')`, 'PPT before narrow layout', 45_000)
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
  viewportWidth = 390
  viewportHeight = 844
  await new Promise((resolve) => setTimeout(resolve, 300))
  const layout = await evaluate(`(() => { const panel = document.querySelector('.document-panel').getBoundingClientRect(); return { viewport: innerWidth, pageWidth: document.documentElement.scrollWidth, left: panel.left, right: panel.right, width: panel.width } })()`)
  assert.ok(layout.pageWidth <= layout.viewport + 1, JSON.stringify(layout))
  assert.ok(layout.left >= 0 && layout.right <= layout.viewport + 1 && layout.width > 200, JSON.stringify(layout))
  await screenshot('narrow-pptx.png')
  pass('390x844 layout has no horizontal overflow and keeps the preview visible')

  const beforeClose = await evaluate(`(() => {
    const input = document.querySelector('.composer textarea')
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(input, 'Keep this draft while previewing attachments')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    const scroll = document.querySelector('.chat-scroll')
    return { draft: input.value, messages: document.querySelector('.message-list')?.textContent || '', scrollTop: scroll?.scrollTop || 0 }
  })()`)
  await evaluate(`document.querySelector('button[aria-label="关闭文档预览"]').focus()`)
  assert.equal(await evaluate(`document.activeElement?.getAttribute('aria-label')`), '关闭文档预览')
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r' })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
  await waitFor(`!document.querySelector('.document-panel')`, 'keyboard close preview')
  const afterClose = await evaluate(`(() => ({ draft: document.querySelector('.composer textarea')?.value || '', messages: document.querySelector('.message-list')?.textContent || '', scrollTop: document.querySelector('.chat-scroll')?.scrollTop || 0 }))()`)
  assert.deepEqual(afterClose, beforeClose)
  pass('keyboard close preserves the active conversation, draft, messages and scroll position')
  await rm(path.join(evidence, 'failure.json'), { force: true })

  await writeResult()
  console.log(`Attachment preview acceptance passed: ${checks.length} checks`)
} catch (error) {
  let failureScreenshot
  if (send) {
    try { failureScreenshot = await screenshot('failure.png') } catch {}
  }
  const debugFrames = send ? await send('Page.getFrameTree').catch(() => null) : null
  const debugTargets = send ? await send('Target.getTargets').catch(() => null) : null
  const debugContexts = Array.from(executionContexts.entries())
  const panel = evaluate ? await evaluate(`document.querySelector('.document-panel')?.textContent || ''`).catch(() => '') : ''
  const deepPanel = evaluate ? await evaluate(deepText).catch(() => '') : ''
  const viewer = evaluate ? await evaluate(`(() => { const root = document.querySelector('.document-file-viewer'); const shadows = []; const walk = (node) => { for (const element of node.querySelectorAll('*')) { if (element.shadowRoot) { shadows.push({ tag: element.tagName, text: element.shadowRoot.textContent?.slice(0, 4000), html: element.shadowRoot.innerHTML.slice(0, 4000) }); walk(element.shadowRoot) } } }; if (root) walk(root); return { html: root?.outerHTML.slice(0, 4000), shadows, iframes: Array.from(document.querySelectorAll('iframe')).map((frame) => ({ title: frame.title, src: frame.src.slice(0, 200), text: frame.contentDocument?.body?.innerText?.slice(0, 2000) })) } })()`).catch(() => null) : null
  checks.push({ name: 'attachment preview acceptance', passed: false, width: viewportWidth, height: viewportHeight, actual: String(error).slice(0, 1200) })
  await writeFile(path.join(evidence, 'failure.json'), JSON.stringify({ error: String(error), panel, deepPanel, viewer, debugFrames, debugTargets, debugContexts, output, failureScreenshot }, null, 2))
  await writeResult()
  throw error
} finally {
  socket?.close()
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGTERM')
    await Promise.race([once(child, 'exit'), new Promise((resolve) => setTimeout(resolve, 5_000))])
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
  if (!process.env.QA_KEEP) await rm(root, { recursive: true, force: true })
  else console.log(`Preserved acceptance data: ${root}`)
}
