// @vitest-environment node
// Plain-link styling: tokenized colour, underline, hover and focus-visible
// in base.css, mirrored in the design-system bundle.
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '')

function parseRules(css) {
  const withoutAtWrappers = stripComments(css)
    .replace(/@import[^;]+;/g, '')
    .replace(/@layer\s+[^{;]+;/g, '')
    .replace(/@(?:layer|media|supports)[^{]*\{/g, '')

  const rules = []
  for (const [, rawSelectors, body] of withoutAtWrappers.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
    const selectors = rawSelectors
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    rules.push({ selectors, body: body.trim() })
  }
  return rules
}

// Matches a plain/bare anchor rule (e.g. `a`, `a:not([class])`, `:where(a)`),
// excluding component-scoped links like `.some-class a` or `a.btn`.
const isPlainAnchorSelector = (sel, stateSuffix = '') => {
  const escaped = stateSuffix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`^(?::where\\()?a(?::not\\(\\[class\\]\\)|:link|:visited)?\\)?${escaped}$`)
  return re.test(sel.replace(/\s+/g, ''))
}

function findPlainAnchorRules(rules, stateSuffix = '') {
  return rules.filter((r) => r.selectors.some((sel) => isPlainAnchorSelector(sel, stateSuffix)))
}

const baseCss = readFileSync(resolve(process.cwd(), 'src/styles/base.css'), 'utf8')
const baseRules = parseRules(baseCss)

const bundlePathCandidates = [
  resolve(process.cwd(), 'docs/design-system/bundle.css'),
  resolve(process.cwd(), 'docs/design-system/components/bundle.css'),
]
const bundlePath = bundlePathCandidates.find((p) => existsSync(p))

describe('plain-link styling in src/styles/base.css', () => {
  it('defines a tokenized plain-link rule using accent-dark and underline (no hardcoded hex colours)', () => {
    const anchorRules = findPlainAnchorRules(baseRules)
    expect(anchorRules.length, 'expected plain <a> rule in src/styles/base.css').toBeGreaterThan(0)

    const combinedBody = anchorRules.map((r) => r.body).join('\n')
    expect(combinedBody, 'plain links should use var(--accent-dark)').toMatch(/color\s*:\s*var\(--accent-dark\)/)
    expect(combinedBody, 'plain links should not hardcode hex colours').not.toMatch(/#[0-9a-f]{3,8}\b/i)
    expect(combinedBody, 'plain links should always be underlined').toMatch(
      /text-decoration(?:-line)?\s*:[^;]*underline/,
    )
  })

  it('defines hover treatment for plain links (e.g. 2px underline thickness)', () => {
    const hoverRules = findPlainAnchorRules(baseRules, ':hover')
    expect(hoverRules.length, 'expected plain a:hover rule in src/styles/base.css').toBeGreaterThan(0)

    const combinedBody = hoverRules.map((r) => r.body).join('\n')
    expect(combinedBody, 'hover state should not hardcode hex colours').not.toMatch(/#[0-9a-f]{3,8}\b/i)
    expect(combinedBody, 'hover state should strengthen underline or style link').toMatch(
      /text-decoration-thickness\s*:\s*2px|text-decoration/,
    )
  })

  it('provides tokenized :focus-visible styling covering links', () => {
    const focusRules = baseRules.filter((r) =>
      r.selectors.some(
        (sel) =>
          sel.includes(':focus-visible') &&
          (/(^|[\s,(])a\b/.test(sel) || sel.includes('*:focus-visible') || sel === ':focus-visible'),
      ),
    )
    expect(focusRules.length, 'expected :focus-visible rule covering links in src/styles/base.css').toBeGreaterThan(0)

    const combinedBody = focusRules.map((r) => r.body).join('\n')
    expect(combinedBody, 'focus-visible ring should use CSS custom property (var(--...))').toMatch(/var\(--[\w-]+\)/)
    expect(combinedBody, 'focus-visible ring should not hardcode hex colours').not.toMatch(/#[0-9a-f]{3,8}\b/i)
  })

  it('mirrors plain-link styling in docs/design-system bundle.css', () => {
    expect(bundlePath, 'expected docs/design-system bundle.css to exist').toBeTruthy()
    const bundleCss = readFileSync(bundlePath, 'utf8')
    const bundleRules = parseRules(bundleCss)

    const anchorRules = findPlainAnchorRules(bundleRules)
    expect(anchorRules.length, `expected plain <a> rule in ${bundlePath}`).toBeGreaterThan(0)

    const combinedBody = anchorRules.map((r) => r.body).join('\n')
    expect(combinedBody, 'design-system bundle.css plain links should use var(--accent-dark)').toMatch(
      /color\s*:\s*var\(--accent-dark\)/,
    )
    expect(combinedBody, 'design-system bundle.css plain links should not hardcode hex colours').not.toMatch(
      /#[0-9a-f]{3,8}\b/i,
    )
    expect(combinedBody, 'design-system bundle.css plain links should be underlined').toMatch(
      /text-decoration(?:-line)?\s*:[^;]*underline/,
    )

    const hoverRules = findPlainAnchorRules(bundleRules, ':hover')
    expect(hoverRules.length, `expected plain a:hover rule in ${bundlePath}`).toBeGreaterThan(0)
  })
})
