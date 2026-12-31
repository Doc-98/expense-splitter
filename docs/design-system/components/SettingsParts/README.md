# SettingsParts

What every settings section is made of: cards of lines, and the few controls that go in them. All start with `set-`, and there's no Save at the end of a page: a change is saved as it's made, only a name waits for its own button.

- **Card and line** (`set-card`, `set-line`): `surface`, 1px `border`, `radius`; lines at least 54px tall with a `border` hairline between them. Title in `ink`, a second line (`set-sub`) in 13px `ink-soft`. `set-cap` above a card names it, `set-note` below it explains, one or two sentences.
- **On or off** (`set-toggle`): the whole line is the switch, 48×26. Off is `border-strong`, on is `accent`. A switch for several things at once is halfway, half of each, when only some are on.
- **Two to four choices** (`set-seg`): an `accent-light` track, the chosen one on a `surface` thumb with a `border` outline and 600 weight, 44px tall. More choices than that unfold as `set-chips`, 44px pills; the chosen one is solid `accent`.
- **A name** (`set-field`): the field is the line. A round `accent` button shows once it has changed; that or Enter saves it.
- **A line that unfolds** (`set-fold`, `set-turn`): details open under their own line and the chevron turns. One open at a time in a list.
- **An amount** (`set-money`): `border-strong` outline, `mono`, the currency sign inside. A budget's second line says what is spent and turns `negative` past the limit, with "over" in words.
- **Faces** (`set-people`): 60px circles with the name under them, three to a row, so a group of six fits without scrolling. A guest's circle is dashed.
- **A day** (`set-day-leaf`): a calendar leaf with the day a subscription is next due. A paused one is `ink-soft` and says "Paused".
- **Press and hold** (`set-hold`): only for what can't be undone (leaving or deleting a group, deleting all its bills). `warn` on `warn-light`, filling from the left for 1.2s; letting go early empties it and says to keep holding. From the keyboard or a screen reader it opens a `BottomSheet` instead, and deleting asks for the group's name to be typed there, so nobody needs to hold anything.
- **Smaller actions** (`set-small`): 44px, `accent-dark` on `accent-light`; `warn` on `warn-light` to remove. The section's main action is `set-main`, full width.
- Errors use `StatusMessage`, right under the card they're about; the control goes back to what's really saved.
- Motion: folds 0.3s, the thumb and the switch overshoot a little (0.32–0.34s), a changed second line slides up. All of it is off under `prefers-reduced-motion`.
