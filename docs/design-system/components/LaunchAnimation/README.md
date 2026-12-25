# LaunchAnimation

What covers the app while it opens: the app icon, then a short animation that ends on the page.

- Two looks. **The split** (the default): the icon fills the screen in `brand`, a 2px `on-brand` line cuts through the S, and the two halves slide apart along the cut. **The name**: the S leaves the icon, "pesa" follows it, and the name flies to its place in the header as the page rises.
- About 1.2s, once per opening, never between pages. It's the only animation in the app that long: it earns it by covering real loading.
- While something is still loading it holds in the middle: the cut creeps towards the S, or a thin line runs under the name. Never a percentage: we don't know it.
- In the name, a letter appears only once the S has cleared its place. Nothing shows through or behind the S.
- It starts from the icon exactly as it is on the home screen: `brand` and `on-brand` in both themes, 64px, `radius-lg`.
- Under `prefers-reduced-motion`, and on a refresh: the still icon and a 0.16s fade, with the ring after 0.6s of waiting.
- Decorative: `aria-hidden`, with a "Loading Spesa…" status for screen readers beside it. Taps reach the page as soon as it starts to show.
