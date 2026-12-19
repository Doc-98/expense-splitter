import { createLruCache } from './lruCache'

// Cached payment histories per group so History.jsx remains readable offline.
export const groupHistoryCache = createLruCache(5, 'spesa-cache-group-history')
