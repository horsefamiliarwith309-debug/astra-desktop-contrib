import { appendFileSync } from 'node:fs'

const behavior = process.env.ASTRA_FAKE_REVIEW_BEHAVIOR || 'findings'
if (process.env.ASTRA_FAKE_REVIEW_LOG) {
  appendFileSync(process.env.ASTRA_FAKE_REVIEW_LOG, `${JSON.stringify(process.argv.slice(2))}\n`)
}
if (behavior === 'slow') {
  const timer = setInterval(() => {}, 1_000)
  process.on('SIGTERM', () => {
    clearInterval(timer)
    process.exit(143)
  })
} else if (behavior === 'failure') {
  console.error('Fixture review failed: approval channel unavailable')
  process.exit(3)
} else if (behavior === 'no_findings') {
  console.log('No material issues found in the selected Diff.\n\nVerdict: LGTM — reviewed the actual scope.')
} else if (behavior === 'unstructured') {
  console.log('The review ended without a machine-readable verdict.')
} else {
  console.log('- [low] `auth.js:3` Missing explicit return type makes this fixture a low-severity finding.\n- [high] `auth.js:2` Assignment grants the admin role instead of comparing it.\n\nVerdict: Needs changes — authorization is bypassed.')
}
