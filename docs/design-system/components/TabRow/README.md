# TabRow

A segmented control: a `bg` track with `radius-md` corners and 4px padding holding equal-width tabs; the active tab lies on a `surface` tile (`tab-glide`) with `shadow-tab` and a `border` outline, its text `ink` at 600; the others stay `ink-soft` at 500.

- Use for two to five mutually exclusive views of the same content — sign in / sign up, the period sheet (Week · Month · Year · All time), the tabs of a stats page.
- Labels are one or two words, sentence case.
- Each tab taps as at least 44px tall (an invisible `::after`, vertical only) even though the track is 42px.
- The active tab also gets a 1px `border` outline and 600 weight, since `surface` on `bg` is too close in shade to show selection alone.
- The tile glides to the tab you choose (0.34s, a little past it and back). It's still when the row opens, when the window changes size, and under reduced motion.
- `.stats-tabs`: tabs as wide as their words instead of equal, so that five fit a phone: with five, the text drops to 12px below 430px. Past what fits, the row scrolls sideways by itself, never the page.
