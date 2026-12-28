# SpendingStage

What a stats page is about: one figure, in three pictures you turn between, with two more figures side by side under it.

- **Ring, columns, running total**, always in that order and round again. The stage is 250px high and as wide as its column; three dots under it (7px `border-strong`, the current one 20px wide in `accent`, 44px each to a fingertip) say which is up and turn to any of them.
- **Swiping turns, touching focuses.** The ring rotates a third of a turn while its rim keeps up with the finger, and the next picture comes in from the side as the figure moves up out of the middle. Let go and a spring takes over at the finger's own speed, with no bounce. A quick flick is enough; a slow drag has to come 55px. Under `prefers-reduced-motion` it's simply there.
- **The figure**: a 14px `ink-soft` label, the amount in `mono` 28px/500 (22px once it's longer than nine characters), and a 12px note, which compares it with the period before (less is `balance-positive`, more is `balance-negative`) or says what part of the whole it is (nothing when a refund would make that more than all of it).
- **Ring**: 244px, a 20px stroke on an `accent-light` track, a small gap between the arcs. They go clockwise from the top in the order of the list under it, largest first, so what's side by side there is side by side here. The smallest category still gets a sliver. Another period slides them to their new places (0.7s).
- **Picked categories** (one or several, from the ring or the `StatsRows`) thicken to 32px and the rest fade to 28%. The figure is their sum. They stay picked in the other two pictures and in other periods.
- **Columns**: a day or a month each, stacked in the same order from the bottom up, 2px between the pieces, 4px round tops, at most 36px wide, with amounts in the margin. Days still to come are empty. Touching one reads it and the others step back to 35%. A dashed `ink` line is the average month (none when refunds take it below zero).
- **Running total**: 3px in `accent` (or the one picked category's colour) over a 10% wash, up to today, with the period before in `border-strong`. A dot marks the day being read on both.
- Spending with no category saved is the empty part of the ring, and an outlined `accent-light` piece in a column.
- The pictures are `aria-hidden`: the figure, the dots and the category rows say it all in words. The stage takes focus, and ← / → move through the days.
- As the page opens the ring draws itself from the top (0.95s) while the amount counts up.
- `.stats-pair`: two `mono` 20px figures over 13px `ink-soft` captions, a hairline between. A balance is said in words ("you owe overall, as of now"), never with a sign.
- One currency at a time, chosen in a `TabRow` above; the others are said in words under the pair, never added up.
