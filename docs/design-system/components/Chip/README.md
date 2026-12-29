# Chip

Pill toggles for choosing people or categories (`.buyer-chip`), and their compact form, 36px initial circles (`.avatar`) used to pick people in lists and imports. Who shares a bill has larger circles with names of its own (`BillSplit`).

- Off: 1px `border`, `ink-soft` text. On (`.active`): chip gets `accent-light` fill, `accent` border, `accent-dark` text; avatar gets a solid `accent` fill with white initial.
- `.former` (dashed border, full opacity) marks someone who has left the group but still appears on old bills.
- Disabled avatars (already picked on the other side of a payment) drop to 0.3 opacity.
- Lay chips out in `.chip-row` with a 6px (`space-xs`) gap, and avatars in `.avatar-row` with an 8px gap: 36px + 8px is a 44px pitch, so each avatar's invisible 44px tap area meets its neighbour's exactly. Double-tapping an avatar means "only this person".
- 36px everywhere, with 19px icons, except the two rows of people on Record a payment: `.avatar-lg`, 48px with 17px icons.
- In Group settings, each Members and Guests row starts with that person's 36px avatar in the group (`.member-row-avatar`): a button that opens the icon picker under the row when you may change it (ringed in `accent` while open, `.is-editing`), a plain circle (`.is-static`) when you may not. A group's pickers leave out icons someone else there already shows.
