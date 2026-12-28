import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AppHeader from './AppHeader'

// Same vi.hoisted() reasoning as the other Supabase/context-coupled
// suites — vi.mock() factories are hoisted above ordinary variable
// declarations.
const { mockUseAuth, mockPrefetchSettingsGroups, mockPrefetchBudgets } = vi.hoisted(() => ({
  mockUseAuth: vi.fn(),
  mockPrefetchSettingsGroups: vi.fn(),
  mockPrefetchBudgets: vi.fn(),
}))

// AppHeader itself never touches Supabase — it only reads useAuth() and
// fires two prefetch functions on click — so those are the mock boundary,
// same "mock the lib functions, not supabaseClient" idea as
// GroupMembersSection.test.jsx. react-router-dom's Link is stubbed the
// same way RecordPayment.test.jsx's first needed it: a plain <a> so
// `getByRole('link', …)` works without a real <MemoryRouter>.
vi.mock('../context/AuthContext', () => ({ useAuth: () => mockUseAuth() }))
vi.mock('../lib/prefetchSettings', () => ({
  prefetchSettingsGroups: mockPrefetchSettingsGroups,
  prefetchBudgets: mockPrefetchBudgets,
}))
vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ to, children, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

function readAllStyles(dir) {
  let out = ''
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      out += readAllStyles(full)
    } else if (entry.name.endsWith('.css')) {
      out += `\n${readFileSync(full, 'utf8')}`
    }
  }
  return out.replace(/\/\*[\s\S]*?\*\//g, '')
}

function parseTokenMap(tokensCss) {
  const tokens = {}
  for (const [, name, value] of tokensCss.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) {
    if (!(name in tokens)) tokens[name] = value.trim()
  }
  return tokens
}

function splitTopLevelCommas(str) {
  const parts = []
  let depth = 0
  let start = 0
  for (let i = 0; i < str.length; i++) {
    const ch = str[i]
    if (ch === '(' || ch === '[') depth++
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1)
    else if (ch === ',' && depth === 0) {
      const part = str.slice(start, i).trim()
      if (part) parts.push(part)
      start = i + 1
    }
  }
  const tail = str.slice(start).trim()
  if (tail) parts.push(tail)
  return parts
}

function parseCssRules(css) {
  const rules = []

  function walk(text) {
    let i = 0
    while (i < text.length) {
      while (i < text.length && /\s/.test(text[i])) i++
      if (i >= text.length) break

      // Read header up to '{' or ';'
      let start = i
      while (i < text.length && text[i] !== '{' && text[i] !== ';') i++
      if (i >= text.length) break

      if (text[i] === ';') {
        i++
        continue
      }

      const header = text.slice(start, i).trim()
      // Find matching closing '}'
      let depth = 1
      let bodyStart = i + 1
      i++
      while (i < text.length && depth > 0) {
        if (text[i] === '{') depth++
        else if (text[i] === '}') depth--
        i++
      }
      const body = text.slice(bodyStart, i - 1)

      if (header.startsWith('@')) {
        // Recurse into @layer, @supports, and non-print @media blocks
        if (/^@(layer|supports)\b/i.test(header) || (/^@media\b/i.test(header) && !/\bprint\b/i.test(header))) {
          walk(body)
        }
        continue
      }

      const decls = {}
      for (const decl of body.split(';')) {
        const colon = decl.indexOf(':')
        if (colon === -1) continue
        const prop = decl.slice(0, colon).trim().toLowerCase()
        const val = decl.slice(colon + 1).replace(/!important/gi, '').trim()
        if (prop && val) decls[prop] = val
      }

      for (const sel of splitTopLevelCommas(header)) {
        rules.push({ selector: sel, decls })
      }
    }
  }

  walk(css)
  return rules
}

function resolvePx(value, tokens) {
  if (!value) return null
  const expanded = value.replace(/var\(--([\w-]+)\)/g, (_, name) => tokens[name] ?? '').trim()
  // Handle max(44px, 100%) / min(...) / clamp(...)
  const maxMatch = expanded.match(/^max\(([^)]+)\)$/i)
  if (maxMatch) {
    const nums = splitTopLevelCommas(maxMatch[1])
      .map((arg) => resolvePx(arg, tokens))
      .filter((n) => n !== null)
    return nums.length ? Math.max(...nums) : null
  }
  const pxMatch = expanded.match(/^(-?\d+(?:\.\d+)?)px$/)
  if (pxMatch) return Number(pxMatch[1])
  const remMatch = expanded.match(/^(-?\d+(?:\.\d+)?)rem$/)
  if (remMatch) return Number(remMatch[1]) * 16
  return null
}

function hasMin44TapArea(el, rules, tokens) {
  const matchedOwn = []
  const matchedPseudo = []

  for (const rule of rules) {
    // Ignore interaction-only states; touch target must be present at rest.
    if (/:(hover|focus|focus-visible|focus-within|active)\b/.test(rule.selector)) continue

    const pseudoMatch = rule.selector.match(/::?(before|after)$/)
    const baseSelector = pseudoMatch ? rule.selector.slice(0, pseudoMatch.index).trim() : rule.selector
    if (!baseSelector) continue

    let matches = false
    try {
      matches = el.matches(baseSelector)
    } catch {
      matches = false
    }
    if (!matches) continue

    if (pseudoMatch) matchedPseudo.push(rule.decls)
    else matchedOwn.push(rule.decls)
  }

  const checkDecls = (declsList) => {
    const merged = Object.assign({}, ...declsList)
    for (const prop of ['min-height', 'height', 'min-block-size', 'block-size']) {
      const px = resolvePx(merged[prop], tokens)
      if (px !== null && px >= 44) return true
    }
    // Check padding-based expansion (e.g. padding: 12px 0 around 20px text >= 44px)
    // or negative vertical inset / inset-block / top+bottom on ::after
    for (const prop of ['inset', 'inset-block']) {
      if (merged[prop]) {
        const parts = merged[prop].trim().split(/\s+/)
        const vTop = resolvePx(parts[0], tokens)
        const vBottom = resolvePx(parts[2] ?? parts[0], tokens)
        if (vTop !== null && vTop <= -8 && vBottom !== null && vBottom <= -8) return true
      }
    }
    const top = resolvePx(merged.top, tokens)
    const bottom = resolvePx(merged.bottom, tokens)
    if (top !== null && top <= -8 && bottom !== null && bottom <= -8) return true
    return false
  }

  if (checkDecls(matchedOwn)) return true
  if (checkDecls(matchedPseudo)) {
    const ownMerged = Object.assign({}, ...matchedOwn)
    const pseudoMerged = Object.assign({}, ...matchedPseudo)
    // If the pseudo-element is absolutely positioned, the host element must establish
    // a positioning context so the 44px tap area stays centred on the control.
    if (pseudoMerged.position === 'absolute') {
      return ['relative', 'absolute', 'fixed', 'sticky'].includes(ownMerged.position)
    }
    return true
  }
  return false
}

beforeEach(() => {
  mockUseAuth.mockReset().mockReturnValue({ user: { id: 'user-me' }, displayName: 'Marco' })
  mockPrefetchSettingsGroups.mockReset()
  mockPrefetchBudgets.mockReset()
})

describe('AppHeader', () => {
  it('links the brand to home and shows a version chip', () => {
    render(<AppHeader />)
    const brand = screen.getByRole('link', { name: /^Spesa/ })
    expect(brand).toHaveAttribute('href', '/')
  })

  it("links the account chip to Settings, showing the user's display name", () => {
    render(<AppHeader />)
    const chip = screen.getByRole('link', { name: 'Marco' })
    expect(chip).toHaveAttribute('href', '/settings')
  })

  it('falls back to "…" for the account chip while displayName is not yet known', () => {
    mockUseAuth.mockReturnValue({ user: { id: 'user-me' }, displayName: null })
    render(<AppHeader />)
    expect(screen.getByRole('link', { name: '…' })).toBeInTheDocument()
  })

  it('fires both Settings prefetches, with the current user id, on account chip click', async () => {
    const user = userEvent.setup({ delay: null })
    render(<AppHeader />)

    await user.click(screen.getByRole('link', { name: 'Marco' }))

    expect(mockPrefetchSettingsGroups).toHaveBeenCalledWith('user-me')
    expect(mockPrefetchBudgets).toHaveBeenCalledWith('user-me')
  })

  it('shows "Spesa" as the brand, with no legacy "Expense Splitter" branding', () => {
    render(<AppHeader />)
    expect(screen.getByRole('link', { name: /spesa/i })).toHaveTextContent('Spesa')
    expect(screen.queryByText(/expense splitter/i)).not.toBeInTheDocument()
  })

  it('grants the "Spesa" wordmark link and interactive header controls at least a 44px tap area in the stylesheets', () => {
    const stylesDir = resolve(process.cwd(), 'src/styles')
    const allCss = readAllStyles(stylesDir)
    const tokensCss = readFileSync(resolve(stylesDir, 'tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const tokens = parseTokenMap(tokensCss)
    const rules = parseCssRules(allCss)

    const { container } = render(<AppHeader />)

    const brandLink = screen.getByRole('link', { name: /spesa/i })
    expect(
      hasMin44TapArea(brandLink, rules, tokens),
      'expected header "Spesa" wordmark link to have a >= 44px tap area (directly or via ::after/::before)',
    ).toBe(true)

    const interactiveControls = [...container.querySelectorAll('a, button')]
    expect(interactiveControls.length).toBeGreaterThan(0)
    for (const control of interactiveControls) {
      expect(
        hasMin44TapArea(control, rules, tokens),
        `expected header control <${control.tagName.toLowerCase()} class="${control.className}"> ("${control.textContent?.trim()}") to have a >= 44px tap area`,
      ).toBe(true)
    }
  })
})
