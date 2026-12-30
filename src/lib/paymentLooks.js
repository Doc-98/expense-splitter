import { savedLook } from './savedLook'

// How Record a payment and History look (Settings > Secret). Per-device
// display preferences like the opening animation: localStorage only, never
// the account.
//   payment: 'faces', the two people face to face; 'slip', a receipt that
//     fills in; 'circle', everyone in a ring.
//   history: 'months', a card per month and a row of faces to filter by;
//     'roll', one long receipt.
export const PAYMENT_LOOKS = ['faces', 'slip', 'circle']
export const HISTORY_LOOKS = ['months', 'roll']

export const { get: getPaymentLook, set: setPaymentLook } = savedLook('spesa-payment-look', PAYMENT_LOOKS)
export const { get: getHistoryLook, set: setHistoryLook } = savedLook('spesa-history-look', HISTORY_LOOKS)
