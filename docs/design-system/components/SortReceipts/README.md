# SortReceipts

Many things to put into few categories: a receipt per name, side by side under one dark bar, and the categories under them. One tap stamps the whole receipt.

- **The strip**: every name on a pill, 44px. A dashed ring is still to do, a dot in the `category` colour is done. The one in front has a 2px `ink` edge and 600 weight.
- **The receipt** hangs in front at up to 360px wide, its neighbours peek out at 96% and 60% opacity. Name in `display` at 24px, how many bills and how much, the first three. Then a dashed place for the category, or its stamp: `display`, 600, a 3px edge in the category's colour, 3 degrees askew.
- **The categories** (`CategoryGrid`): two in a row, 46px. More than eight go three in a row, the dot above the name, 52px. Chosen: a 2px `accent` edge. Guessed by AI: a dashed one.
- **Some of its bills**: the list with the pencil turns the receipt into rows of 52px with a round 24px tick, and the arrow beside the name turns it back. A round button on the torn edge (34px, 46px to tap) unrolls a list of more than four; more than ten are unrolled at once.
- **Unrolled**, it covers the strip and the categories, and the button under it rolls it up again. Date, Amount and Who paid put it in order. Where a part begins there's a band, never a row: edge to edge, `accent-dark` on `accent-light`, its name in `display`, how many, and a "Tick all" pill. The whole band is the button, 44px, 18px after the part before it.
- **What just happened** is a sentence above the categories ("2 of Amazon are in Health") with a 32px Undo pill (46px to tap), 16px clear of them. Undo steps aside while bills are ticked.
- **Check and save**: how many are sorted, `mono` and rolling, over a bar in the category colours; what you chose, what has none, and what had an answer with the reason. Nothing is saved before its button.
- **Motion**: the stamp lands (0.36s), and the next receipt comes 0.95s after the tap; ticked bills tear off (0.33s); the list unrolls in 0.42s; at the end the names drop into their categories one after the other (0.56s each, 0.13s apart). With reduced motion it's simply there.
- Consumer provides: the receipts, the categories, what Undo goes back to, and what saving does.
