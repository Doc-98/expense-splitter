import { formatShortDate } from '../lib/billDate'
import BuyerPicker from './BuyerPicker'
import InlineEditable from './InlineEditable'

// The new bill page's details: who paid, who splits it, category, date and
// note. The same rows as a saved bill's own details panel
// (BillDetails.jsx), always open, and writing nothing until Save.
export default function NewBillDetails({
  group,
  members,
  categories,
  paidBy,
  onPaidBy,
  buyerIds,
  onToggleBuyer,
  onOnlyBuyer,
  categoryId,
  onCategory,
  date,
  onDate,
  note,
  onNote,
  avatarSize,
}) {
  return (
    <section className="bill-summary" aria-label="Details">
      <div className="bill-summary-body">
        {group && !group.is_personal && (
          <>
            <div className="detail-row">
              <span className="detail-row-label">Paid by</span>
              <select aria-label="Paid by" value={paidBy || ''} onChange={(e) => onPaidBy(e.target.value)}>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                    {m.isGuest ? ' (guest)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="detail-row" role="group" aria-label="Split with">
              <span className="detail-row-label">Split with</span>
              <BuyerPicker
                members={members}
                selectedIds={buyerIds}
                onToggle={onToggleBuyer}
                onOnly={onOnlyBuyer}
                avatarSize={avatarSize}
              />
            </div>
            {buyerIds.length === 0 && members.length > 0 && (
              <p className="item-warning">No one's splitting it yet, so it won't count in the settle-up.</p>
            )}
          </>
        )}
        {group && (
          <div className="detail-row">
            <span className="detail-row-label">Category</span>
            <select aria-label="Category" value={categoryId || ''} onChange={(e) => onCategory(e.target.value || null)}>
              <option value="">Uncategorized</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="detail-row">
          <span className="detail-row-label">Date</span>
          <InlineEditable
            className="mono item-editable"
            inputClassName="item-editable-input"
            inputType="date"
            value={date}
            display={formatShortDate(date)}
            onSave={onDate}
            ariaLabel="Bill date"
          />
        </div>
        <textarea
          className="bill-note"
          aria-label="Note"
          placeholder="Add a note"
          value={note}
          onChange={(e) => onNote(e.target.value)}
          rows={2}
        />
      </div>
    </section>
  )
}
