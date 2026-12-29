# BillSplit

How a bill is split: the question that starts a new one, then the amount, a bar and the people. The same on the new bill page and on the bill page.

- **The question** ("How do you want to split it?"): two `split-card`s with a small picture, **Split the total** and **Split by item**. Nothing is chosen for you. After the tap they fold into the `split-switch`, a two-part switch (44px, `surface` thumb on `surface-tint`) that stays, and changing side never loses what was entered on the other.
- **The amount** is the one `text-6xl` figure on the page, `mono` 600 (`text-5xl` when it's long). While it can be typed it has a 2px `accent` underline. The line above says how it's split ("Split three ways"), or your side of a saved bill: `accent-dark` for lent, `negative` for borrowed.
- **The bar** is 32px, one slice per person as wide as their part: yours `accent`, the others `slice`, with names, or initials when names don't fit. It's decoration: the parts under it say the same.
- **The people** are circles, filled when they share the bill, outlined and a little smaller when they don't, with the name and the part in `mono` under each: 58px up to three in a row, 52px for four, 44px for more. The "paid" tag, `ink` on `bg`, hangs on whoever paid.
- **Tapping a person** depends on the mode. Splitting the total, it takes them out or brings them in. By item, it does that for every item. On a saved bill it shows their part: they grow, everyone else fades to 40%, and the receipt shows only what they had. It's only a way of looking, so nothing is disabled.
- **Four tiles** (`detail-tiles`), always there on a new bill and while editing: Category, Paid by, Date, Note. A 42px `accent-light` square shows the choice (a dot, a face, the day), with the label over the value. Each opens a `Drawer`.
- **`name-card`** holds the bill's name under its own label, "Bill name, as shown in the list". **`group-pill`** in the header says which group it goes in; its outline is 2px `accent` until there is one.
- Every circle is a button with the whole sentence as its name ("Marta, €16.00, paid") and `aria-pressed`.
- Consumer provides: the people and which of them is you, the amount or the items, who paid, and what a tap does.
