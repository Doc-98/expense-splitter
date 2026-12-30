// How Record a payment and History look (Settings > Secret). Per-device
// display preferences like the opening animation: localStorage only, never
// the account.
//   payment: 'faces', the two people face to face; 'slip', a receipt that
//     fills in; 'circle', everyone in a ring.
//   history: 'months', a card per month and a row of faces to filter by;
//     'roll', one long receipt.
export const PAYMENT_LOOKS = ['faces', 'slip', 'circle']
export const HISTORY_LOOKS = ['months', 'roll']

// The first look is the default.
function savedLook(key, looks) {
  // The one picked, when the device wouldn't keep it: until a refresh.
  let unsaved = null
  const known = (look) => (looks.includes(look) ? look : looks[0])
  return {
    get() {
      if (unsaved) return unsaved
      try {
        return known(localStorage.getItem(key))
      } catch {
        return looks[0]
      }
    },
    set(look) {
      const next = known(look)
      try {
        localStorage.setItem(key, next)
        unsaved = null
      } catch {
        unsaved = next
      }
      return next
    },
  }
}

export const { get: getPaymentLook, set: setPaymentLook } = savedLook('spesa-payment-look', PAYMENT_LOOKS)
export const { get: getHistoryLook, set: setHistoryLook } = savedLook('spesa-history-look', HISTORY_LOOKS)
