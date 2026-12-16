---
name: second-opinion
description: Get Claude's and Antigravity's independent answers to the same question (a design choice, a tricky bug, an architecture decision) and compare them. Writes a self-contained question file Antigravity can answer, records Claude's own answer first so neither sees the other's, then compares once Antigravity has answered. Use when the user wants a second opinion or a comparison between the two agents.
argument-hint: <question> | read <slug>
---

# Second opinion: Claude ⇄ Antigravity

Arguments: `$ARGUMENTS`

The exchange folder is `.handoff/second-opinion/` in **Antigravity's folder**, the main checkout (git-ignored, so
nothing gets committed). Find it with:

```bash
MAIN=$(git worktree list --porcelain | sed -n '1s/^worktree //p')   # the main checkout = Antigravity's folder
mkdir -p "$MAIN/.handoff/second-opinion"
```

## Mode A — ask (`<question>`)

1. Make a short kebab-case `<slug>` from the question.
2. Write `$MAIN/.handoff/second-opinion/<slug>.question.md`, self-contained (Antigravity doesn't see this chat):
   the question, the context (what exists today, constraints, what's been decided), the files to read (paths, with
   line ranges where useful), what a good answer contains (recommendation first, options with trade-offs, risks), and:
   *"Write your answer to `.handoff/second-opinion/<slug>.antigravity.md`. Don't read `<slug>.claude.md` until you've
   written yours."*
3. Answer it yourself, independently, in `$MAIN/.handoff/second-opinion/<slug>.claude.md` — same structure. Do the
   research it needs (delegate to `architect` or `domain-research` if it's big). Don't show the user your answer yet,
   so their prompt to Antigravity stays neutral.
4. Give the user the prompt to paste into Antigravity:

   ```text
   Answer the question in .handoff/second-opinion/<slug>.question.md (follow its instructions).
   ```

   and tell them: when it's done, run `/second-opinion read <slug>`.

## Mode B — compare (`read <slug>`)

Read the question, `<slug>.claude.md` and `<slug>.antigravity.md` (if Antigravity's is missing, say so and stop). Then
report to the user:

- **Agree on** — the points both reached.
- **Disagree on** — each difference, with who's right where you can check it (read the code, run a test, look up a
  source), and where it's a genuine judgement call for the user.
- **Antigravity saw, Claude missed** (and vice versa) — be honest about your own misses.
- **Recommendation** — the combined answer, and any decision the user needs to make.

Leave the files in place; the user can delete `.handoff/` whenever they like.
