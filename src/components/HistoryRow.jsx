import { recordedText } from '../lib/paymentHistory'
import { UndoIcon } from './icons'

// One payment: a tap opens who recorded it and when, with Undo. `history` is
// what the page hands both looks (see History.jsx). `gone` folds it away.
export default function HistoryRow({ payment, history, gone = false, struck = false, children }) {
  const { openId, onToggle, onUndo, canUndo, allMembers, myUserId } = history
  const open = openId === payment.id && !struck
  return (
    <li className={`history-fold ${gone ? '' : 'is-shown'}`} inert={gone}>
      <div>
        <button type="button" className={`history-row ${struck ? 'is-struck' : ''}`} aria-expanded={open} onClick={() => onToggle(payment.id)}>
          {children}
        </button>
        <div className={`history-fold ${open ? 'is-shown' : ''}`} inert={!open}>
          <div>
            <div className="history-more">
              <span>{recordedText(payment, allMembers, myUserId)}</span>
              {canUndo && (
                <button type="button" className="history-undo" onClick={() => onUndo(payment)}>
                  <UndoIcon size={16} />
                  Undo
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </li>
  )
}
