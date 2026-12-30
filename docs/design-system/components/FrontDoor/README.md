# FrontDoor

The way in: signing in, a new account, a new password. One picture says what the app is for, a receipt split between the people around it, and the empty place at the bottom is yours.

- **The picture** (`door-picture`): a printed receipt, four faces with their part under them, and a dashed circle with "?". It prints and the parts fly out of it as the page opens. It's drawn on a 390 by 302 board and shrinks with the screen (`--u`), so the buttons are always in sight.
- **The name** under it, on the left: Fraunces 600 in `text-7xl` (64px), `accent-dark`. This page is the only place for that size. Then one line of what it does and one of how.
- **Two buttons**, 52px: **Create an account** and **I already have one**. Each opens its fields in a `Drawer` (`door-drawer`) with no `scrim`: the picture slides up to stay in sight above it, a `border` and `shadow-floating` set the drawer apart.
- **Typing your name** puts its initial in the empty place, which turns from dashed to a solid circle on `surface` with a `border`: the same look as the button with your name in the header.
- **Once you're in**, that circle flies to the header and becomes that button, 0.7s, without changing colour on the way. The page behind it is gone in 0.2s, before the next one comes in: two pages are never seen through each other.
- A note in `accent-light` over the buttons says why you're here, when a link brought you.
- Errors are a `StatusMessage` in the drawer, over its button. Where an email was sent, the drawer says to whom, with one **Done**.
- The picture is `aria-hidden`; everything it says is in the words.
