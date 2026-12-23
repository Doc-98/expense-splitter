# Bills you're not in, and Everyone's part of a bill

**Branch:** claude/bill-display-shares-recap-697b38 · **Implements:** Claude (done) · **Black-box tests and cross-review:** Antigravity
**Areas:** pages / components / lib / styles; no database change · **Claimed shared files:** `WHATS_NEW` (`src/lib/appVersion.js`)

## Goal

1. In a group's bill list, bills you have no part in step back, so your own stand out.
2. On a bill with several items, anyone can see what each person's share comes to, what they paid, and what they lent
   or borrowed, without adding it up.

## Decisions already made (by the user)

- The dash is the default for everyone, including devices that already have saved preferences. It's a per-device choice.
- With the "You lent/borrowed" line turned off, the dash still shows on its own.
- A bill with items nobody is assigned to yet still shows the dash if you neither paid nor share any of it.
- The name is "Everyone's part". Everything in it starts closed. It isn't shown for one-item bills or in the Personal space.

## Behaviour

### B1. Bill list

"Not in" a bill means you neither paid any of it nor share any of its items. Someone
ticked under "Multiple payers" with €0 didn't pay. The person in `paid_by` is in the bill even while it comes to €0.00.
In a shared group, its row shows:

| Setting | "You lent/borrowed" line on | Line off |
|---|---|---|
| Dash (default) | `–` in place of the total, "You are not involved" beneath | `–`; "You are not involved" only for screen readers (class `visually-hidden`) |
| Grey amount | the total, "You are not involved" beneath | the total; same hidden text |

In all four cases the amount element (`.bill-amount-total`) also has the class `is-uninvolved` (quiet grey, normal weight).

The normal total shows, without that class or text, when: you're in the bill; the group is the Personal space; the bill's
figures aren't known yet (no entry for the bill in `billPersonalTotals`); or it isn't known yet who you are in the group
(`myParticipantId` missing).

### B2. The setting

Settings → Layout → "Bills you're not in", two buttons, **Dash** and **Grey amount**, the chosen one `aria-pressed="true"`.
Choosing one saves it at once and updates a preview row called "Concert tickets" (`–` or €124.00).

### B3. Everyone's part, on the bill page

- Shown under the receipt when the group isn't the Personal space and the bill has two items or more.
- A button named "Everyone's part", `aria-expanded="false"` at first. While folded, the panel it controls
  (`aria-controls`) is `inert`.
- One row per person who paid something or shares an item; nobody else. You come first, as "You"; the rest follow in the
  order of `members`. People who have left the group still show, by name.
- Each row reads: name, "Share" and the amount, then "lent" or "borrowed" and the amount, then "paid €X" or "paid nothing".
  Someone who paid exactly their share reads "even", with no amount and no bar.
- The bar (`.bill-part-bar`) has the class `is-lent` (runs right) or `is-borrowed` (runs left). Its width is in proportion to
  the largest difference on the bill, which gets `47.5%`.
- Tapping a person lists the items in their share, each with their part of it: "Bacalhau, split by 4", just "Lemonade" when
  it's theirs alone, "Olives, split unevenly" when the shares differ. Tapping again closes it; opening another person closes
  the first. Someone who paid but shares nothing has no items, so their row isn't a button.
- "Not assigned to anyone" with an amount, only if some items have nobody. Then "Total", the sum of all items.

### B4. The figures

- Share: for each item, `total_price × your shares ÷ all shares of that item`, summed, then rounded to cents.
- Paid: your `bill_payers` amount if the bill has any payer rows; otherwise the whole bill for `paid_by`.
- Difference: paid − share. Positive is lent, negative is borrowed. It always equals the "You lent/borrowed" amount on that
  bill's row in the list.
- Each figure is rounded on its own, so the shares can miss the total by a few cents. That's accepted.

## Edge cases, with expected figures

**Dinner, €80.50.** Octopus €18.00 (you, Marta); Bacalhau €32.00 (you, Marta, Luca, Sofia); Wine €15.00 (Marta, Luca,
Sofia); Lemonade €3.50 (you); Desserts €12.00 (Luca, Sofia). Marta paid €50.00, you paid €30.50.

| | Share | Paid | Difference |
|---|---|---|---|
| You | 20.50 | 30.50 | lent 10.00 |
| Marta | 22.00 | 50.00 | lent 28.00 |
| Luca | 19.00 | 0 | borrowed 19.00 |
| Sofia | 19.00 | 0 | borrowed 19.00 |

Your items: Octopus 9.00, Bacalhau 8.00, Lemonade 3.50.

- **Same dinner, only Marta in `paid_by`, no payer rows:** Marta lent 58.50, you borrowed 20.50.
- **Same dinner, Desserts assigned to nobody:** not assigned 12.00; Luca and Sofia's shares are 13.00 each.
- **Uneven:** €9.00 with 2 shares for you and 1 for Luca gives 6.00 and 3.00.
- **Doesn't divide:** €10.00 between three gives 3.33 each.
- **Refund:** items of −€10.00 and −€2.00, both split by you and Marta, `paid_by` Marta: each share is −6.00, Marta's paid is
  −12.00, so you lent 6.00 and Marta borrowed 6.00.
- **Saved preferences from before this feature** (no `uninvolvedBillDisplay` in them): the dash, and the other saved choices kept.
- **Offline:** a bill already saved on the device shows Everyone's part as usual.

## What tests can call

- `computeBillParts({ bill, billPayers, items, members, myParticipantId })` from `src/lib/billParts.js`
  - `bill`: `{ id, paid_by }`; `billPayers`: `[{ member_id, amount }]`, may be empty; `members`: `[{ id, name, active, avatarIcon }]`
  - `items`: `[{ id, name, total_price, item_shares: [{ member_id, shares }] }]`; amounts may be numbers or strings
  - returns `{ people: [{ id, member, isYou, share, paid, net, items: [{ id, name, amount, people, even }] }], unassigned }`,
    amounts in currency units, `people` being how many split the item and `even` whether equally
- `<BillParts bill billPayers items members myParticipantId />`, default export of `src/components/BillParts.jsx`; needs `CurrencyProvider`.
  It doesn't check the item count or the Personal space itself: `BillView` does.
- `<GroupBillList />` with `billPersonalTotals` (`{ [billId]: { [memberId]: { paid, consumed } } }`), `myParticipantId`,
  `showLentBorrowedStatus` and `uninvolvedBillDisplay` (`'dash'` by default, or `'amount'`). Its other props are as in
  `src/components/GroupBillList.test.jsx`.
- `getGroupViewPreferences()` / `setGroupViewPreferences({ uninvolvedBillDisplay })` from `src/lib/groupViewPreferences.js`.
- `<SettingsLayoutSection />`, default export of `src/components/SettingsLayoutSection.jsx`.

## For the cross-review

Worth the closest look: that B4 always agrees with the bill list and with the group's balances; that a bill of yours can
never flash up as a dash while loading; keyboard and screen reader use of the folded panel; and phones 320px wide with long
names and large amounts.

## Done when

- Behaviour and edge cases are covered by tests, and `npm run check` is green.

## Out of scope

The bill's own total and items on the bill page, the printed recaps, statistics, and the Personal space.
