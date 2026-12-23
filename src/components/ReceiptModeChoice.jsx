import { CheckIcon, FileIcon, ReceiptIcon } from './icons'

const MODES = [
  { id: 'each', title: 'A bill for each', hint: 'You check and save them one by one', Icon: ReceiptIcon },
  { id: 'one', title: 'One bill', hint: 'All the items go in the same list', Icon: FileIcon },
]

// Several receipts were added: one bill with everything, or a bill for each?
export default function ReceiptModeChoice({ mode, onChange }) {
  return (
    <section>
      <h2 className="new-bill-heading" id="receipt-mode-heading">
        What are they?
      </h2>
      <div className="svc-list" role="radiogroup" aria-labelledby="receipt-mode-heading">
        {MODES.map(({ id, title, hint, Icon }) => (
          <label key={id} className={`svc ${mode === id ? 'is-on' : ''}`}>
            <input
              type="radio"
              name="receipt-mode"
              className="provider-radio"
              checked={mode === id}
              onChange={() => onChange(id)}
            />
            <span className="provider-badge">
              <Icon size={18} />
            </span>
            <span className="provider-head-text">
              <strong>{title}</strong> <span>{hint}</span>
            </span>
            {mode === id && <CheckIcon size={18} className="provider-check" />}
          </label>
        ))}
      </div>
    </section>
  )
}
