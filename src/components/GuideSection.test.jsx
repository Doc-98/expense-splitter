import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import GuideSection from './GuideSection'
import Settings from '../pages/Settings'

// Supabase/context mocks so the real Settings page can render in the
// "activates the matching section" case below.
vi.mock('../supabaseClient', () => {
  const chain = {
    select: () => chain,
    eq: () => chain,
    neq: () => chain,
    in: () => chain,
    is: () => chain,
    order: () => chain,
    limit: () => chain,
    single: () => Promise.resolve({ data: null, error: null }),
    maybeSingle: () => Promise.resolve({ data: null, error: null }),
    then: (onFulfilled, onRejected) => Promise.resolve({ data: [], error: null }).then(onFulfilled, onRejected),
  }
  return {
    supabase: {
      from: () => chain,
      rpc: () => Promise.resolve({ data: [], error: null }),
      auth: {
        getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
        getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null }),
        onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
        signOut: vi.fn().mockResolvedValue({ error: null }),
      },
    },
  }
})

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'user-1', email: 'nadia@example.com' },
    displayName: 'Nadia',
    avatarIcon: null,
    updateDisplayName: vi.fn(),
    updateAvatarIcon: vi.fn(),
  }),
}))

vi.mock('../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: 'system',
    resolvedTheme: 'light',
    setTheme: vi.fn(),
  }),
}))

vi.mock('../context/CurrencyContext', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    useCurrency: () => ({
      code: 'EUR',
      currency: 'EUR',
      symbol: '€',
      setCurrency: vi.fn(),
      format: (n) => `€${Number(n ?? 0).toFixed(2)}`,
      formatCurrency: (n) => `€${Number(n ?? 0).toFixed(2)}`,
    }),
  }
})

vi.mock('./SettingsUpdatesSection', () => ({
  default: () => <div>Updates section stub</div>,
}))

// The account Settings sections (Settings.jsx's SECTIONS ids) a guide link
// may open — a link to anything else would land on Profile instead.
const SETTINGS_SECTIONS = ['profile', 'groups', 'layout', 'budgets', 'scan', 'guide', 'updates', 'about']

// Compact mode shows one topic group at a time behind a row of tabs; click
// through every tab and collect the links each group's topics hold.
async function allGuideLinks() {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <GuideSection compact />
    </MemoryRouter>
  )
  const tabs = screen.getAllByRole('button').filter((b) => b.classList.contains('guide-group-tab'))
  expect(tabs.length).toBeGreaterThan(1)
  const links = []
  for (const tab of tabs) {
    await user.click(tab)
    for (const details of document.querySelectorAll('.guide-section')) {
      links.push(...within(details).queryAllByRole('link', { hidden: true }))
    }
  }
  return links
}

describe('GuideSection links into Settings', () => {
  it('links each "Settings → …" mention to its section', async () => {
    const links = await allGuideLinks()
    const byText = (text) => links.filter((l) => l.textContent === text).map((l) => l.getAttribute('href'))

    expect(byText('Settings → Layout')).toEqual(['/settings?section=layout', '/settings?section=layout'])
    expect(byText('Settings → Groups → Display')).toEqual(['/settings?section=groups'])
    expect(byText('Settings → Profile')).toEqual(['/settings?section=profile'])
    expect(byText('Settings → Budgets')).toEqual(['/settings?section=budgets'])
    expect(byText('Settings → Scan').length).toBeGreaterThanOrEqual(2)
    expect(new Set(byText('Settings → Scan'))).toEqual(new Set(['/settings?section=scan']))
  })

  it('only ever links to a real Settings section', async () => {
    const links = await allGuideLinks()
    expect(links.length).toBeGreaterThan(0)
    for (const link of links) {
      const href = link.getAttribute('href')
      const match = href.match(/^\/settings\?section=([\w-]+)$/)
      expect(match, `${link.textContent} → ${href}`).not.toBeNull()
      expect(SETTINGS_SECTIONS).toContain(match[1])
    }
  })

  it('leaves Group Settings mentions as text (no group to open them in)', async () => {
    const links = await allGuideLinks()
    expect(links.some((l) => /Group Settings/i.test(l.textContent))).toBe(false)
  })
})

function isTabActive(el) {
  return (
    el.getAttribute('aria-current') === 'page' ||
    el.getAttribute('aria-current') === 'true' ||
    el.getAttribute('aria-selected') === 'true' ||
    el.getAttribute('aria-pressed') === 'true' ||
    el.classList.contains('active')
  )
}

function collectPlainTextOutsideLinks(root) {
  const texts = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let node
  while ((node = walker.nextNode())) {
    if (node.parentElement?.closest('a')) continue
    if (node.textContent?.trim()) texts.push(node.textContent)
  }
  return texts
}

describe('GuideSection — Settings deep links', () => {
  it('renders "Settings -> ..." references across all guide topics as real /settings?section=<slug> links with none left as plain text', async () => {
    const user = userEvent.setup({ delay: null })
    const { container } = render(
      <MemoryRouter>
        <GuideSection />
      </MemoryRouter>,
    )

    // Collect links and check for dead plain-text "Settings ->" across every topic group tab
    const foundLinks = new Map()
    const navButtons = screen
      .getAllByRole('button')
      .filter((btn) => !btn.getAttribute('aria-label')?.toLowerCase().includes('clear'))

    const inspectCurrentView = (contextLabel) => {
      for (const link of screen.queryAllByRole('link')) {
        const href = link.getAttribute('href') || ''
        if (href.startsWith('/settings')) {
          foundLinks.set(`${href}::${link.textContent?.trim()}`, {
            href,
            text: link.textContent?.trim() || '',
            ariaLabel: link.getAttribute('aria-label') || '',
          })
        }
      }

      // Check that no standalone "Settings →" (excluding "Group Settings →") sits outside an <a>
      const plainTexts = collectPlainTextOutsideLinks(container)
      for (const text of plainTexts) {
        const badMatch = text.match(/(?<!Group\s)Settings\s*→/i)
        expect(badMatch, `Found non-link plain text "${text.trim()}" in ${contextLabel}`).toBeNull()
      }
    }

    inspectCurrentView('initial topic group')
    for (const btn of navButtons) {
      await user.click(btn)
      inspectCurrentView(`topic group "${btn.textContent?.trim()}"`)
    }

    // Also use the search input to flatten all topics mentioning "Settings"
    const searchInput = screen.queryByRole('searchbox') ?? screen.queryByRole('textbox')
    if (searchInput) {
      await user.clear(searchInput)
      await user.type(searchInput, 'Settings')
      inspectCurrentView('search results for "Settings"')
    }

    expect(foundLinks.size, 'expected at least one /settings?section=... link in GuideSection').toBeGreaterThan(0)

    for (const { href, text, ariaLabel } of foundLinks.values()) {
      const parsed = new URL(href, 'http://localhost')
      expect(parsed.pathname, `link "${text}" should point to /settings`).toBe('/settings')
      const section = parsed.searchParams.get('section')
      expect(section, `link "${text}" (${href}) must have a non-empty ?section= param`).toBeTruthy()
      expect(section).toMatch(/^[a-z0-9-]+$/i)
      expect((text || ariaLabel).length, `link (${href}) must have an accessible name`).toBeGreaterThan(0)
    }
  })

  it('also renders /settings?section=... links properly in compact mode (embedded inside Settings)', async () => {
    const user = userEvent.setup({ delay: null })
    const { container } = render(
      <MemoryRouter>
        <GuideSection compact />
      </MemoryRouter>,
    )

    const foundHrefs = new Set()
    const chipButtons = screen
      .getAllByRole('button')
      .filter((btn) => !btn.getAttribute('aria-label')?.toLowerCase().includes('clear'))

    const collect = () => {
      for (const link of screen.queryAllByRole('link')) {
        const href = link.getAttribute('href') || ''
        if (href.startsWith('/settings?section=')) foundHrefs.add(href)
      }
      for (const text of collectPlainTextOutsideLinks(container)) {
        expect(text.match(/(?<!Group\s)Settings\s*→/i), `Found dead plain text "${text.trim()}"`).toBeNull()
      }
    }

    collect()
    for (const btn of chipButtons) {
      await user.click(btn)
      collect()
    }

    expect(foundHrefs.size).toBeGreaterThan(0)
    for (const href of foundHrefs) {
      const parsed = new URL(href, 'http://localhost')
      expect(parsed.searchParams.get('section')).toBeTruthy()
    }
  })

  it('every /settings?section=<slug> link in GuideSection activates the matching section tab in Settings', async () => {
    const user = userEvent.setup({ delay: null })
    const { unmount } = render(
      <MemoryRouter>
        <GuideSection />
      </MemoryRouter>,
    )

    const linksByHref = new Map()
    const navButtons = screen
      .getAllByRole('button')
      .filter((btn) => !btn.getAttribute('aria-label')?.toLowerCase().includes('clear'))

    const collect = () => {
      for (const link of screen.queryAllByRole('link')) {
        const href = link.getAttribute('href') || ''
        if (href.startsWith('/settings?section=')) {
          linksByHref.set(href, link.textContent?.trim() || '')
        }
      }
    }

    collect()
    for (const btn of navButtons) {
      await user.click(btn)
      collect()
    }
    unmount()

    expect(linksByHref.size).toBeGreaterThan(0)

    for (const [href, linkText] of linksByHref.entries()) {
      const { unmount: unmountSettings } = render(
        <MemoryRouter initialEntries={[href]}>
          <Routes>
            <Route path="/settings" element={<Settings />} />
          </Routes>
        </MemoryRouter>,
      )

      const nav = await screen.findByRole('navigation')
      const activeButtons = within(nav)
        .getAllByRole('button')
        .filter((btn) => isTabActive(btn))

      expect(activeButtons, `Settings at ${href} should have exactly one active tab`).toHaveLength(1)

      // If the link text follows "Settings → <Section Name>", confirm the active tab matches <Section Name>
      const arrowMatch = linkText.match(/Settings\s*→\s*([^→]+?)(?:\s*→.*)?$/i)
      if (arrowMatch) {
        const expectedTabLabel = arrowMatch[1].trim().toLowerCase()
        const activeLabel = (activeButtons[0].textContent || activeButtons[0].getAttribute('title') || '')
          .trim()
          .toLowerCase()
        expect(
          activeLabel,
          `Guide link "${linkText}" (${href}) should activate "${expectedTabLabel}" tab in Settings, got "${activeLabel}"`,
        ).toContain(expectedTabLabel)
      }

      unmountSettings()
    }
  })
})
