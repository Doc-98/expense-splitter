# StatsRows

The list inside a stats tab: categories, groups, people, bills or budgets, in one card with hairlines between the rows.

- `.stats-card`: `surface`, 1px `border`, `radius` corners. Rows (`.stats-row`) are at least 48px: a category dot if it has one, the name (wraps, never cut), a 13px `ink-soft` note under it, the amount in `mono` on the right.
- What the amounts are ("your share", "compared with November") is said once, in a 12px caption above the card, not on every row.
- `.comparison-badge`: "▲ 17%" in `balance-negative`, "▼ 17%" in `balance-positive`, "new" or "same" in `ink-soft`, 12px. The arrow carries the direction, so colour is never alone, and hidden text says the rest ("more than November").
- A category's row is a button that adds it to the figure above (`SpendingStage`); any number can be picked. Picked: `accent-light` fill and 600 weight.
- The amounts follow what's being read there ("on 9 December"). What undoes it ("Show every category", "Show all of December") is an underlined link at the left of the caption, one step at a time.
- A budget (`.budget-row`): the name with "€88.42 of €60.00", an 8px meter in the category's colour, then how the last months went and what's left. Over budget turns the meter and the amounts `negative` and says "over".
- Rows rise in the usual wave as the page opens; another tab just comes in (0.3s).
