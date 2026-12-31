# SettingsPages

Your own Settings and a group's settings, one design in three layouts. Which one is a per-device choice, for both pages at once (Settings > Layout > Settings pages): **Overview** (the default), **Strip** or **Tiles**. The sections and everything in them are the same in all three; only the way in changes.

- **Overview**: a page of lines, each with its `set-icon` and what it's set to now ("Off on this device", "2 set, monthly"), so most visits end here. A `set-hero` card on top carries the person or the group. A line opens its section on a page of its own.
- **Strip**: every section's name in a row under the title, the current one in an `accent` pill (`set-strip`, `set-glide`), its content right below. A swipe over the content goes to the next section. On a phone the row scrolls sideways and keeps the current name in view; with a mouse it wraps instead. The guide uses the same row for its topics.
- **Tiles**: two columns of cards 10px apart, each with a small picture of what's inside (faces, category dots, how full the budgets are, the day the next subscription is due). A tile opens its section in a `Drawer`, over the tiles, with an × (`set-close`) at the end of its title: a whole page is in there, so there's always a button to leave it.
- What a line or a tile says is always the current state, never a description, and it's read out with the name. While it loads, or if it can't be read, the second line is simply left out.
- Only what someone can use is there: no People or Group budgets in a Personal space, no admin-only lines for the others.
- Signing out and leaving or deleting come last, with a `warn` icon on `warn-light`.
- One way back everywhere: the arrow and the phone's own back do the same. In Overview and Tiles a section is a step to come back from; in Strip changing section isn't, so one step back leaves the page.
- Motion: a section comes in from the right (46px, 0.42s) and goes back the other way (0.34s), the pill glides (0.38s), a drawer slides up. The lines and tiles rise in turn, 0.045s apart, the first time only. All of it is off under `prefers-reduced-motion`.
