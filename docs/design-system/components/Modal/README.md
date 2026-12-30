# Modal

A centered dialog for tasks with content — multiple payers, typed "delete all" confirms: `surface` panel, `radius` corners, `space-lg` padding, max 420px wide and 85vh tall (scrolls inside), over the `scrim`.

- `sheet-title` h2, then content, then `.modal-actions` right-aligned with `space-md` gaps: `btn-secondary` Cancel before the primary action.
- Multiple payers: one line per person (tick box, name, amount), then the entered and bill totals, then `.payer-remaining`, updated as amounts are typed: "€3.50 left" in `ink-soft`, "€2.00 too much" in `warn` 600, or "Adds up to the total." Falling short isn't an error, so it's never shown as one; the primary button stays disabled until it adds up.
- Consumer provides the title, body, and the actions; Escape and backdrop tap close it. It rises into place (0.28s) and sinks away as it closes (0.2s).
