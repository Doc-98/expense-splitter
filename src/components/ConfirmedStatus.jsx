import { CheckIcon } from './icons'

// "It worked", said back after something is saved: the green success
// message with a tick that settles into place. For a saved action only;
// news that isn't a success (a bill someone else deleted) stays a plain
// .status-success line.
export default function ConfirmedStatus({ children }) {
  return (
    <p className="status-success status-confirmed" role="status">
      <CheckIcon size={16} className="status-confirmed-icon" />
      <span>{children}</span>
    </p>
  )
}
