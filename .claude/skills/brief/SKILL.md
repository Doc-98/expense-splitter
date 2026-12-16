---
name: brief
description: Turn a feature request into a self-contained brief (docs/brief/<feature>.md) on a fresh feature branch, plus a ready-to-paste prompt for Antigravity to implement it. Use when the user wants to hand a feature to Antigravity, or wants a spec both agents can build and test against.
argument-hint: <feature-name> [short description]
---

# Brief a feature for Antigravity (or for either agent)

Feature: `$ARGUMENTS`

The brief is the contract: Antigravity builds from it, and the other agent's black-box tests are written from it
alone. Anything not in it will be guessed — so the user decides product questions **before** it's handed over.

## 1. Understand and decide

- Read the README sections for the area (via `## Contents`) and the relevant code just enough to know what exists.
- Large or cross-area work (UI + lib + Supabase, money maths, RLS, migrations): delegate the plan and first draft to the
  `architect` subagent. Money/bank/currency domain questions: `domain-research` first.
- Collect open questions and ask the user (AskUserQuestion: "how it is today / what changes / why", recommendation
  first). Don't write the brief around an undecided rule.

## 2. Write it

```bash
git fetch origin
git switch -c feature/<feature> origin/master
```

Write `docs/brief/<feature>.md` from the template in `docs/brief/README.md`. The **Behaviour** and **Edge cases**
sections must be testable from outside: concrete inputs → expected outputs (amounts in cents, dates, who sees what),
and the public names the tests can call (lib function signatures, component props and visible texts, RPC names and
return shapes). Say which shared hot files the work may touch.

Commit just the brief and push: `git push -u origin feature/<feature>`.

## 3. Register and hand over

Add a row to issue #74 (`gh issue view 74`, then `gh issue edit 74 --body-file …`): agent `Antigravity`, branch,
feature, brief path, claimed files, status `briefed`.

Since this worktree now holds the branch, switch back so Antigravity can check it out:
`git switch --detach` (or return to this session's own branch).

Then give the user this prompt to paste into Antigravity, filled in:

```text
Implement the feature in docs/brief/<feature>.md on branch feature/<feature>
(git fetch && git switch feature/<feature>). Follow GEMINI.md and the spesa-roles skill
(frontend/backend roles as needed). Update issue #74 when you start. When done and
`npx vitest run` + `npx oxlint` are green, push, comment "ready for tests: feature/<feature>"
on #74, and push nothing more until "tests landed" appears there.
```

Tell the user that when Antigravity says it's ready, `/blackbox-test feature/<feature>` writes the independent tests.
