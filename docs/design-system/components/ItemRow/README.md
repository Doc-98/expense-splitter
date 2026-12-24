# ItemRow

One item on a bill's receipt: name, a quantity badge when it isn't 1, a dotted leader to the `mono` price, and a chevron; tap to expand it into the editable fields.

- **Category, never a lone dot.** By default the item's category (its own, else the bill's) sits on a small second line under the name: an 8px dot and the name, 12px `ink-soft`; "No category" in italics when there's none; nothing at all when the group has no categories. Price, leader and chevron line up with the first line, like a receipt's detail line.
- **Grouped** (Settings > Layout > Item categories on a bill, per device): the items go under one `.item-group-head` per category, dot, name and that category's subtotal in `mono`, and the rows drop their own category line. Groups follow the order their first item appears on the receipt; "No category" comes last.
- Rows are 8px-radius bordered cards on the receipt tape, 6px apart, 14px text; long names wrap, they're never cut short.
- **Suggested name** (`is-suggested`): a name an AI made out of a shortened one has a dashed `accent` underline and a 14px four-pointed star, read out as "Suggested name". The opened row shows the printed text in `mono` beside "On the receipt", with **Use printed** and **Keep name** (44px, equal weight). A name the group chose itself has no mark, only the printed text and a "Use the printed name" link inside.
- **`name-check`**: above the items while any name is only suggested, an `accent-light` bar with the star, "2 names suggested" and Check. It opens a bottom sheet (`names-sheet`) with each printed text over its name and the same two buttons, and **Use all printed** and **Keep all** below, which stay put while the list scrolls. Deciding on one takes it off the list; after the last the sheet closes.
- **`name-ask`**: after Free OCR, when an AI service is set up, a `btn-secondary` "Make names readable" with a `muted` line saying which service gets the names.
- Consumer provides: the item (name, printed text, quantity, total), the categories and the bill's category, and which of the two layouts to use.
