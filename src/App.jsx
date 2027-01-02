import { useEffect, useRef, useState, lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { AuthProvider } from './context/AuthProvider'
import { useAuth } from './context/AuthContext'
import { ThemeProvider } from './context/ThemeProvider'
import { InkProvider } from './context/InkProvider'
import { CurrencyProvider } from './context/CurrencyProvider'
import AppHeader from './components/AppHeader'
import OfflineBanner from './components/OfflineBanner'
import LaunchAnimation from './components/LaunchAnimation'
import InstallPrompt from './components/InstallPrompt'
import PwaUpdater from './components/PwaUpdater'
import ErrorBoundary from './components/ErrorBoundary'
import GroupCurrencyRoute from './components/GroupCurrencyRoute'
import PerGroup from './components/PerGroup'
import { PageSkeleton } from './components/Skeleton'
import { useShownPage } from './lib/browserMoves'
import { useIgnoreStrayDrops } from './lib/fileDrop'
import { getLaunchLook } from './lib/launchPreference'
import { pageChunks } from './lib/pageChunks'
import { isPageLoading, MAX_PAGE_WAIT_MS } from './lib/launchGate'
import { savePendingRedirect, takePendingRedirect } from './lib/pendingRedirect'
import { takeSeat } from './lib/takeSeat'
import { sanitizeNotificationUrl } from './swPush'
// The core of the app — signing in, the groups list, a group and its bills
// (GroupSplit lays the bill out beside the list), adding one — stays in the main bundle
// so opening the app and moving between groups and bills never waits on a
// download. Everything below it is lazy-loaded.
import Login from './pages/Login'
import ResetPassword from './pages/ResetPassword'
import Groups from './pages/Groups'
import GroupSplit from './pages/GroupSplit'
import BillView from './pages/BillView'
import NewBill from './pages/NewBill'

// Secondary pages: each its own chunk, fetched the first time someone opens
// it (and precached by the service worker, so after the first visit it's
// instant offline too). Keeps their code — and whatever only they import —
// out of the main entry chunk every cold start has to download and parse.
const SettleUp = lazy(pageChunks.settle)
const History = lazy(pageChunks.history)
const RecordPayment = lazy(pageChunks.record)
const JoinGroup = lazy(() => import('./pages/JoinGroup'))
const ClaimGuest = lazy(() => import('./pages/ClaimGuest'))
const About = lazy(() => import('./pages/About'))
const Guide = lazy(() => import('./pages/Guide'))
const GroupSettings = lazy(pageChunks.settings)
const GroupStats = lazy(pageChunks.stats)
const AccountStats = lazy(pageChunks['your-stats'])
const PickItems = lazy(pageChunks.pick)
const PickByLink = lazy(() => import('./pages/PickByLink'))
const MonthStory = lazy(() => import('./pages/MonthStory'))
const ScanSettings = lazy(() => import('./pages/ScanSettings'))
const Settings = lazy(pageChunks['your-settings'])

// A one-time-use flow for most people — kept out of the main bundle
// entirely (same reasoning as lazy-loading Tesseract.js) so its code, and
// the CSV/Splitwise parsing logic it pulls in, is only fetched by whoever
// actually opens it.
const ImportBills = lazy(() => import('./pages/ImportBills'))
const MoneyBills = lazy(() => import('./pages/MoneyBills'))
// Same reasoning as ImportBills above — a wizard almost nobody opens more
// than once, right after a big import.
const CategorizeBills = lazy(() => import('./pages/CategorizeBills'))
// Same reasoning again, plus this one's own bank-statement-parsing module
// (two more AI provider calls) — no reason for anyone who never touches
// the Personal space's bank import to pay for any of it.
const ImportBankStatement = lazy(() => import('./pages/ImportBankStatement'))

// `bare`: a page that takes the whole screen, without the app's header.
function RequireAuth({ children, bare = false }) {
  const { session } = useAuth()
  const location = useLocation()

  // The launch animation (Launch, below) covers the screen for this; this is
  // what a screen reader hears.
  if (session === undefined) {
    return (
      <p className="visually-hidden" role="status">
        Loading Spesa…
      </p>
    )
  }

  if (session === null) {
    savePendingRedirect(location.pathname)
    return <Navigate to="/login" replace />
  }

  // The Suspense boundary sits inside RequireAuth, below the header, so a
  // lazy page still downloading shows a page skeleton under the real
  // header rather than blanking the whole screen.
  return (
    <>
      {!bare && <AppHeader />}
      {!bare && <OfflineBanner />}
      <Suspense fallback={<PageSkeleton />}>{children}</Suspense>
    </>
  )
}

// A refresh, unlike opening the app, shows only the still logo.
function isPageRefresh() {
  return window.performance?.getEntriesByType?.('navigation')[0]?.type === 'reload'
}

// Covers the app once, while it opens: until we know who's signed in and the
// page they land on has its data (or has kept us waiting long enough).
function Launch() {
  const { session } = useAuth()
  const [look, setLook] = useState(() => (isPageRefresh() ? 'still' : getLaunchLook()))
  const knownSinceRef = useRef(null)
  useEffect(() => {
    if (session !== undefined) knownSinceRef.current ??= Date.now()
  }, [session])

  if (!look) return null
  return (
    <LaunchAnimation
      look={look}
      isReady={() =>
        knownSinceRef.current !== null &&
        (!isPageLoading() || Date.now() - knownSinceRef.current > MAX_PAGE_WAIT_MS)
      }
      onDone={() => setLook(null)}
    />
  )
}

function Shell() {
  const { session } = useAuth()
  useIgnoreStrayDrops()
  useShownPage()
  const navigate = useNavigate()
  const location = useLocation()

  // Whenever a session appears — whether from a password sign-in, clicking a
  // magic-link email, or confirming a new account by email — check if we
  // owe the person a trip back to wherever they originally tried to go
  // (e.g. an invite link) and finish that journey automatically; otherwise
  // a signed-in person on /login goes to their groups. The one place that
  // navigates after sign-in (Login.jsx itself doesn't), so the two can't
  // race each other to different pages.
  //
  // Skipped on /reset-password specifically: confirming a password-reset
  // link also makes a session appear (a temporary "recovery" one — see
  // ResetPassword.jsx), but that's not really "signing in," and this
  // effect firing there would yank someone away mid-task to whatever
  // redirectAfterLogin happens to still be sitting in storage from some
  // earlier, unrelated, never-finished login attempt — before they ever
  // get to actually set their new password.
  useEffect(() => {
    if (!session || location.pathname === '/reset-password') return
    if (location.pathname === '/login') takeSeat()
    const next = takePendingRedirect()
    if (next) navigate(next, { replace: true })
    else if (location.pathname === '/login') navigate('/', { replace: true })
  }, [session, navigate, location.pathname])

  // Clicking a Web Push notification while Spesa is already open sends a
  // PUSH_NAVIGATE message from src/sw.js so React Router transitions smoothly
  // without a full page reload.
  useEffect(() => {
    const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : null
    if (!sw || typeof sw.addEventListener !== 'function') return undefined
    function onServiceWorkerMessage(event) {
      const data = event?.data
      if (data?.type !== 'PUSH_NAVIGATE' || typeof data.url !== 'string') return
      navigate(sanitizeNotificationUrl(data.url))
    }
    sw.addEventListener('message', onServiceWorkerMessage)
    return () => sw.removeEventListener('message', onServiceWorkerMessage)
  }, [navigate])

  return (
    <>
      {/* Both mounted above the routes, not inside RequireAuth — active on
          any page (signed in or not), not just once someone's past login,
          and surviving navigation as persistent components rather than
          remounting (and, for InstallPrompt, re-running its own "have I
          already shown this" check) on every route change. */}
      <Launch />
      {/* Somebody who only scanned a bill's code isn't asked to install it. */}
      {!location.pathname.startsWith('/pick/') && <InstallPrompt />}
      <PwaUpdater />
      <ErrorBoundary resetKey={location.pathname}>
        <Routes>
          <Route path="/login" element={<Login />} />
          {/* Not behind RequireAuth, on purpose — a person lands here straight
              from an emailed link, not through the normal signed-in flow, and
              RequireAuth's own session===null case would just bounce them to
              /login with no explanation. ResetPassword.jsx handles all three
              states of its own (still-loading / invalid-or-expired link /
              ready) itself, with a message that actually says which. */}
          <Route path="/reset-password" element={<ResetPassword />} />
          {/* From a scanned code, with or without an account. */}
          <Route path="/pick/:link" element={<Suspense fallback={<PageSkeleton />}><PickByLink /></Suspense>} />
          <Route path="/join/:code" element={<RequireAuth><JoinGroup /></RequireAuth>} />
          <Route path="/claim/:token" element={<RequireAuth><ClaimGuest /></RequireAuth>} />
          <Route path="/about" element={<RequireAuth><About /></RequireAuth>} />
          <Route path="/guide" element={<RequireAuth><Guide /></RequireAuth>} />
          <Route path="/stats" element={<RequireAuth><AccountStats /></RequireAuth>} />
          {/* The graphs had pages of their own until they joined the stats. */}
          <Route path="/stats/graphs" element={<Navigate to="/stats" replace />} />
          <Route path="/stats/month" element={<RequireAuth bare><MonthStory /></RequireAuth>} />
          <Route path="/scan-settings" element={<RequireAuth><ScanSettings /></RequireAuth>} />
          <Route path="/settings" element={<RequireAuth><Settings /></RequireAuth>} />
          <Route path="/" element={<RequireAuth><Groups /></RequireAuth>} />
          <Route path="/bills/new" element={<RequireAuth><NewBill /></RequireAuth>} />
          {/* Every group route shares GroupCurrencyRoute so all money figures
              inside the group format in that group's stored currency_code. */}
          <Route path="/groups/:groupId" element={<GroupCurrencyRoute />}>
            {/* The group page and a bill share one layout route, so on a wide
                screen the bill opens beside the list instead of replacing it
                (see GroupSplit.jsx). */}
            <Route element={<RequireAuth><GroupSplit /></RequireAuth>}>
              <Route index element={null} />
              <Route path="bills/new" element={<NewBill />} />
              <Route path="bills/:billId" element={<BillView />} />
            </Route>
            <Route path="bills/:billId/pick" element={<RequireAuth><PickItems /></RequireAuth>} />
            <Route path="settle-up" element={<RequireAuth><SettleUp /></RequireAuth>} />
            <Route path="history" element={<RequireAuth><History /></RequireAuth>} />
            <Route path="record-payment" element={<RequireAuth><RecordPayment /></RequireAuth>} />
            <Route path="settings" element={<RequireAuth><GroupSettings /></RequireAuth>} />
            <Route path="stats" element={<RequireAuth><GroupStats /></RequireAuth>} />
            <Route path="stats/graphs" element={<Navigate to="../stats" replace />} />
            <Route element={<PerGroup />}>
              <Route path="import" element={<RequireAuth><ImportBills /></RequireAuth>} />
              <Route path="payments-among-bills" element={<RequireAuth><MoneyBills /></RequireAuth>} />
              <Route path="import-bank-statement" element={<RequireAuth><ImportBankStatement /></RequireAuth>} />
              <Route path="categorize" element={<RequireAuth><CategorizeBills /></RequireAuth>} />
            </Route>
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </ErrorBoundary>
    </>
  )
}

export default function App() {
  return (
    <ThemeProvider>
      <CurrencyProvider>
        <AuthProvider>
          <BrowserRouter>
            <InkProvider>
              <Shell />
            </InkProvider>
          </BrowserRouter>
        </AuthProvider>
      </CurrencyProvider>
    </ThemeProvider>
  )
}
