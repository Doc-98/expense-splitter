#!/usr/bin/env node
// Cross-platform quality gate for both Claude Code and Antigravity:
// runs oxlint, Vitest (compact dot reporter), Vite production build, and
// prints a design-system sync reminder when design files changed without
// updating docs/design-system/.
import { execSync } from 'node:child_process'

const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx'

function run(label, cmd) {
  console.log(`\n> ${cmd}`)
  try {
    execSync(cmd, { stdio: 'inherit' })
  } catch (err) {
    console.error(`\n[check failed] ${label} exited with code ${err.status ?? 1}.`)
    process.exit(err.status ?? 1)
  }
}

run('oxlint', `${npx} oxlint --deny-warnings`)
run('vitest', `${npx} vitest run --reporter=dot`)
run('vite build', `${npx} vite build`)

// Cross-agent reminder (mirrors .claude/hooks/remind-design-system-sync.sh)
const DESIGN_PATTERN =
  /^(src\/styles\.css|src\/styles\/.*\.css|src\/fonts\.css|src\/assets\/fonts\/.*|index\.html|src\/lib\/categoryPalette\.js|src\/components\/icons\.jsx|public\/favicon\.svg|public\/icon-[^/]*\.png|public\/apple-touch-icon\.png)$/

function parsePorcelainPath(line) {
  const raw = line.slice(3).trim()
  const arrow = raw.lastIndexOf(' -> ')
  return arrow === -1 ? raw : raw.slice(arrow + 4).trim()
}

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
    .filter(Boolean)
    .map(parsePorcelainPath)

  const changed = new Set([
    ...diffCommitted.split(/\r?\n/).filter(Boolean),
    ...diffWorking,
  ])
  const designHits = [...changed].filter((f) => DESIGN_PATTERN.test(f))

  // vite.config.js only counts when the PWA theme/background colour changed.
  if (changed.has('vite.config.js')) {
    const viteDiff = execSync('git diff origin/master -- vite.config.js', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    if (/^[+-][^+-].*(theme_color|background_color)/m.test(viteDiff)) {
      designHits.push('vite.config.js (theme colour)')
    }
  }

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
