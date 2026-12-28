import { useLayoutEffect, useRef } from 'react'
import { Outlet, useMatch, useParams } from 'react-router-dom'
import GroupView from './GroupView'
import ErrorBoundary from '../components/ErrorBoundary'
import FloatingBillButtons from '../components/FloatingBillButtons'
import NoBillOpen from '../components/NoBillOpen'
import { useQueuedBill } from '../lib/receiptQueue'
import { SPLIT_MEDIA_QUERY, useMediaQuery } from '../lib/useMediaQuery'

// The one route element for both /groups/:groupId and
// /groups/:groupId/bills/:billId (see App.jsx), so the group page stays
// mounted while bills open and close beside it: no reload, no lost scroll
// position or filters.
//
// On a phone (or anything narrower than SPLIT_MEDIA_QUERY) this renders
// exactly one page, as before: the bill when one is open, else the group.
// On a wide screen the group's bill list sits on the left and the open
// bill (the child route, via <Outlet>) on the right, each scrolling on its
// own; with no bill open the right pane says how to open one, and takes a
// dropped receipt (NoBillOpen.jsx).
//
// On a phone the list goes while a bill is open, so where you were in it
// (`place`, its page and scroll) is kept here for when it comes back. A bill
// always opens at its top, on either.
//
// The new bill page (/groups/:groupId/bills/new) opens the same way, as if
// "new" were the open bill. The floating buttons belong to the group page,
// so they go whenever that does, and while a new bill, or one saved from a
// queue of receipts still being added, is already open.
export default function GroupSplit() {
  const wide = useMediaQuery(SPLIT_MEDIA_QUERY)
  const billMatch = useMatch('/groups/:groupId/bills/:billId')
  const activeBillId = billMatch?.params.billId ?? null
  const { groupId } = useParams()
  const inQueue = Boolean(useQueuedBill(activeBillId))
  const place = useRef(null)
  const detail = useRef(null)
  useLayoutEffect(() => {
    if (wide) detail.current.scrollTop = 0
    else if (activeBillId && window.scrollY > 0) window.scrollTo(0, 0)
  }, [wide, activeBillId])

  // One unified tree with stable keyed wrappers keeps GroupView (and any
  // open draft sheet or typed input inside it) mounted across the 1024px
  // breakpoint when no bill is open, and keeps the open bill's <Outlet>
  // mounted when a bill is open. On a phone the bill still gets its own
  // error boundary keyed by bill, same as the wide layout's detail pane:
  // a crashing bill only takes down its pane and resets as soon as
  // another bill opens.
  return (
    <div className={wide ? 'group-split' : undefined}>
      {(wide || !activeBillId) && (
        <div key="list" className={wide ? 'group-split-list' : undefined}>
          {/* Only one page's print recap at a time: the open bill's when
              there is one, else the group's own. */}
          <GroupView activeBillId={wide ? activeBillId : null} printable={!activeBillId} place={place} />
        </div>
      )}
      {(wide || activeBillId) && (
        <div
          key="detail"
          ref={detail}
          className={wide ? 'group-split-detail' : undefined}
          data-own-keys={wide ? '' : undefined}
        >
          {activeBillId ? (
            // Keyed by bill, so switching bills starts the bill page fresh
            // (its own drafts and open rows) exactly as navigating between
            // two separate bill pages always has. Its own error boundary, so
            // a bill that crashes while rendering only takes down this pane —
            // the bill list beside it keeps working, and picking another
            // bill (a new resetKey) clears the error.
            <ErrorBoundary resetKey={activeBillId}>
              <Outlet key={activeBillId} />
            </ErrorBoundary>
          ) : (
            <NoBillOpen key={groupId} groupId={groupId} />
          )}
        </div>
      )}
      {(wide ? activeBillId !== 'new' && !inQueue : !activeBillId) && (
        <FloatingBillButtons key="add" groupId={groupId} billOpen={Boolean(activeBillId)} />
      )}
    </div>
  )
}
