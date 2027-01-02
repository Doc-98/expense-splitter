# PickItems

Everybody picks their own items off one receipt, on their own phone or on one that goes round. The receipt never moves; what you tap lands in the basket under it.

- **Who it's for**: a row of 44px faces at 88%, the one being picked for filled at 106%. It stays at the top while the receipt scrolls. More than six people scroll sideways, 55px each.
- **A line**: 52px, the whole of it is the button. A dashed 30px ring is still free; yours holds your face, on `accent-light`. Others who picked it are 24px faces beside the price, three and "+2" at most, and a `text-xs` line says it in words ("with Luca", "2 of 6 left"). Your part of the price in `mono`, "of €4.60" under it.
- **More than one piece**: a stepper opens under the line, two 44px circles and "The rest".
- **The basket** is the bottom of the page: 22px top corners, `shadow-popover`, your face, "2 things, saved" and the total. A tap unfolds what's in it, each with its ×. One button, 52px: "That's all I had", or "None of it was mine" while it's empty.
- **Starting it**: who was there, in faces; what was for everyone, in 44px rows with a 22px tick; then the QR code, 216px and always dark on white, whatever the theme.
- **Saved**: a 64px face with its tick, your part at `text-5xl`, everybody with "done", "picking" or "not yet", and the way back to the group as the one filled button.
- **What nobody picked**: a card with a 1.5px `border-strong` edge and a flag, never a warning colour. Two buttons per item, and one for all of it.
- **In the group's list** (`pick-badge`): yours to do is filled `accent`, something to check is filled `ink`, waiting for others is only an outline.
- **Motion**: the name flies into the basket (0.5s), the face pops onto its line (0.36s), the total rolls. With reduced motion it's simply there.
- Consumer provides: the people and where each one is, the items and who picked them, and what saving does.
