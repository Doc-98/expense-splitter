import { recordedText, turnedText } from '../lib/paymentHistory'
import { UndoIcon } from './icons'

// One payment: a tap opens who recorded it and when, with Undo. One that was a
// bill says so, and can be one again (lib/turnedBills.js). `history` is what
// the page hands both looks (see History.jsx). `gone` folds it away.
export default function HistoryRow({ payment, history, gone = false, struck = false, children }) {
  const { openId, onToggle, onUndo, onTurnBack, canUndo, allMembers, myUserId } = history
  const was = payment.turned_bills
  const open = openId === payment.id && !struck
  return (
    <li className={`history-fold ${gone ? '' : 'is-shown'}`} inert={gone}>
      <div>
        <button type="button" className={`history-row ${struck ? 'is-struck' : ''}`} aria-expanded={open} onClick={() => onToggle(payment.id)}>
          {children}
        </button>
        <div className={`history-fold ${open ? 'is-shown' : ''}`} inert={!open}>
          <div>
            <div className={`history-more ${was ? 'is-turned' : ''}`}>
              <span>{was ? turnedText(was, allMembers, myUserId) : recordedText(payment, allMembers, myUserId)}</span>
              {canUndo && (
                <button type="button" className="history-undo" onClick={() => (was ? onTurnBack(payment) : onUndo(payment))}>
                  <UndoIcon size={16} />
                  {was ? 'Turn back into a bill' : 'Undo'}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </li>
  )
}
