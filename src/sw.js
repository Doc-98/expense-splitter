// Custom Spesa service worker (compiled via vite-plugin-pwa `injectManifest`).
// Combines Workbox precaching + SPA navigation fallback + prompt-mode updates
// (`SKIP_WAITING` + `clientsClaim`) with Web Push notification handlers.
import { clientsClaim } from 'workbox-core'
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { registerPushHandlers } from './swPush'

// Claim open tabs once this worker activates so `controllerchange` fires when
// the user clicks "Reload to update" in Settings > Updates. Deliberately do NOT
// call `self.skipWaiting()` at top-level — `registerType: 'prompt'` relies on
// waiting until the explicit `SKIP_WAITING` message below arrives.
clientsClaim()

cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)

// SPA fallback to precached index.html for deep links (including URLs opened
// from push notifications like /groups/:groupId/bills/:billId).
try {
  const navHandler = createHandlerBoundToURL('/index.html')
  registerRoute(
    new NavigationRoute(navHandler, {
      denylist: [/^\/assets\//],
    })
  )
} catch {
  // Dev mode without a built index.html precache entry — ignore safely.
}

self.addEventListener('message', (event) => {
  if (event?.data?.type === 'SKIP_WAITING') {
    self.skipWaiting()
  }
})

registerPushHandlers(self)
