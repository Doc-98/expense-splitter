#!/usr/bin/env node
// Cross-platform quality gate for both Claude Code and Antigravity:
// runs oxlint, Vitest (compact dot reporter), Vite production build, and
// prints a design-system sync reminder when design files changed without
// updating docs/design-system/.
import { execSync } from 'node:child_process'

const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx'

function run(cmd) {
  console.log(`\n> ${cmd}`)
  execSync(cmd, { stdio: 'inherit' })
}

run(`${npx} oxlint`)
run(`${npx} vitest run --reporter=dot`)
run(`${npx} vite build`)

// Cross-agent reminder (mirrors .claude/hooks/remind-design-system-sync.sh)
const DESIGN_PATTERN =
  /^(src\/styles\.css|src\/styles\/.*\.css|index\.html|src\/lib\/categories\.js|src\/components\/icons\.jsx|public\/favicon\.svg|public\/icon-[^/]*\.png)$/

try {
  const diffCommitted = execSync('git diff --name-only origin/master...HEAD', {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  const diffWorking = execSync('git status --porcelain', {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
    .split(/\r?\n/)
    .map((line) => line.slice(3).trim())
    .filter(Boolean)

  const changed = new Set([
    ...diffCommitted.split(/\r?\n/).filter(Boolean),
    ...diffWorking,
  ])
  const designHits = [...changed].filter((f) => DESIGN_PATTERN.test(f))
  const mirrored = [...changed].some((f) => f.startsWith('docs/design-system/'))

  if (designHits.length > 0 && !mirrored) {
    console.warn(
      `\n[design-system reminder] Design files changed (${designHits.join(', ')}) without changes under docs/design-system/. Mirror any visual/token updates in docs/design-system/ before merging.`
    )
  }
} catch {
  // Ignore git errors (e.g. shallow clone without origin/master)
}

console.log('\nAll checks passed.')
