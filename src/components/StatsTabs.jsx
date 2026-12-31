import { useState } from 'react'
import TabRow from './TabRow'

// The tabs under a stats page's ring. `tabs` are { key, name, content };
// one that has nothing to show is left out by the page (Months outside a
// year or all time). If the open one goes, the first takes over.
export default function StatsTabs({ tabs, open, onOpen }) {
  const current = tabs.find((t) => t.key === open) ?? tabs[0]
  // What a tab shows comes in as you open it, not when the page does.
  const [switched, setSwitched] = useState(false)
  return (
    <>
      <TabRow className="stats-tabs" role="group" aria-label="Show">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            className={`tab ${t === current ? 'active' : ''}`}
            aria-pressed={t === current}
            onClick={() => {
              setSwitched(true)
              onOpen(t.key)
            }}
          >
            {t.name}
          </button>
        ))}
      </TabRow>
      <section key={current.key} className={`stats-panel ${switched ? 'is-coming-in' : ''}`} aria-label={current.name}>
        {current.content}
      </section>
    </>
  )
}
