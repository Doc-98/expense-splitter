# Chip

Pill toggles for choosing people or categories (`.buyer-chip`), and their compact form, 36px initial circles (`.avatar`) used to pick people in lists and imports. Who shares a bill has larger circles with names of its own (`BillSplit`).

- Off: 1px `border`, `ink-soft` text. On (`.active`): chip gets `accent-light` fill, `accent` border, `accent-dark` text; avatar gets a solid `accent` fill with white initial.
- `.former` (dashed border, full opacity) marks someone who has left the group but still appears on old bills.
- Disabled avatars drop to 0.3 opacity.
- Lay chips out in `.chip-row` with a 6px (`space-xs`) gap, and avatars in `.avatar-row` with an 8px gap: 36px + 8px is a 44px pitch, so each avatar's invisible 44px tap area meets its neighbour's exactly. Double-tapping an avatar means "only this person".
- 36px everywhere, with 19px icons.
- In Group settings, people are larger faces with their names (`SettingsParts`). A group's avatar pickers leave out icons someone else there already shows.
