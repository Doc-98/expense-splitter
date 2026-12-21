import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import GroupNotificationToggle from './GroupNotificationToggle'

// Only Supabase is mocked, so it does not matter whether the component goes through the lib helpers.
const db = vi.hoisted(() => ({ calls: [], muted: false, writeError: null }))

vi.mock('../supabaseClient', () => ({
  supabase: {
    from: (table) => {
      const entry = { table, ops: [] }
      db.calls.push(entry)
      const chain = new Proxy(
        {},
        {
          get: (_t, prop) => {
            if (prop === 'then') {
              return (res, rej) => {
                const writing = entry.ops.some(([m]) => ['upsert', 'insert', 'update'].includes(m))
                const single = entry.ops.some(([m]) => m === 'single' || m === 'maybeSingle')
                const row = { muted: db.muted }
                const result = writing
                  ? { data: null, error: db.writeError }
                  : { data: single ? row : [row], error: null }
                return Promise.resolve(result).then(res, rej)
              }
            }
            return (...args) => {
              entry.ops.push([prop, args])
              return chain
            }
          },
        },
      )
      return chain
    },
  },
}))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-me' } }) }))

const NAME = /Mute notifications for this group/
const get = () => screen.queryByRole('switch', { name: NAME }) ?? screen.queryByRole('checkbox', { name: NAME })
const find = async () => {
  await waitFor(() => expect(get()).not.toBeNull())
  return get()
}
const writes = () =>
  db.calls
    .filter((c) => c.table === 'group_notification_settings')
    .flatMap((c) => c.ops)
    .filter(([m]) => ['upsert', 'insert', 'update'].includes(m))
    .map(([, args]) => [args[0]].flat()[0])

const renderIt = () =>
  render(
    <MemoryRouter>
      <GroupNotificationToggle groupId="group-1" />
    </MemoryRouter>,
  )

beforeEach(() => {
  db.calls.length = 0
  db.muted = false
  db.writeError = null
})
afterEach(() => vi.restoreAllMocks())

describe('GroupNotificationToggle', () => {
  it('shows the label, caption and settings link', async () => {
    renderIt()
    await find()
    expect(screen.getByText(/Only affects your account — other members won.t see this\./)).toBeInTheDocument()
    expect(screen.getByRole('link')).toHaveAttribute('href', '/settings?section=notifications')
    expect(document.querySelector('.switch')).not.toBeNull()
  })
  it('reflects a stored mute', async () => {
    db.muted = true
    renderIt()
    const el = await find()
    await waitFor(() => expect(el).toBeChecked())
  })
  it('persists muting for (user, group)', async () => {
    const user = userEvent.setup()
    renderIt()
    const el = await find()
    await waitFor(() => expect(el).toBeEnabled())
    expect(el).not.toBeChecked()
    await user.click(el)
    await waitFor(() => expect(writes()).toHaveLength(1))
    expect(writes()[0]).toMatchObject({ user_id: 'user-me', group_id: 'group-1', muted: true })
    expect(el).toBeChecked()
  })
  it('does not stay muted when the save fails, and says so', async () => {
    const user = userEvent.setup()
    db.writeError = { message: 'permission denied' }
    renderIt()
    const el = await find()
    await waitFor(() => expect(el).toBeEnabled())
    await user.click(el)
    await waitFor(() => expect(el).not.toBeChecked())
    expect(document.body.textContent).toMatch(/permission denied|couldn.t|could not|failed|try again/i)
  })
  it('is disabled offline and says why', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    renderIt()
    expect(await find()).toBeDisabled()
    expect(document.body.innerHTML).toMatch(/reconnect to make changes/)
  })
})
