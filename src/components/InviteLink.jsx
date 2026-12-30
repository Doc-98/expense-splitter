import { useState } from 'react'
import { shareOrCopyText } from '../lib/shareText'
import { Fold, Note } from './SettingsParts'
import { ShareIcon } from './icons'

// Group settings > People: the link anyone can join the group with, to send
// or to be scanned from this screen.
export default function InviteLink({ inviteUrl, groupName, disabled = false }) {
  const [showsCode, setShowsCode] = useState(false)
  const [qrDataUrl, setQrDataUrl] = useState(null)
  const [status, setStatus] = useState(null)

  async function toggleCode() {
    const next = !showsCode
    setShowsCode(next)
    // Made the first time it's asked for, then kept.
    if (!next || qrDataUrl) return
    // Loaded on demand, so it can fail offline, or after a new version
    // replaced the file.
    try {
      const QRCode = await import('qrcode')
      setQrDataUrl(await QRCode.toDataURL(inviteUrl, { width: 220, margin: 1 }))
    } catch {
      setShowsCode(false)
      setStatus('Couldn’t load the QR code. Sharing the link still works.')
    }
  }

  async function share() {
    const result = await shareOrCopyText(inviteUrl, `Join ${groupName} on Spesa`)
    if (result === 'copied' || result === 'failed') {
      setStatus(result === 'copied' ? 'Copied to clipboard!' : 'Couldn’t share or copy the link: your browser blocked it.')
      setTimeout(() => setStatus(null), result === 'copied' ? 2000 : 4000)
    }
  }

  return (
    <>
      <div className="set-invite">
        <button type="button" className="set-main" onClick={share} disabled={disabled || !inviteUrl}>
          <ShareIcon size={18} />
          Share an invite link
        </button>
        <button
          type="button"
          className="set-main is-quiet"
          onClick={toggleCode}
          disabled={disabled || !inviteUrl}
          aria-expanded={showsCode}
          aria-controls="invite-code"
        >
          QR code
        </button>
      </div>
      <Note role="status" className="is-centred">
        {status}
      </Note>
      <Fold open={showsCode} id="invite-code">
        <div className="set-qr">
          {qrDataUrl ? <img src={qrDataUrl} alt="QR code to join this group" /> : <p className="muted">Generating QR code…</p>}
        </div>
      </Fold>
    </>
  )
}
