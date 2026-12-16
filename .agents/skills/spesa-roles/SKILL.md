---
name: spesa-roles
description: >-
  Use this skill when acting as or delegating one of Spesa's 10 project roles
  (architect, designer, frontend, backend, tester, visual-qa, docs, reviewer,
  consistency, domain-research), or when running black-box tests, cross-reviews,
  second opinions or visual QA alongside Claude.
---

# Spesa · Role router for Antigravity

The canonical definitions of the 10 roles live in `.claude/agents/<role>.md` (one source shared with Claude). Before
acting as or delegating a role, read **only** that role's file and the documentation sections it points to. Where a
role file says "the main session" or "Claude", read it as your main session; where it mentions the "Work in progress"
issue, it's #74.

## Roles and how to run them in Antigravity

| Role | Canonical file | Recommended in AGY |
|---|---|---|
| `architect` | `.claude/agents/architect.md` | Main session or subagent `Model: "inherit"`; writes `docs/brief/<feature>.md` from `docs/brief/README.md` |
| `designer` | `.claude/agents/designer.md` | Main session with an interactive HTML artifact; never pick the variant without the user |
| `frontend` | `.claude/agents/frontend.md` | Main session or subagent `Model: "inherit"`; verify with `npx vitest run` + `npx oxlint` |
| `backend` | `.claude/agents/backend.md` | Main session or subagent `Model: "inherit"`; new timestamped migration + `schema.sql`; never touch the live DB |
| `tester` | `.claude/agents/tester.md` | Dedicated subagent `Model: "inherit"`, black-box: pass it **only** the brief path and test-style examples, never the feature's code or diff |
| `visual-qa` | `.claude/agents/visual-qa.md` | `browser` subagent, `Model: "flash"`, **read-only**, on `http://localhost:5174` (dev server started with `BypassSandbox: true`, `IsDaemon: true`), signed in with Antigravity's test account; JS checks at 320/390/834/1194/1440 × light/dark + 2 screenshots (1440×900 light, 390×844 dark) |
| `reviewer` | `.claude/agents/reviewer.md` | `Model: "inherit"` for large PRs or cross-review of Claude's PRs; `Model: "flash"` for small diffs |
| `consistency` | `.claude/agents/consistency.md` | Periodic sweeps only; subagent `Model: "flash"` on one area at a time |
| `docs` | `.claude/agents/docs.md` | Subagent `Model: "flash"` (or `"flash_lite"` for small mechanical `WHATS_NEW` edits); README sections, `WHATS_NEW`, `docs/design-system/` mirror |
| `domain-research` | `.claude/agents/domain-research.md` | `research` subagent or `Model: "flash"` with `search_web` |

## Cross-work with Claude (summary — full rules in `GEMINI.md`)

- **Testing Claude's feature:** after `ready for tests: <branch>` on #74 → `git fetch origin && git switch --detach origin/<branch>`
  (never `git switch <branch>`, Claude may hold it in `.claude/worktrees/*`) → `tester` subagent with the brief only →
  commit only `*.spec-blackbox.test.*` files → `git push origin HEAD:<branch>` → comment
  `tests landed: <branch> — <pass>/<fail>` with one line per failure ("brief says X, feature does Y").
- **Reviewing Claude's PR:** `reviewer` role, read-only; findings as Blocker / Should fix / Suggestion with file:line;
  post on the PR only if the user says so.
- **Second opinion:** answer `.handoff/second-opinion/<slug>.question.md` into `<slug>.antigravity.md` before reading
  `<slug>.claude.md`.

## Token-saving rules

1. Never load a whole large file when you need one section: `README.md` is ~1,600 lines — use its `## Contents` list
   and read line ranges (`StartLine`/`EndLine`). Same for `supabase/schema.sql` (use its top section index) and
   `docs/design-system/README.md`.
2. Run tests narrowly while iterating (`npx.cmd vitest run <files>`); the full suite once before pushing with
   `--reporter=dot`. Quote only the summary lines.
3. Keep subagent reports short (4–5 lines where that's enough).
