# Spesa – rules for Antigravity

This file adds to, without repeating, the project's canonical rules in [`README.md`](README.md) (how the app works and
its conventions), [`AGENTS.md`](AGENTS.md) (the short version for any AI tool), [`CLAUDE.md`](CLAUDE.md) (product
conventions and release hygiene apply to you too), [`docs/design-system/README.md`](docs/design-system/README.md) and
the role definitions in [`.claude/agents/`](.claude/agents/). Read only the documents and sections the task needs.

## Always-on rules

- **Sync and coordinate:** before any work, `git pull --ff-only` on `master` and read the pinned GitHub issue
  **"Work in progress" (#74)** (`gh issue view 74 --comments`). Add/update your row when you start, when you're ready
  for tests, and when you finish.
- **Decisions log:** product and roadmap decisions live in pinned issue **"Decisions" (#77)** (`gh issue view 77
  --comments`); read it before writing or implementing a brief from `docs/roadmap-plan.md`. Only the user decides.
- **Your local environment:** you work in the main checkout `expense-splitter/` (Claude works in
  `expense-splitter/.claude/worktrees/*`). On Windows PowerShell, use `npm.cmd` / `npx.cmd` if execution policy blocks
  `npm.ps1` / `npx.ps1`. Dev server: `npx.cmd vite --port 5174 --strictPort` (Claude uses `5173`) — start it outside
  the sandbox (`BypassSandbox: true`, `IsDaemon: true`) so the browser subagent can reach it, and ensure `.env`
  (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`) exists in the checkout root.
  There's one Supabase project and it's **live**: when running the app, sign in only with Antigravity's test account
  (credentials in the git-ignored `.env.test.local` at the root of your folder: `SPESA_TEST_EMAIL` /
  `SPESA_TEST_PASSWORD`; never print or commit them; `.claude/.env.test.local` is Claude's, not yours) and create, edit or
  delete data only inside its own test group.
- **Database changes:** only via a new `supabase/migrations/<UTC timestamp>_<name>.sql` plus the matching
  `supabase/schema.sql` change; never edit a published migration; RLS on every new table. Merged migrations apply to
  the live database automatically, so anything that deletes (`DROP`, `DELETE`, `TRUNCATE`) needs the user's explicit
  yes first. Never run SQL against the live project yourself.
- **Before pushing:** `npm run check` (`oxlint`, `vitest run --reporter=dot`, `vite build`, plus design-system sync
  check) green — use narrow test paths (`npx vitest run <files>`) while iterating.
- **Release hygiene:** a user-visible change updates `WHATS_NEW` in `src/lib/appVersion.js` (this branch's changes
  only). A design-visible change (tokens, `src/styles/**`, component looks, icons, fonts) is mirrored in
  `docs/design-system/` in the same commit; tell the user so Claude can republish the design-system artifact.
- **Cross-testing:** for every large feature there's a brief in `docs/brief/<feature>.md`.
  - *When you implement:* when done and green, push, comment `ready for tests: <branch>` on #74, and **push nothing
    more** to that branch until `tests landed: <branch>` appears there. Then make the failing black-box tests pass by
    fixing the code — never by editing the tests (if you think a test contradicts the brief, say so on #74).
  - *When you test Claude's work:* Claude may hold the branch in `.claude/worktrees/*`, so never `git switch <branch>` —
    run `git fetch origin && git switch --detach origin/<branch>`, read **only** the brief and the README sections it
    names (never the feature's production code or diff), and add only `<Module>.spec-blackbox.test.js(x)` files.
    Commit, push with `git push origin HEAD:<branch>`, comment `tests landed: <branch> — <pass>/<fail>`.
  - Before merge, the unique cases in `*.spec-blackbox.*` files are folded into the module's canonical test file and
    the temporary file is deleted (no test files named after batches or dates).
- **Cross-review:** big or sensitive work (settlement/split maths, RLS/privacy, bank import, AI categorization,
  migrations) is reviewed by the agent that didn't write it.
- **Second opinions:** when asked to answer `.handoff/second-opinion/<slug>.question.md`, write your answer to
  `<slug>.antigravity.md` before reading Claude's `<slug>.claude.md`.
- **Model routing & delegation:** this main session is the coordinator (heavyweight model). Do tiny 1–2 file fixes
  inline (avoids subagent cold-start overhead). For isolated, multi-file, or high-volume work, delegate via
  `invoke_subagent` on the lightest tier that fits:
  - `Model: "inherit"`: `architect`, `frontend`, `backend`, `tester` (black-box isolation), large/sensitive `reviewer`.
  - `Model: "flash"`: `visual-qa` (`browser`), `consistency`, `domain-research`, non-trivial `docs`, small `reviewer`.
  - `Model: "flash_lite"`: mechanical/high-volume tasks (short `WHATS_NEW` updates, inventory/grep sweeps).
- **Style and control:** short reports; ask questions as "how it is today / what changes / why" with the
  recommendation first; never pick a design variant or guess an ambiguous product rule for the user. Open a PR only when
  the user asks.
- **Roles:** to work as one of the 10 project roles (`architect`, `designer`, `frontend`, `backend`, `tester`,
  `visual-qa`, `docs`, `reviewer`, `consistency`, `domain-research`), use the `spesa-roles` skill.
