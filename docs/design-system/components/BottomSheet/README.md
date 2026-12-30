# BottomSheet

A light yes/no confirm that slides up from the bottom (0.32s) and back down as it closes (0.24s; neither under reduced motion): `surface` panel, `radius-xl` top corners, `space-lg` padding plus the safe-area inset, max 480px wide, over the `scrim`.

- Every short yes/no in the app — Sign out, deleting a bill or a category, removing a member, undoing a payment, making someone admin. The browser's own confirm dialog is never used. What can't be undone (leaving or deleting a group) is a button to press and hold instead (`SettingsParts`). Choosing or filling in one thing uses a `Drawer`; longer forms and lists the centered Modal.
- A 36×4px `border` grabber, a `sheet-title` question, one or two sentences of `body-sm` `ink-soft` consequences, actions right-aligned: `btn-secondary` Cancel, then the action (`btn-danger` when destructive, `btn-primary` when not), labelled with the verb, not "OK".
- Opening it moves focus onto the panel itself, with no ring drawn, so a screen reader reads the question and Tab reaches Cancel first. Escape or a tap on the `scrim` cancels.
- What was answered happens at once: the sheet on its way out is only a picture of itself, and nothing waits for it.

