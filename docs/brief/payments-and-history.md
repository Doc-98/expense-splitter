# Record a payment and History: a default look for each, and others to switch to

**Branch:** claude/motion-and-polish · **Implements:** Claude · **Black-box tests and review:** Antigravity
**Areas:** frontend / lib, no migration · **Claimed shared files:** `WHATS_NEW`, `docs/design-system/`

Covers everything on the branch since #117 (`e663254`). Written after the build, from the owner's decisions and the approved mock-ups.

## Goal
Recording a payment was two dropdowns and a text box, and History a flat list. Now the payment page shows who gives money to whom and what that
settles, and History says what you received and paid, month by month.

## Decisions already made
Owner, 2026-12-30:
- Record a payment is **Face to face** by default; **Slip** and **Circle** are built too.
- History is **By month** by default; **Till roll** is built too.
- The look is picked per device, in the secret settings section (`launch-animation.md`, points 12 to 15). It replaces the setting
  "Record a payment layout" in Settings > Layout, which is gone.
- An icon button swaps the two people. "All of it" is a button.

Chosen by Claude while building, open to change: tap and "Undo" replace swiping a payment to undo it; "Show earlier payments" replaces the page
numbers; above 12 people the circle is shown face to face.

## Behaviour
### Record a payment, whichever look
1. The page starts from who owes whom: if you owe exactly one person, you paying them. If you owe nobody and exactly one person owes you, them paying
   you. If there are several, or the only one has left the group, your side is filled in and the other is empty. If you owe nobody and nobody owes you, you're the one paying and the other
   side is empty. Nobody who left the group is suggested.
2. The suggestion comes once. Balances that arrive after you've picked somebody or typed an amount change neither side.
3. With one side empty, up to three real debts that would fill it are buttons, biggest first. Above them: "Paying you back?" (you're getting it),
   "Paying Marta back?" (somebody else is), or "Paying back?" (the empty side is who got it). A button is named "Luca paid you €44.15", and fills in both the side
   and the amount. With no such debt: "Who got it?", "Who paid?", or "Who paid whom?" with both sides empty.
4. With both sides filled, a line (a `status`) says where **the one paying** stands with the whole group, not with the other person:
   - no amount yet: "You owe €44.15 in total", "Luca owes €44.15 in total", "You are owed €62.35", "Marta is even"
   - with an amount: "After this you'll still owe €24.15", "After this Luca will still owe €24.15", "After this you'll be owed €5.00",
     "After this you're even", "After this Luca is even"
   - nothing while the balances aren't known (`paymentNote` gives null for a `balance` of null). `even` is true only for a payment that settles it.
5. **"All of it €44.15"** is there only when the one paying owes the other something. It fills in that amount, and goes away once the amount is exactly that.
6. The amount takes sums ("10+5" is 15) and is rounded to the cent.
7. The button at the bottom says "Record payment", and "Record €20.00" once both sides and an amount above zero are there. It's disabled until then,
   and while saving, when it says "Recording…".
8. Saving inserts one row in `payments`: `group_id`, `from_member`, `to_member`, `amount`, `created_by`. Pressing twice saves once. A failure shows its message and keeps
   everything as it was.
9. Afterwards the group page opens with the notice "Payment recorded. Luca paid you €20.00.". Leaving while it's being saved doesn't
   bring you back or move you.
10. **Offline** the button says "Save payment draft", and the payment is kept to send later; the notice is "Payment saved offline — will sync when you reconnect.".
    In a group whose people aren't saved on this device, the form is disabled.
11. People who left are offered only after "Show people who’ve left", and their names then end in "(left)" in the drawer. The circle has no drawer: there they have just their name.

### Face to face
12. Two buttons, "Luca paid. Change" and "You got it. Change", or "Choose who paid" / "Choose who got it" while empty. Each opens a drawer, "Who paid?" or
    "Who got it?", with everyone and where they stand: "owes €44.15", "is owed €62.35", "even", and for you "owe …" and "owed …". Whoever is on the other side says "paying" or "getting it".
13. A choice counts once the drawer has closed. Picking whoever is on the other side swaps the two.
14. "Swap who paid and who got it" swaps them, also with one side empty, and keeps the amount. It's disabled with both empty.

### Slip
15. The same drawer, buttons, swap and "All of it" on a receipt, with the group's name, today's date and the sentence "Luca paid you" ("Who paid who" while empty).
16. The sum replaces the line of point 4: "Luca owes €44.15", "This payment -€20.00", "Luca will owe €24.15". For somebody who doesn't owe, the payment has a plus: "You are owed
    €10.00", "This payment +€5.00", "You will be owed €15.00". Without an amount the payment is "–".

### Circle
17. Everyone is a button in the group "Who paid, then who got it", you first, each with a balance: "-€44.15", "+€62.35" or "even".
18. The first tap picks who paid, the second who got it. With both picked, a tap starts again with that person paying. Tapping the only one picked clears them, whichever side they're on.
19. The heading says it: "Who paid?", "Luca paid…", "Who paid you?", "Luca paid you".
20. Dragging from one person to another picks both; letting go anywhere else changes nothing. A second finger, anywhere, ends the first one's drag and starts none. Nothing can be dragged while saving.
21. With more than 12 people shown, the page is face to face. That can happen on "Show people who’ve left".

### History, whichever look
22. Every payment of the group is listed, newest first. Yours have a sign: + for what you got, - for what you gave. Payments between others have none.
23. A tap opens a payment, and a second tap, or opening another, closes it: "Recorded by Luca, 18 Dec at 09:15", "Recorded by you, …", or "Recorded, …"
    when that account isn't in the group any more.
24. **"Undo"** in it asks "Undo this payment?", naming the payment, with "Undo payment" and "Keep it". Confirming deletes it. The payment stops counting in every
    sum at once, and then leaves the list. When it fails, the payment stays and a message says why.
25. Offline a payment opens, without "Undo". While one is being undone, no other can be.
26. The page starts with whole months, as many as it takes to show at least 20 payments. A button adds 20 more, again in whole months, and goes away when
    there's nothing earlier. The totals count every payment, shown or not.
27. Payments saved offline are listed on top as "Offline drafts (n)", with "Discard", and "Retry" when it failed. They aren't in the totals.

### By month
28. "You received" and "You paid", and "With everyone, since October" (with the year when it isn't this one). Each month has its own sums, leaving out what's zero.
29. With at least two other people, a row of buttons, "All" and one per person, shows only your group's payments with that person: "With Luca, since …". Somebody who left has a button only
    while there's a payment with them. With none: "No payments with Sofia yet." A group with no payments at all has "No payments yet" and a link to Settle up.
30. Payments between the person picked and somebody else are listed too, but only yours count in the sums.
31. The button for more is "Show earlier payments"; it goes by what's shown for the person picked.

### Till roll
32. One receipt: the group's name, "10 payments since 12 Oct", a line per payment, "Month" with that month's sums, and the overall sums at the end. There's nobody to filter by.
    The button for more is "Print earlier payments".

### Picking the look
33. In the secret section: "Record a payment" has "Face to face", "Slip" and "Circle", and "History" has "By month" and "Till roll", with `aria-pressed`. The choice is kept on
    the device and used the next time the page opens. An unknown saved value counts as the default.

## Edge cases
- Luca owes €44.15 and pays €50.00: "After this Luca will be owed €5.85". Nothing stops it: paying too much is allowed.
- €0, a negative amount, or text that isn't a number: the button stays disabled.
- €0.005 is saved as a cent or not at all, never as a fraction of one.
- You owe Marta €10.00 and Sofia €5.00, and pay Sofia €5.00: the line says you'll still owe €10.00.
- Undoing the only payment of a month removes the month.
- Undoing the only payment with somebody who left, while they're picked, goes back to "All".
- A payment by somebody who left keeps their name.
- A group of two has no row of faces.

## Public surface (what tests may call)
Payments are `{ id, from_member, to_member, amount, created_by, created_at }`, newest first. A settlement is a list of `{ from, to, amount }`, one per debt. Members are
`{ id, userId, name, active, avatarIcon }`. `format` is `(amount) => string`.
- `src/lib/payments.js`: `defaultPaymentSides({ settlement, members, myParticipantId }) → { from, to }` ('' for an empty side), `debtBetween(settlement, from, to)` (null for none),
  `paymentCandidates({ settlement, people, from, to })`, `balancesFromDebts(settlement) → { id: balance }` (null before it's known; whoever has no debt isn't in it), `balanceAfter(balance, amount)`,
  `standing(balance, { name, isMe, later })`, `paymentNote({ balance, amount, name, isMe, format }) → { text, even }`, `describePayment({ from, to, amount, members, myParticipantId, format })`,
  `describeSides({ from, to, members, myParticipantId })`. Balances are negative for whoever owes.
- `src/lib/paymentHistory.js`: `isBetween(payment, id)` (that person is on either side), `paymentTotals(payments, me) → { received, paid }`, `paymentsByMonth(payments) → [{ key, label, payments }]` (the label always has the year),
  `monthsShowing(months, count, match)`, `recordedText(payment, members, myUserId)`, `withLeaving(payments, { created_at, id, … } | null)`.
- `src/lib/paymentLooks.js`: `PAYMENT_LOOKS` (`faces`, `slip`, `circle`), `HISTORY_LOOKS` (`months`, `roll`), `getPaymentLook()`, `setPaymentLook(look)`, `getHistoryLook()`, `setHistoryLook(look)`.
  Kept in `localStorage` as `spesa-payment-look` and `spesa-history-look`: set these before rendering a page.
- `src/lib/paymentRing.js`: `RING_MOST_PEOPLE`, `ringLayout(count, width) → { width, height, face, seat, cx, cy, spots: [{ x, y }] }`, the first spot at the bottom. It's a circle only where there's room: taller or wider for more people.
- **Pages:** `src/pages/RecordPayment.jsx`, `src/pages/History.jsx` (default exports), at `/groups/:groupId/record-payment` and `/groups/:groupId/history`. `SecretSettingsSection.jsx` has the switches.
  Their `.test.jsx` files hold the mocks they need: reuse the set-up, but don't read the test cases. `useNavigate`, when mocked, has to return the same function every time, or the page keeps reloading.
- Dates and times follow the device's language: compare with `toLocaleDateString` rather than fixed text.
- Rolling amounts are drawn digit by digit, with the whole amount as hidden text beside them: read the hidden one.
- jsdom has no layout: the ring falls back to a width of its own, and a drag needs `pointerdown` on the person and `pointermove`/`pointerup` on `window`. Drawers, the coin and a payment
  leaving take up to two seconds unless `matchMedia('(prefers-reduced-motion: reduce)')` matches.

## For the cross-review
Most worth the time: a payment saved wrong, twice, or shown differently from what was saved. `src/pages/RecordPayment.jsx` (the suggestion, late balances, saving, leaving meanwhile),
`src/components/PaymentCircle.jsx` (drags), `src/pages/History.jsx` (undoing while a live change or a refresh arrives, and what goes in the offline copy), and the sums in
`src/lib/paymentHistory.js` and `src/lib/payments.js`.

## Out of scope
- How it looks and moves: colours, timings, curves.
- Real gestures on a phone: these need trying by hand.
- How debts are worked out (`simplifyDebts`), which hasn't changed.

## Done when
- Behaviour and edge cases covered by tests; `npm run check` green.
- `WHATS_NEW`, README, guide and design system updated.
