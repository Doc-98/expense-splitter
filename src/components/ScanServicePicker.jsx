import { getReceiptSettings } from '../lib/receiptSettings'
import { CheckIcon, CloudIcon, DeviceIcon, NetworkIcon } from './icons'

const BADGE_ICONS = { device: DeviceIcon, cloud: CloudIcon, network: NetworkIcon }

// Who reads this receipt. Asked for every scan on the new bill page,
// starting on the service used last time. One that isn't set up on this
// device offers "Set up" instead; one that can't read this kind of file
// says why.
export default function ScanServicePicker({ heading, services, selectedId, onSelect, onSetUp }) {
  const { lastScanStrategyId } = getReceiptSettings()
  // The ones that can read this right now come first.
  const usable = (s) => s.ready && !s.problem
  const ordered = [...services].sort((a, b) => usable(b) - usable(a))
  return (
    <section>
      <h2 className="new-bill-heading" id="scan-services-heading">
        {heading}
      </h2>
      <div className="svc-list" role="radiogroup" aria-labelledby="scan-services-heading">
        {ordered.map((s) => {
          const BadgeIcon = BADGE_ICONS[s.badge]
          const selected = s.id === selectedId
          const available = usable(s)
          const head = (
            <>
              <span className="provider-badge">
                <BadgeIcon size={18} />
              </span>
              <span className="provider-head-text">
                <strong>{s.name}</strong>{' '}
                <span>{s.problem || (available && s.id === lastScanStrategyId ? 'Used last time' : s.description)}</span>
              </span>
            </>
          )
          if (!s.ready) {
            return (
              <div key={s.id} className="svc is-off">
                {head}
                <button type="button" className="btn-link" aria-label={`Set up ${s.name}`} onClick={() => onSetUp(s.id)}>
                  Set up
                </button>
              </div>
            )
          }
          return (
            <label key={s.id} className={`svc ${selected ? 'is-on' : ''} ${available ? '' : 'is-off'}`}>
              <input
                type="radio"
                name="scan-service"
                className="provider-radio"
                checked={selected}
                disabled={!available}
                onChange={() => onSelect(s.id)}
              />
              {head}
              {selected && <CheckIcon size={18} className="provider-check" />}
            </label>
          )
        })}
      </div>
    </section>
  )
}
