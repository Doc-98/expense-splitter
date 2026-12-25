# Motion and polish

**Branch:** claude/motion-and-polish · **Implements:** Claude · **Black-box tests:** Antigravity (optional)
**Areas:** frontend / lib, no migration · **Claimed shared files:** `src/App.jsx`, `WHATS_NEW`, `src/styles/tokens.css`, `docs/design-system/`

## Goal
Make Spesa feel polished, with movement as part of its look and not only where it explains something.

## Decisions already made
Owner, 2026-12-25 (logged on issue #77). Mock-ups, all four approved: https://claude.ai/artifact/XUjAsMDsN5BHDiLVopnTb6
- Animations no longer need a practical reason. The brand book's Motion rule is rewritten.
- "Reduce motion" is still respected everywhere.

## Behaviour
1. **Groups page.** On top, the overall balance across groups, in words and one large figure, with what's owed each way
   when it goes both ways. One line per currency. The same total as Your stats; a note when it includes a group you've
   left. Each card shows the group's name, where you stand there ("You're owed", "You owe", "All even") and its people.
   If balances can't load, the cards show just their names.
2. **Opening a group.** A tap or click grows the card into the page, and the page's back arrow shrinks it back. The
   keyboard, a new tab and the browser's own Back don't animate.
3. **Saving a single bill.** Ink spreads from Save with the bill's name and total, then leaves the group page, where the
   bill drops into the list and the balance rolls and says how far it moved. This replaces "it opens the saved bill"
   (point 10 of `new-bill-page.md`) on phones; from 1024px the bill still opens beside the list. Back never returns to
   the form. Several receipts and offline drafts work as before.
4. **Bill rows** show their category's colour and name.
5. **Scanning.** Items appear under a sweeping light with a running total.
6. **Settle up.** A seesaw shows what's left to settle in the group and levels out as debts are paid. A paid debt can't be
   paid twice; its row leaves with "Paid" stamped on it. The group's last debt ends in "Everyone's even".
7. **Your month** (`/stats/month?m=YYYY-MM`). Up to five pages: the month, your share, categories, one certain price
   change, a summary. Always your own share. "So far" and no comparison for the month going on. Offered on the groups
   page in the first ten days of a month until opened, and always from Your stats when the month has spending.
8. **Fixes.** The graph line never goes below zero between points. Balances on Your stats use words, not signs.

## Edge cases
- Any tap on the ink skips to its end; the bill or payment is already saved.
- A bill added with an earlier date, or hidden by filters: a message with a link instead of a moving row.
- A price page is about items you had a share in, needs the exact same price on two earlier bills, and a change of 2–60%.
