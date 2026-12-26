# SpendingRing

What a stats page is about: one figure inside a ring of what it went on, with two more figures side by side under it.

- 244px, a 20px stroke on an `accent-light` track, category colours for the arcs, a small gap between them. The smallest category still gets a sliver.
- In the middle: a 14px `ink-soft` label, the amount in `mono` 31px/500 (24px once it's longer than nine characters), and a 12px note that compares it with the period before ("22% less than November": less is `balance-positive`, more is `balance-negative`).
- Tapping an arc, or its category's row (`StatsRows`), thickens it to 28px and puts it in the middle with its share of the whole; the same tap again lets go. The arcs are a shortcut and `aria-hidden`: the rows, with a name beside every colour, are what a keyboard or screen reader uses.
- Categories keep one order from one period to the next, spent on or not, so arcs grow and shrink in place (0.7s) and never swap.
- As the page opens the ring draws itself from the top (0.95s) while the amount counts up; under `prefers-reduced-motion` it's simply there.
- `.stats-pair`: two `mono` 20px figures over 13px `ink-soft` captions, a hairline between. A balance is said in words ("you owe overall, as of now"), never with a sign.
- One currency at a time, chosen in a `TabRow` above; the others are said in words under the pair, never added up.
