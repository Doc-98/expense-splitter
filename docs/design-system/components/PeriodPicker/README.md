# PeriodPicker

Which week, month or year a page is showing: its name in a pill between two arrows, and a bottom sheet behind the name to go straight to any other.

- The pill: 44px tall, `surface` on a `border-strong` outline, 16px/600, a small chevron down. The arrows are 44px, no outline, 30% when there's nowhere to go.
- The sheet, "Show me": a `TabRow` for the kind of period, a stepper for the year or month, and the choices in a grid (12 months in threes, weeks one under the other, years in pairs). The current one is `accent` with `on-accent` text at 600. All time applies at once.
- Nothing before the first bill or after today can be picked: those choices are there but disabled.
- ← and → step it from the keyboard, except while typing or with the sheet open.
- The stepper on its own (`.period-stepper` with a `.period-step-name`) steps something smaller, like the month budgets are shown for.
