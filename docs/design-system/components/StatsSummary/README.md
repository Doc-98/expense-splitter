# StatsSummary

A row of equal tiles, each a figure over a muted caption: `surface` fill, 1px `border`, `radius` corners, `space-md` padding, centred.

- Figure in `stat-value` (20px/600, `white-space: nowrap`); colour it `balance-negative` / `balance-positive` only when it is a balance. Comparison badges inside a tile are centred beneath their figure.
- `.is-slim` (16px figure, `micro-caps` caption, tighter padding, `6em` basis) for the Quick stats strip on a group page.
- Full tiles use a `7.5em` basis so a 360px phone never splits a sign off the figure (two tiles share row 1, the third wraps full-width below), while staying 3-up on larger phones and desktop. Multi-currency tiles (`.is-multi-currency`) stack full-width below 520px so `{amount} ISO` rows stay on one line.
- The overall-balance tile carries no sign either: its caption says which way the money goes ("you owe overall (now)"), or a `.stats-balance-direction` line per currency when there are several.
- Captions are lowercase phrases ("your share", "you fronted"). A personal "spent" figure defaults to *your share* (what you consumed), never what you fronted — label "fronted" explicitly when that is what it shows.
