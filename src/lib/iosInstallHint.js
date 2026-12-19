// Whether to show the "Share → Add to Home Screen" hint: only in real iOS /
// iPadOS Safari, and only while not already running as an installed app.
// Safari never fires `beforeinstallprompt`, so this is the one install path
// it has (see InstallPrompt.jsx).
export const IOS_HINT_DISMISSED_KEY = 'spesa-ios-install-hint-dismissed'

// Other iOS browsers (Chrome, Firefox, Edge, Opera, DuckDuckGo, Google app)
// and in-app webviews either can't add to the home screen the same way or
// put it somewhere else, so the Safari-specific wording would be wrong.
const NOT_SAFARI = /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|DuckDuckGo|GSA\/|FBAN|FBAV|Instagram|Line\/|MicroMessenger|Snapchat|Twitter|; wv\)/i

export function isIosSafari({ userAgent = '', maxTouchPoints = 0 } = {}) {
  const iPhoneOrPad = /iPhone|iPad|iPod/.test(userAgent)
  // iPadOS 13+ reports itself as a Mac; a real Mac has no multi-touch.
  const iPadAsMac = /Macintosh/.test(userAgent) && maxTouchPoints > 1
  if (!iPhoneOrPad && !iPadAsMac) return false
  if (NOT_SAFARI.test(userAgent)) return false
  // Real Safari carries both; webviews drop the "Safari/" token.
  return /Version\/[\d.]+/.test(userAgent) && /Safari\//.test(userAgent)
}

export function isStandaloneDisplay({ standalone, displayModeStandalone = false } = {}) {
  return standalone === true || displayModeStandalone === true
}

export function shouldShowIosHint({ userAgent, maxTouchPoints, standalone, displayModeStandalone, dismissed }) {
  if (dismissed) return false
  if (isStandaloneDisplay({ standalone, displayModeStandalone })) return false
  return isIosSafari({ userAgent, maxTouchPoints })
}

// Reads the real browser environment for shouldShowIosHint().
export function readIosHintEnvironment() {
  let dismissed = false
  try {
    dismissed = Boolean(localStorage.getItem(IOS_HINT_DISMISSED_KEY))
  } catch {
    // Storage blocked — treated as not dismissed, same as InstallPrompt's own.
  }
  return {
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    standalone: navigator.standalone,
    displayModeStandalone: Boolean(window.matchMedia?.('(display-mode: standalone)').matches),
    dismissed,
  }
}
