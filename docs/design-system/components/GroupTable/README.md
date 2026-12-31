# GroupTable

A group as people around a table, with its name and how many they are in the middle. For the moments a place changes hands: joining a group, and taking over a guest's history.

- Faces are the `face` circles of the app, names under them (12px, `ink-soft`), yours at the bottom with its label in 600. They get smaller as the group grows; past 11 others the last one is "+N".
- **Four looks for your place**: dashed and empty (joining), dashed with the guest's initial (claiming), then yours, a filled `accent` circle: it flies in from below when you join, and turns over when you claim. The others hop, one after the other.
- The words over it are a Fraunces 28px title: "There's a place for you" turns into "You're in"; "Are you Franco?" into "It's yours".
- **Joining** plays by itself for 3.1s and any tap or key skips it. **Claiming** waits for an answer: a sentence of what it means and two full-width 52px buttons.
- **The welcome** is a `Drawer` in the group itself, after joining: who's in it, three things to know (icon tiles as in `SettingsParts`), **Look around**, and the way out, **Not my group, take me out**.
- With reduced motion, joining goes straight to the group and its welcome.
- The faces are `aria-hidden`: who's there is said in words, in the welcome and after the claim's sentence.
