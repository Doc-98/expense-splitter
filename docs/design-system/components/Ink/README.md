# Ink

Ink that spreads over the whole screen from where you tapped, says one thing, and pulls back off the next page. For the few moments worth it: a bill or a payment saved, a group everyone has settled, a page of the month story turned.

- Two shapes, the darker (`accent-dark`) a little ahead of the main one (`accent`) like a wet edge, drawn frame by frame from a wavy circle (spreading, 0.64s) and a wavy curtain (leaving upwards, 0.76s), with 0.42s in between to read the words.
- Words: a Fraunces title in `text-6xl`, an optional `mono` amount in `text-4xl` and an optional 16px caption, all `on-accent`, rising in and leaving with the ink.
- `is-paper`, `is-tint`, `is-warn`: the colour of the month story page it turns into. There it carries no words and simply becomes the page.
- The whole screen is one button, labelled with the words and "Tap to skip". A tap goes straight to the end.
- Never delays the work: the bill or payment is saved before it starts. With `prefers-reduced-motion` it doesn't appear at all.
- Sits on `z-ink`, above everything.
- Consumer provides: where it starts, the words, and what to change once nothing underneath can be seen.
