# Drawer

A bottom sheet for choosing or filling in one thing without leaving the page: the category, the date, who paid, a note, an item, a new group, a new bill's group. Same panel as `BottomSheet`; that one asks a yes or no, this one holds a control.

- Up in 0.32s, down in 0.24s, at most 92% of the screen high. From 620px it's a card near the bottom of the window instead of touching it.
- A grabber, a `sheet-title` on the left, the control, and one full-width 52px button: **Done**, or the verb ("Add · €8.90", "Create group"). A second way through is a `drawer-quiet` button, icon and words, under it ("More than one person paid", "Open calendar"), never plain text you have to guess is tappable.
- What was chosen is passed on when the drawer closes. Escape and a tap on the `scrim` close it too.
- **The wheel** (`wheel`): category and date. 44px rows that snap to an `accent-light` band and turn away at the top and bottom. The dates run from 60 days ago to today; **Open calendar** has every day before that. It's a `listbox`: arrow keys, Home and End move it.
- **The calendar**: weeks start on Monday, 44px days, today ringed, the chosen day a filled `accent` circle. Days after today can't be picked and are at 0.55 opacity, as other disabled controls.
- **Who paid?**: everyone as a 56px circle with the name under it (13px, 500), three or four in a row. One tap chooses and closes. **More than one person paid** keeps it open: each tapped person gets an amount, shared out equally until one is typed, and the line above the button says whether it adds up.
- **An item** (`item-sheet`): name, price and quantity (− and + with the number between them), categories in a row that scrolls, then who shares it, with **Everyone** and **Just me** and each part under its circle. **Add another** keeps the people and the category.
- It's a dialog labelled by its title. Focus moves in on opening, stays in, and goes back to what opened it.
- Consumer provides: the title, the control, and what to do with the choice.
