import { createLruCache } from './lruCache'

// Shared by GroupPeopleSection.jsx and the overview (settingsGlance.js).
// Capped at 5
// groups, same reasoning as groupViewCache.js — someone bouncing between a
// few groups' settings in one session shouldn't accumulate an ever-growing
// cache. See prefetchGroupSettings.js for the shared fetch this is written
// from, and GroupView.jsx for where the prefetch actually fires.
export const groupRosterCache = createLruCache(5, 'spesa-cache-group-roster')
