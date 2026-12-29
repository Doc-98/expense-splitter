import { useState } from 'react'
import { categoryColor } from '../lib/categoryPalette'
import { dayName, toDay, wheelDays } from '../lib/dayWords'
import { payerNames } from '../lib/payerSplit'
import AvatarGlyph from './AvatarGlyph'
import Drawer from './Drawer'
import MonthCalendar from './MonthCalendar'
import PayerDrawer from './PayerDrawer'
import Wheel from './Wheel'
import { CalendarIcon, GroupsNavIcon, NoteIcon } from './icons'

// A bill's category, payer, date and note, as four tiles that each open a
// drawer. The new bill page and a bill being edited show the same ones.
//
// `payers` is a choice as in lib/payerSplit.js, or null where there's nobody
// to choose from (the Personal space, or no group yet). `category` is null
// for none. A change is passed on once its drawer closes.
export default function BillTiles({
  members,
  nameOf,
  categories,
  categoryId,
  onCategory,
  payers,
  total,
  onPayers,
  date,
  onDate,
  note,
  onNote,
  loading = false,
  disabled = false,
}) {
  const [open, setOpen] = useState(null)
  const close = () => setOpen(null)
  const category = categories?.find((c) => c.id === categoryId)
  const payer = payers?.ids.length === 1 ? members.find((m) => m.id === payers.ids[0]) : null
  const tile = (name, picture, label, value) => (
    <button type="button" className="detail-tile" aria-haspopup="dialog" disabled={disabled || (loading && !['date', 'note'].includes(name))} onClick={() => setOpen(name)}>
      <span className="detail-tile-picture" aria-hidden="true">
        {picture}
      </span>
      <span className="detail-tile-words">
        <span className="detail-tile-label">{label}</span> <span className="detail-tile-value">{value}</span>
      </span>
    </button>
  )

  return (
    <>
      <div className="detail-tiles" role="group" aria-label="Details">
        {categories &&
          tile(
            'category',
            <span className="category-dot" style={{ background: category ? categoryColor(category.color) : 'var(--border)' }} />,
            'Category',
            loading ? '…' : category?.name || 'No category'
          )}
        {payers &&
          tile(
            'payer',
            payers.ids.length > 1 ? <GroupsNavIcon size={20} /> : <AvatarGlyph iconId={payer?.avatarIcon} name={payer?.name} size={20} />,
            'Paid by',
            loading ? '…' : payers.ids[0] ? payerNames(payers.ids, nameOf) : 'Nobody yet'
          )}
        {tile('date', <span className="mono">{toDay(date).getDate()}</span>, 'Date', dayName(date))}
        {tile('note', <NoteIcon size={20} />, 'Note', note.trim() || 'Add a note')}
      </div>
      {open === 'category' && <CategoryDrawer categories={categories} value={categoryId || null} onChange={onCategory} onClose={close} />}
      {open === 'payer' && (
        <PayerDrawer members={members} nameOf={nameOf} choice={payers} total={total} onChange={onPayers} onClose={close} />
      )}
      {open === 'date' && <DateDrawer value={date} onChange={onDate} onClose={close} />}
      {open === 'note' && <NoteDrawer value={note} onChange={onNote} onClose={close} />}
    </>
  )
}

function CategoryDrawer({ categories, value: before, onChange, onClose }) {
  const [value, setValue] = useState(before)
  const options = [
    { value: null, label: 'No category', color: 'var(--border)' },
    ...categories.map((c) => ({ value: c.id, label: c.name, color: categoryColor(c.color) })),
  ]
  function finish() {
    if (value !== before) onChange(value)
    onClose()
  }
  return (
    <Drawer title="Category" onClose={finish}>
      {(close) => (
        <>
          <Wheel label="Category" options={options} value={value} onChange={setValue} />
          <button type="button" className="btn-primary drawer-done" onClick={close}>
            Done
          </button>
        </>
      )}
    </Drawer>
  )
}

function DateDrawer({ value: before, onChange, onClose }) {
  const [value, setValue] = useState(before)
  const [calendar, setCalendar] = useState(false)
  const [options] = useState(() => wheelDays(before).map((day) => ({ value: day, label: dayName(day) })))
  function finish() {
    if (value !== before) onChange(value)
    onClose()
  }
  return (
    <Drawer title="Date" onClose={finish}>
      {(close) =>
        calendar ? (
          <MonthCalendar
            value={value}
            onPick={(day) => {
              setValue(day)
              close()
            }}
          />
        ) : (
          <>
            <Wheel label="Date" options={options} value={value} onChange={setValue} />
            <div className="drawer-actions">
              <button type="button" className="btn-secondary btn-with-icon" onClick={() => setCalendar(true)}>
                <CalendarIcon size={20} />
                Open calendar
              </button>
              <button type="button" className="btn-primary" onClick={close}>
                Done
              </button>
            </div>
          </>
        )
      }
    </Drawer>
  )
}

function NoteDrawer({ value: before, onChange, onClose }) {
  const [value, setValue] = useState(before)
  function finish() {
    if (value.trim() !== before.trim()) onChange(value.trim())
    onClose()
  }
  return (
    <Drawer title="Note" onClose={finish}>
      {(close) => (
        <>
          <textarea
            className="drawer-note"
            aria-label="Note"
            placeholder="What this was for, who was around…"
            rows={3}
            value={value}
            data-autofocus
            onChange={(e) => setValue(e.target.value)}
          />
          <button type="button" className="btn-primary drawer-done" onClick={close}>
            Done
          </button>
        </>
      )}
    </Drawer>
  )
}
