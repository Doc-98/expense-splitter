# StatsSummary

A row of equal tiles, each a figure over a muted caption: `surface` fill, 1px `border`, `radius` corners, `space-md` padding, centred.

- Figure in `stat-value` (20px/600, `white-space: nowrap`); colour it `balance-negative` / `balance-positive` only when it is a balance.
- `.is-slim` (16px figure, `micro-caps` caption, tighter padding, `6em` basis) for the Quick stats strip on a group page.
- Full tiles use a `7.5em` basis so a 360px phone never breaks the figure (two tiles share row 1, the third wraps full-width below), while staying 3-up on larger phones and desktop.
- The stats pages don't use tiles: their figures are the stage and the pair under it (`SpendingStage`).
- Captions are lowercase phrases ("your share", "you fronted"). A personal "spent" figure defaults to *your share* (what you consumed), never what you fronted — label "fronted" explicitly when that is what it shows.
