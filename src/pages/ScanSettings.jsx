import { useSafeBack } from '../lib/useSafeBack'
import { usePageArrived } from '../lib/usePageArrived'
import ScanSettingsSection from '../components/ScanSettingsSection'
import BackButton from '../components/BackButton'

// A thin page wrapper around ScanSettingsSection — the actual UI/logic
// lives there now, shared with its collapsed form on the Settings page.
// This route stays around for the existing deep links straight here (see
// ScanReceiptButton.jsx's scan-method chip and CategorizeBills.jsx).
export default function ScanSettings() {
  usePageArrived()
  // Goes back to whatever page was actually open before this one — a bill
  // you were mid-scan on, the group page, wherever — rather than always
  // landing on the groups list regardless of where you came from (or home,
  // when this was opened directly — see useSafeBack.js).
  const goBack = useSafeBack('/')

  return (
    <div className="page">
      <header className="page-header">
        <BackButton onClick={goBack} />
        <h1>Scan settings</h1>
      </header>

      <ScanSettingsSection />

      <button type="button" className="btn-secondary confirm-btn" onClick={goBack}>
        Done
      </button>
    </div>
  )
}
