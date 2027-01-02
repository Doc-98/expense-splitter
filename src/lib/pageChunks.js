// The code of the pages that open with a movement (PageLink.jsx), which is
// downloaded the first time each is opened: App.jsx turns these into its
// lazy pages, and a tap fetches the page's before anything starts to move.
export const pageChunks = {
  settle: () => import('../pages/SettleUp'),
  history: () => import('../pages/History'),
  record: () => import('../pages/RecordPayment'),
  stats: () => import('../pages/GroupStats'),
  settings: () => import('../pages/GroupSettings'),
  pick: () => import('../pages/PickItems'),
  'your-stats': () => import('../pages/AccountStats'),
  'your-settings': () => import('../pages/Settings'),
}
