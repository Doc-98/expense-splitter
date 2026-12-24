import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { execSync } from 'node:child_process'
import { findLatestVersion } from './src/lib/versionFromCommit.js'

// The app's version number is derived from git, not hand-maintained: every
// PR merged into this repo is squash-merged, and GitHub always appends
// " (#123)" to a squash-merge's own commit subject, so the most recent
// commit already names its own PR number. Walking recent subjects (newest
// first) until one has a PR number means the version can never drift from
// what's actually shipped — see src/lib/versionFromCommit.js for the actual
// extraction logic (kept there, pure and unit-tested, independent of git).
// Falls back to 'dev' for a shallow checkout or a repo with no matching
// history (e.g. a fresh clone with no git dir at all).
function readAppVersion() {
  try {
    const log = execSync('git log --pretty=%s -50', { encoding: 'utf-8' })
    const subjects = log.split('\n').filter(Boolean)
    return findLatestVersion(subjects) || 'dev'
  } catch {
    return 'dev'
  }
}

// https://vite.dev/config/
export default defineConfig({
  define: {
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(readAppVersion()),
  },
  build: {
    rolldownOptions: {
      output: {
        // Stable vendor chunks: React (+ the router) and the Supabase client
        // change far less often than the app's own code, so splitting them
        // out of the entry chunk means a deploy that only touches app code
        // leaves these cached (both by the browser and by the service
        // worker's precache, which re-downloads only files whose hash
        // changed). Secondary pages are already their own chunks via
        // React.lazy in App.jsx; this keeps what's left of the entry small.
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler|cookie|set-cookie-parser)[\\/]/,
              priority: 20,
            },
            {
              name: 'vendor-supabase',
              test: /[\\/]node_modules[\\/](@supabase[\\/]|tslib[\\/]|iceberg-js[\\/])/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
  plugins: [
    react(),
    VitePWA({
      // Was 'autoUpdate' — a new deployed version used to take over silently
      // in the background with no way to see or trigger it. 'prompt' instead
      // leaves a new service worker waiting until something explicitly
      // activates it, which is what makes the Settings > Updates section's
      // "Check for updates" / "Reload to update" actually mean something
      // (see src/components/SettingsUpdatesSection.jsx's useRegisterSW call)
      // rather than almost always just reporting "up to date" because the
      // update had already silently applied before anyone looked.
      registerType: 'prompt',
      // Custom service worker (src/sw.js) so we can attach Web Push (`push`
      // and `notificationclick`) listeners alongside Workbox precaching.
      // Preserves `registerType: 'prompt'` semantics: src/sw.js only calls
      // self.skipWaiting() upon receiving a `SKIP_WAITING` message from
      // Settings > Updates, paired with clientsClaim() so controllerchange
      // still fires and reloads open tabs.
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.js',
      includeAssets: ['favicon.svg'],
      injectManifest: {
        // Default globPatterns only picks up .js, not .mjs — which is
        // exactly what pdfText.js's `?url` import of pdfjs-dist's worker
        // script emits as its own separate built asset (referenced only by
        // URL string, so it's invisible to the default JS-module scan).
        // woff2: the self-hosted fonts (src/fonts.css) — precached so the
        // installed app keeps its typefaces offline instead of falling back
        // to Georgia and the system font.
        globPatterns: ['**/*.{js,mjs,css,html,ico,png,svg,webmanifest,woff2}'],
        // The HEIC converter (src/lib/readablePhoto.js): 3 MB that most people
        // never need, so it's downloaded when it's needed instead.
        globIgnores: ['**/node_modules/**/*', '**/heic-to-*.js'],
      },
      manifest: {
        name: 'Spesa - Expense Splitter',
        short_name: 'Spesa',
        description: 'Split receipts and expenses with your group, in real time.',
        theme_color: '#2A6253',
        background_color: '#FAF9F6',
        display: 'standalone',
        start_url: '/',
        // Generated from the Fraunces 600 "S" (outlined, so no font is
        // needed to draw it) on --accent. "any": rounded corners on a
        // transparent ground; "maskable": full-bleed, for launchers that
        // crop icons to their own shape (the glyph sits well inside the
        // 80% safe zone). public/apple-touch-icon.png is the 180px iOS one.
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      }
    })
  ],
})
