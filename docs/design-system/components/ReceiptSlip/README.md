# ReceiptSlip

A bill's items on a strip of paper that comes out of a slot: a 7px dark bar (`ink` in light, `border` in dark), a `surface` sheet with a 1px `border` outline, and a torn edge at the bottom.

- **One row per item**, 48px: an 11px category dot, the name (500), a dotted leader and the price in `mono`. The quantity follows the name ("Pasta × 3") when it isn't 1. Long names wrap, they're never cut short.
- **The note** under the name, 12px `ink-soft`, says only what differs from the rest: who shares it ("You, Marta", "all but Sam", "nobody yet") when it isn't everyone, and its category when that isn't the bill's own.
- **Grouped** (Settings > Layout > Item categories on a bill, per device): one `item-group-head` per category, with dot, name and subtotal, and no category in the rows. "No category" comes last.
- **Someone's part**: their items show what they pay ("of €1.29" under the name), the others fade to 40%.
- **`slip-reminder`** closes the slip when a total was typed before the items: how much is still to add, or that it adds up.
- Online, a tap on a row opens the item in a `Drawer`, and a swipe uncovers Remove. Otherwise the rows are plain, with no chevron or pressed state.
- **Suggested name** (`is-suggested`): a name an AI made out of a shortened one has a dashed `accent` underline and a 14px four-pointed star, read out as "Suggested name". The opened item shows what the receipt says, with **Use the printed name**. **Done** there keeps the name as shown.
- **`name-check`**: above the slip while any name is only suggested, an `accent-light` bar with the star, "2 names suggested" and Check. It opens a bottom sheet (`names-sheet`) with each printed text over its name and two buttons, **Use printed** and **Keep name** (44px, equal weight), and **Use all printed** and **Keep all** below, which stay put while the list scrolls. After the last one the sheet closes.
- **`name-ask`**: after Free OCR, when an AI service is set up, a `btn-secondary` "Make names readable" with a `muted` line saying which service gets the names.
- **Motion:** the slip unrolls from its bar when a bill opens (the bar is the line its row turned into), and a new item unfolds in 0.46s.
- Consumer provides: the items (name, printed text, quantity, price, who shares them), the categories, and which of the two layouts to use.
