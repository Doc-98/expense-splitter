import { describe, expect, it } from 'vitest'
import { isIosSafari, shouldShowIosHint } from './iosInstallHint'

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
const IPAD_AS_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15'
const IPHONE_CHROME =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/123.0 Mobile/15E148 Safari/604.1'
const IPHONE_FIREFOX =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/124.0 Mobile/15E148 Safari/605.1.15'
const IPHONE_EDGE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 EdgiOS/123.0 Mobile/15E148 Safari/605.1.15'
const IPHONE_WEBVIEW =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'
const IPHONE_INSTAGRAM =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 320.0'
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0 Mobile Safari/537.36'

describe('isIosSafari', () => {
  it('accepts iPhone Safari', () => {
    expect(isIosSafari({ userAgent: IPHONE_SAFARI, maxTouchPoints: 5 })).toBe(true)
  })

  it('accepts iPadOS Safari reporting as a Mac, but only with touch', () => {
    expect(isIosSafari({ userAgent: IPAD_AS_MAC, maxTouchPoints: 5 })).toBe(true)
    expect(isIosSafari({ userAgent: IPAD_AS_MAC, maxTouchPoints: 0 })).toBe(false)
  })

  it('rejects other iOS browsers and in-app webviews', () => {
    for (const userAgent of [IPHONE_CHROME, IPHONE_FIREFOX, IPHONE_EDGE, IPHONE_WEBVIEW, IPHONE_INSTAGRAM]) {
      expect(isIosSafari({ userAgent, maxTouchPoints: 5 })).toBe(false)
    }
  })

  it('rejects non-iOS devices', () => {
    expect(isIosSafari({ userAgent: ANDROID_CHROME, maxTouchPoints: 5 })).toBe(false)
    expect(isIosSafari()).toBe(false)
  })
})

describe('shouldShowIosHint', () => {
  const base = { userAgent: IPHONE_SAFARI, maxTouchPoints: 5, standalone: false, displayModeStandalone: false, dismissed: false }

  it('shows in iOS Safari when not installed and not dismissed', () => {
    expect(shouldShowIosHint(base)).toBe(true)
  })

  it('hides when already running standalone, by either signal', () => {
    expect(shouldShowIosHint({ ...base, standalone: true })).toBe(false)
    expect(shouldShowIosHint({ ...base, displayModeStandalone: true })).toBe(false)
  })

  it('hides once dismissed', () => {
    expect(shouldShowIosHint({ ...base, dismissed: true })).toBe(false)
  })
})
