// @vitest-environment node
// Phone rules from the brand book ("On a phone"): hover styles only where
// there is a real pointer, and no 100vh, which is taller than the visible
// screen while a mobile browser's toolbar is showing.
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()
const stylesDir = resolve(root, 'src/styles')
const sheets = [
  ...readdirSync(stylesDir, { recursive: true })
    .filter((f) => f.endsWith('.css'))
    .map((f) => join(stylesDir, f)),
  resolve(root, 'docs/design-system/components/bundle.css'),
].map((path) => ({
  name: path.slice(root.length + 1).replaceAll('\\', '/'),
  css: readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''),
}))

// Every :hover selector whose enclosing blocks don't include the pointer query.
function ungatedHovers(css) {
  const open = []
  const found = []
  for (const [, prelude, brace] of css.matchAll(/([^{};]*)([{};])/g)) {
    if (brace === '}') open.pop()
    if (brace !== '{') continue
    const selector = prelude.trim()
    const gated = open.some((p) => p.includes('(hover: hover)') && p.includes('(pointer: fine)'))
    if (selector.includes(':hover') && !gated) found.push(selector)
    open.push(selector)
  }
  return found
}

describe('touch-friendly styles', () => {
  it('spots a hover rule outside the pointer query', () => {
    const gated = '@media (hover: hover) and (pointer: fine) { .a:hover { color: red; } }'
    expect(ungatedHovers(gated)).toEqual([])
    expect(ungatedHovers(`${gated} .b:hover { color: red; }`)).toEqual(['.b:hover'])
  })

  it.each(sheets)('$name keeps :hover to devices with a pointer', ({ css }) => {
    expect(ungatedHovers(css)).toEqual([])
  })

  it.each(sheets)('$name sizes full-height screens with dvh, not vh', ({ css }) => {
    expect(css).not.toMatch(/\b100vh\b/)
  })
})
