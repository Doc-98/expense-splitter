import AvatarGlyph from './AvatarGlyph'

// A debt that was just paid, on its way out of the list: the amount slides
// across to whoever it was owed to, "Paid" is stamped on it, and the row
// folds shut. Only a picture of what the message above the list says in
// words, so it's hidden from screen readers and has nothing to press.
export default function PaidDebtRow({ from, to, text, amount }) {
  return (
    <li className="paid-debt" aria-hidden="true" inert>
      <div className="paid-debt-inner">
        <div className="paid-debt-card">
          <span className="balance-avatar">
            <AvatarGlyph iconId={from?.avatarIcon} name={from?.name} size={17} />
          </span>
          <span className="paid-debt-track">
            <span className="paid-debt-text">{text}</span>
            <span className="paid-debt-slide">
              <span className="paid-debt-amount mono">{amount}</span>
            </span>
          </span>
          <span className="balance-avatar">
            <AvatarGlyph iconId={to?.avatarIcon} name={to?.name} size={17} />
          </span>
          <span className="paid-stamp">Paid</span>
        </div>
      </div>
    </li>
  )
}
