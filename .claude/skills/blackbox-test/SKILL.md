---
name: blackbox-test
description: Write and run black-box tests for a feature someone else built (usually Antigravity), from its brief only, then push the tests to that branch and report. Use when the user says a feature is ready for tests, or Antigravity posted "ready for tests" on the Work in progress issue (#74).
argument-hint: <feature-name | branch | PR number>
---

# Black-box tests for a feature built by Antigravity

Target: `$ARGUMENTS` (a brief name in `docs/brief/`, a branch, or a PR number). If empty, read issue #74 and take the
most recent `ready for tests: <branch>` comment that has no matching `tests landed` yet; if there's none, ask.

The point is independence: the tests come from **what was asked**, never from the code. Don't open the feature's
production files or its diff yourself either — you'd leak them into the tester's brief.

## 1. Find the branch and the spec

```bash
gh issue view 74 --comments            # confirm "ready for tests: <branch>" is there
gh pr view <n> --json headRefName,body # if given a PR number
git fetch origin
git show origin/<branch>:docs/brief/<feature>.md
```

- Spec = `docs/brief/<feature>.md` on that branch. If there's no brief, fall back to the PR description and the
  README sections it names, and tell the user the spec was thin (the brief is the contract — suggest one next time).
- If the implementer hasn't said "ready for tests", stop and ask the user before going on: they may still be pushing.

## 2. Get onto the branch without disturbing Antigravity

Antigravity has the branch checked out in its own folder, so this worktree can't check it out by name. Work detached:

```bash
git status --porcelain                 # must be clean; if not, stop and ask
git switch --detach origin/<branch>
npm ci --silent                        # only if package-lock.json changed vs. what's installed
```

Note the branch this worktree was on so you can return to it at the end.

## 3. Delegate to the `tester` subagent

Brief it (it can't see this conversation) with:
- the brief's path and the README sections it references;
- "test-style examples": one existing `src/lib/*.test.js` and, for UI, one `src/components/*.test.jsx` near the area;
- the hard rule: **do not read the production files of this feature or the diff**; names/signatures/props come from
  the brief only; ambiguities are reported, not guessed;
- file naming: `<Module>.spec-blackbox.test.js(x)` next to the module under test;
- run `npx vitest run <its files>` and report per the tester's format.

## 4. Check and commit (tests only)

```bash
git status --porcelain                 # only *.spec-blackbox.test.* files may be new/changed
npx vitest run <the new files>
npx oxlint <the new files>
git add <the new files>
git commit -m "Black-box tests for <feature> (from the brief)"   # + attribution lines
git push origin HEAD:<branch>
```

If anything other than test files changed, revert it before committing. Failing tests are committed as they are —
they're the finding. Lint errors in the tests themselves get fixed.

## 5. Signal and report

```bash
gh issue comment 74 --body "tests landed: <branch> — <n> tests, <passed> pass / <failed> fail. <one line per failure>"
git switch <original branch>
```

Then tell the user, briefly: how many tests and what they cover, each failure as "brief says X, feature does Y", and
the brief's ambiguities. Recommend whether Antigravity should fix code, the brief should change, or both.
Remind them the `*.spec-blackbox.*` files must be folded into the canonical test files before merge.
