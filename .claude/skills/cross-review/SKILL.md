---
name: cross-review
description: Read-only second-opinion review of work Antigravity wrote (a PR, branch or commit range), against its brief and Spesa's conventions, with findings ranked Blocker / Should fix / Suggestion. Use when the user asks Claude to review Antigravity's work, or before merging big or sensitive work (money maths, RLS/privacy, bank import, migrations) that Antigravity built.
argument-hint: <PR number | branch> [focus]
---

# Cross-review of Antigravity's work

Target: `$ARGUMENTS`. If empty, use the newest branch on issue #74 written by Antigravity that's waiting for review.

## 1. Gather

```bash
git fetch origin
gh pr view <n> --json headRefName,title,body,files   # when given a PR
git diff --stat origin/master...origin/<branch>
git log --oneline origin/master..origin/<branch>
git show origin/<branch>:docs/brief/<feature>.md      # if there's a brief
```

Don't check the branch out (Antigravity has it); read files with `git show origin/<branch>:<path>`.

## 2. Review

- Small diff (≲300 changed lines, one area, nothing sensitive): review it yourself here.
- Otherwise delegate to the `reviewer` subagent with: branch name, the brief path, "read files via
  `git show origin/<branch>:<path>`, diff via `git diff origin/master...origin/<branch>`", the focus from the arguments,
  and its normal report format.
- Sensitive areas (settlement/split maths, RLS and anything in `supabase/`, bank import, AI categorization privacy):
  do this pass yourself even if the reviewer ran too, reading every changed line in those files.

To run the tests without touching the checkout, use a throwaway worktree in the scratchpad and remove it afterwards:
`git worktree add --detach <scratch>/review origin/<branch>` → `npm ci --silent && npx vitest run && npx oxlint` →
`git worktree remove --force <scratch>/review`.

## 3. Report

To the user: verdict in one line (ready / ready after fixes / not ready), then findings — Blocker / Should fix /
Suggestion, each with file:line, what's wrong, why, and the fix. Also: brief vs implementation mismatches, missing
tests, `WHATS_NEW` and design-system-mirror status.

Then ask whether to post it: as a PR review comment (`gh pr review <n> --comment --body-file …`) and/or a one-line
`reviewed: <branch> — <verdict>` on issue #74. Don't post without that yes, and never push code to the branch.
