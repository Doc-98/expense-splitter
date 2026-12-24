import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { parseReceipt, currentStrategySummary } from '../lib/receipt-parsing'
import { receiptData } from '../lib/readablePhoto'
import { fetchPastCategories } from '../lib/fetchPastCategories'
import { fetchRenames } from '../lib/itemRenames'
import { RECEIPT_FILE_ACCEPT } from '../lib/receiptFile'
import { ScanIcon, ImportIcon, DeviceIcon, CloudIcon, NetworkIcon, SettingsIcon } from './icons'

const BADGE_ICONS = { device: DeviceIcon, cloud: CloudIcon, network: NetworkIcon }

// "Choose file" also takes a PDF or a saved email (RECEIPT_FILE_ACCEPT);
// "Take photo" stays image-only and always jumps straight to the camera
// (see the two separate <input>s below for why that split is two inputs,
// not one with a broader accept list).
export default function ScanReceiptButton({ scanning, setScanning, onScanned, onError, groupId, categories = [], title, disabled = false }) {
  const cameraInputRef = useRef(null)
  const browseInputRef = useRef(null)
  const [progress, setProgress] = useState(null)
  const [foundCount, setFoundCount] = useState(0)
  const { shortLabel, badge } = currentStrategySummary()
  const BadgeIcon = BADGE_ICONS[badge]

  async function handleFile(e) {
    const file = e.target.files?.[0]
    e.target.value = '' // allow re-selecting the same file next time
    if (!file) return

    setScanning(true)
    setProgress(null)
    setFoundCount(0)
    onError(null)

    try {
      const past = fetchPastCategories(groupId, categories)
      const renames = fetchRenames(groupId, title)
      const { base64, mediaType } = await receiptData(file)
      const categoryNames = categories.map((c) => c.name)
      const { items, total } = await parseReceipt(base64, mediaType, (p) => setProgress(Math.round(p * 100)), categoryNames, null, {
        onItems: (found) => setFoundCount(found.length),
        past,
        renames,
      })
      if (!items?.length) {
        throw new Error('No items found on that receipt — try a clearer photo, or add items manually.')
      }
      onScanned(items, total, badge === 'device')
    } catch (err) {
      onError(err.message || 'Could not read that receipt.')
    } finally {
      setScanning(false)
      setProgress(null)
    }
  }

  return (
    <div className="scan-row">
      {scanning ? (
        <p className="scan-status muted">
          Reading receipt…{progress !== null && ` ${progress}%`}
          {foundCount > 0 && ` · ${foundCount} ${foundCount === 1 ? 'item' : 'items'} so far`}
        </p>
      ) : (
        <div className="scan-buttons">
          <button
            type="button"
            className="btn-secondary"
            disabled={disabled}
            onClick={() => cameraInputRef.current?.click()}
          >
            <ScanIcon size={18} />
            Take photo
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={disabled}
            onClick={() => browseInputRef.current?.click()}
          >
            <ImportIcon size={18} />
            Choose file
          </button>
        </div>
      )}
      {/* Restricted to images, with capture set, so this one always jumps
          straight to the camera. iOS drops its own "Take Photo"/"Photo
          Library" shortcuts the moment accept includes a non-image type —
          which is exactly why this can't just be one input with a wider
          accept list; browsing needs its own, unrestricted one below. */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFile}
        style={{ display: 'none' }}
      />
      <input
        ref={browseInputRef}
        type="file"
        accept={RECEIPT_FILE_ACCEPT}
        onChange={handleFile}
        style={{ display: 'none' }}
      />
      {/* Badge matches the same icon this strategy gets on its own row in
          ScanSettingsSection.jsx's provider picker — so what's shown here
          visually points back to where it's actually configured, rather
          than a bare "change" text link next to a description that used
          to spell out the whole Scan Settings blurb inline. */}
      <div className="scan-method-chip">
        <span className="scan-method-chip-left">
          <span className="scan-method-badge">
            <BadgeIcon size={15} />
          </span>
          {shortLabel}
        </span>
        <Link to="/scan-settings" className="icon-btn" aria-label="Change scan method" title="Change scan method">
          <SettingsIcon size={18} />
        </Link>
      </div>
    </div>
  )
}
