# ImportSlip

Everything a file would add, on one `ReceiptSlip`: nothing is added until the one button under it.

- **Head**: "From Splitwise, into", the group's name (`display`, `text-4xl`), the first and last day.
- **Counts** between two dashed rules, figures in `mono`. What stays behind ("Already here, left alone", "In USD, left out") is in `ink-soft`.
- **Lines**, 62px at least with a `border` hairline: a 600 label, what it says in `ink-soft`, a chevron. Each opens a `Drawer`. What needs an answer is in `ink`; what's wrong is in `negative`, and says so in words.
- **Who's who**: the name in the file, and a pill (`border-strong`, 44px) with who that is here. Tapping it slides in the faces, 58px; a new guest has a dashed face.
- **A bill to look at**: the faces of who may have paid, filled when chosen, with what each put in. The likeliest answer is already chosen.
- **Money, not spending**: a switch per name ("Debt", 2 bills). Turning one on rolls the counts from bills to payments.
- **Balances**: what everybody ends up with, and a tick (`accent-dark` on `accent-light`) or how far off it is in `negative`.
- **The button** says what happens next: "Look at the 3", "Add 123 bills", "Add them anyway".
- **Motion**: the receipt prints (0.8s). Once it's in, it's stamped, rolls back up (0.48s) and drops into a pile. With reduced motion it's simply there.
- Consumer provides: what the file has, who's who, and what adding does.
