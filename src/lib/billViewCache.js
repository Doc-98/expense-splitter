import { createLruCache } from './lruCache'

// Cached full bill views (bill + payers, full items + item_shares, members,
// categories, group.is_personal) so visited bills stay readable offline after
// closing and reopening the PWA. Keyed by `${groupId}:${billId}`.
export const billViewCache = createLruCache(20, 'spesa-cache-bill-view')
