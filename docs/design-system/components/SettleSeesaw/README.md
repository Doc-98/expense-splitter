# SettleSeesaw

What a group still has to settle, as a seesaw on the Settle up page: the people who owe weigh down the left end, the people owed are up on the right, and it comes level as debts are paid.

- An `accent` beam on an `accent-dark` pivot, tilted up to 13° by `--tilt` in proportion to what's left of the most there was on this visit. People stay on it after they've paid. It swings with an overshoot (1.1s).
- Under it the same in words, with the amount rolling down: "€62.35 left to settle in this group". The seesaw itself is `aria-hidden`.
- A paid debt (`.paid-debt`) leaves the list in 1.8s: its amount slides across to the person it was owed to, "Paid" is stamped on it at −8°, and the row folds. It's a picture only: nothing to press, hidden from screen readers, while the message above the list says what was recorded. With reduced motion the row just goes.
- The last debt of the group ends in `Ink`, "Everyone's even", over the `EmptyState`.
- Consumer provides: the open debts and the members.
