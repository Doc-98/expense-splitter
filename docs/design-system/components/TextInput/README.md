# TextInput

Inputs, date fields, selects and the note box: 1px `border-strong` (3:1: the outline is the field, so it is never the quieter `border` that cards use), `radius-sm`, 10×12px padding on `surface`, always 16px text (prevents iOS zoom-on-focus). Focus: 2px solid `accent` outline, 1px offset, on every focus (tap included), unlike other controls, which ring on keyboard focus only.

- Wrap every input in a `label` — the label text sits above in 13px `ink-soft`.
- `.field-hint` (12px, muted) for a one-line caption directly under a field.
- A name that saves on its own, in the settings, is a line in a card instead (`set-field`, in `SettingsParts`): no outline, and a round `accent` button that shows once it has changed.
- Placeholders are examples, not instructions.
- A borderless field inside a styled strip (the guide's search) keeps `outline: none` on the input but rings the strip with `:focus-within`, same colour and width.
