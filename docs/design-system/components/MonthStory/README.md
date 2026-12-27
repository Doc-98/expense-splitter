# MonthStory

"Your month": a month told in a few full-screen pages you tap through. Private and read-only; every figure is the person's own share, the same as on Your stats.

- Up to five pages, each on its own ground: "Your November" (`accent`), "Your share came to" with up to six month bars and the change from the month before (`bg`), "Where it went" with category bars and names (`surface-tint`), one price that changed, drawn as a step (`warn` with `on-warn`, only when the data is certain), and a printed receipt to end on (`accent`).
- One thing per page: a Fraunces 28px title, at most one `text-6xl` figure.
- The right two thirds of the screen go on and the left third goes back, in `Ink` from the tap. Arrow keys do the same without it, and Escape closes. A bar at the top shows how far along you are; the 44px cross is always there.
- The month still going on is "so far" and never compared with a whole month. Currencies are never added together: the story is told in the main one and the others get a line on the receipt.
- The way in is a `.story-invite`, a filled `accent` card on the home page in the first ten days of a month, until opened, and the last row of Your stats' Categories tab (`StatsRows`).
- Consumer provides: the month's figures.
