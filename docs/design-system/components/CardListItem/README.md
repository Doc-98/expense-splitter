# CardListItem

The row of every list in Spesa — groups, bills, payment history: a `surface-tint` card with a 1px `border`, `radius` corners and 14×16px padding, rows `space-sm` apart.

- Left: title (500 weight, wraps anywhere so a long merchant name never widens the page) and an optional one-line 12px `ink-soft` note that ellipsizes.
- A bill row starts with its category's dot in a 36px `surface` tile (`.bill-tile`), and the note under the title starts with the category's name.
- A group on the home page (`.group-card`, 72px): name in 16px/600, under it where you stand ("You're owed €62.35", "You owe €27.50", "All even"), and the people in it as overlapping 28px circles on the right (`.avatar-stack`, "+N" past four). Tapping it takes the name, the amount and the faces along to their place on the group's page; a bill's row grows into the bill's page, on a phone and beside the list on a wide screen.
- Just added (`.is-added` on the `li`): the row drops into a gap in the list (0.75s) and keeps a 2px `accent` edge for a few seconds.
- Right (`.bill-row-right`): a two-line amount block — the total (600) over a 12px italic status in `balance-negative` (`negative`, "You borrowed"), `balance-positive` (`accent-dark`, "You lent"), with the amount in `.balance-amount` (600), or neutral `ink-soft` — then a `ink-soft` chevron.
- A bill you're not part of (`.bill-amount-total.is-uninvolved`): the total becomes a `–`, or per device (Settings > Layout) stays as the amount; both in `ink-soft` 400, with "You are not involved" beneath. The dash is `aria-hidden`; if the status line is off, visually hidden text says it instead.
- Hover (pointer devices only): `accent` border. Pressed or keyboard-focused (`.list-row-focused`): `accent` border and `accent-light` fill.
- Current (`.is-current`, `aria-current="page"`): the bill open beside the list on a wide screen — `accent-light` fill and a 2px `accent` edge (the border plus a 1px outline), so it isn't marked by shade alone.
- Offline draft (`.is-draft`, `.is-draft-failed`): a queued local bill or payment waiting to sync — dashed `border-strong` border (solid `warn` border when failed) paired with a `.draft-badge` pill carrying an icon + text (`Pending sync`, `Syncing`, or `Needs attention`), never colour or opacity alone.
- Group bill rows under `.bill-month-divider` (display 15px/600 with a hairline above, except the first) and `.bill-day-divider` (mono 12px/600).
- Consumer provides: title, note, amounts already formatted with currency.
