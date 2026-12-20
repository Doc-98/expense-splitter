import { createLruCache } from './lruCache'

// Cached shared group budgets settings per group ({ enabled, budgets, categories, isAdmin }).
export const groupBudgetsCache = createLruCache(5, 'spesa-cache-group-budgets')
