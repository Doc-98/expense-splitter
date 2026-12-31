# Payments among your bills

**Branch:** claude/motion-and-polish · **Implements:** Claude · **Black-box tests and review:** Antigravity
**Areas:** frontend / lib, one migration (one column, one table, two functions) · **Claimed shared files:** `src/App.jsx`, `WHATS_NEW`, `supabase/schema.sql`, `docs/design-system/`

Written after the build, from the owner's decisions and the approved mock-ups.

## Goal
Money handed over is sometimes written down as a bill ("Debt", or Splitwise's own "Settle all balances" from an older import). It then counts as somebody's spending. Find those, turn them into payments, and let them go back.

## Decisions already made
Owner, 2026-12-31: version A of the page ("All together"), the line on the Splitwise receipt, and the question on a single bill.

Chosen by Claude while building, open to change: only Splitwise's own names start switched on; what's left off is remembered as a real bill; nobody is notified; it's not offered in the Personal group.

## Behaviour
### Which bills
1. **The shape:** one person paid all of it (`paid_by`; the app never saves one payer as `bill_payers`, so any row there rules it out), and one other person is the only one on every item. An item nobody is on, a payer who shares it, a third person or a total of zero rule it out.
2. **The name:** "Settle all balances" and "Pareggia tutti i bilanci", in any case, are *surely* payments. Words for debts, loans, paying back, settling up, money in English, Italian and a few more languages make it a *maybe*, and so does "Transfer" or "Bank transfer" when that's the whole name. "Cashews", "Soldier costume" or "Airport transfer" don't.
3. The payment goes from who paid the bill to who owed it, with the bill's total and date. Everybody's balance stays the same to the cent.

### The page (`/groups/:groupId/payments-among-bills`)
4. From Group settings → Import and tidy up → "Payments among your bills". Title the same.
5. A card says "Counted as spending by mistake", the sum of what's on, and "Nobody's balance changes". Then "Surely payments" (on) and "Could be payments" (off), a row per name: "5 bills, €90.70". The same name in another case or accent is one row.
6. A tap on a row unfolds its bills, oldest first: "You to Marta", the date, the amount, a switch each. With only some on, the row's switch is halfway and it says "· 4 on"; tapping it turns on the rest, once more turns all off.
7. The button: "Turn 8 into payments", "Turn 1 into a payment", or with none on "They're all real bills".
8. Then "8 payments now", what no longer counts as spending, and that the others stay bills and won't be asked about again. "See them in History", and "Turn them back into bills", which goes back to the choice as it was and forgets that the others are real bills.
9. With none on: "Bills they stay", "See the group", "Ask me again".
10. Nothing found: "Nothing looks like a payment". Offline: an `alert`, and nothing can be turned.
11. No answer from the server: "Try again: nothing is turned twice", and the same request goes again. Somebody changed one of the bills meanwhile (the database says 'Some of these have changed', code `P0001`): nothing is turned, the page looks again and says so.

### On a bill
12. A bill with the shape and such a name asks "Did you just give Luca money?" (or "Did Luca just give you money?", or with two names). "Yes, a payment" turns it and opens it in History. "No, a real bill" is remembered for everybody.
13. While editing, any bill with the shape offers "Turn it into a payment", whatever its name and whatever was answered.

### In History
14. A payment that was a bill shows the bill's name next to the date. Opened: "Was a bill called “Debt”. You turned it into a payment today." and "Turn back into a bill" in place of "Undo". It comes back exactly as it was (items, category, note, date), and isn't asked about again.

### In the Splitwise import
15. Point 20 of `bring-in-from-splitwise.md`. A line that became a payment here is still recognised when a newer file is brought in.

## Contract
- `supabase.rpc('turn_into_payments', { target_group_id, turning: [{ bill_id, payment_id }] })` and `supabase.rpc('turn_into_bills', { target_group_id, payment_ids: [] })`. All or nothing; asking twice is the same as once.
- `src/lib/turnedBills.js` holds every call: `fetchBillsAndPeople(groupId)` → `{ bills, members }` (bills as `get_group_bills` gives them), `asPayments(billIds)` → `[{ bill_id, payment_id }]`, `turnIntoPayments(groupId, turning)`, `turnIntoBills(groupId, paymentIds)`, `sayRealBills(groupId, billIds, real = true)`. They throw; an error from the database has a `code`. Behind them: `get_group_bills`, and `bills.real_bill`, a boolean, for `sayRealBills`. On the bill's own page "No, a real bill" writes that column like any other change to the bill, not through `sayRealBills`.
- `src/lib/handedMoney.js`, plain functions: `soundsLikeMoney(title)` → `'sure' | 'maybe' | null`, `handedOver({ paid_by, bill_payers, items })` → `{ from, to, amount } | null`, `moneyBills(bills)` → `[{ id, title, at, from, to, amount }]`, `byName(things)` → `[{ title, sure, list }]`, each `list` in the order it came in (`moneyBills` gives the oldest first). Amounts here are in units (`22.5`), not cents.
- A payment that was a bill has `turned_bills: { id, title, turned_by, turned_at }`; the page is `src/pages/MoneyBills.jsx`.
- Movements are skipped with reduced motion; the rows leave in about 1 s otherwise.

## For the cross-review
- `supabase/migrations/20261231200000_bills_into_payments.sql`. Both functions are `security definer` and delete bills or payments: who can call them, for which group, with ids from another group, and with a payment that never was a bill.
- Can a bill be lost, or come back different? Two people turning the same one at once; a member who left, or a guest who was claimed, in between; a category deleted in between.
- Undoing an import, deleting a group and removing a guest, when some of the bills have been turned.
- The maths: cents, several items, balances before and after.

## Test data
**Never real names or amounts: this repository is public.** Make them up, as in `src/lib/handedMoney.test.js`.

## Checked already
Every database check on a fresh database and on an upgrade of what's live (606 each). The page, the question, History and the import drawer with made-up data at 320, 390 and 1194 px, light and dark, and offline.

## Not checked yet
A real phone, and the whole thing against the live server.
