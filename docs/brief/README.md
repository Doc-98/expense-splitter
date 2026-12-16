# Feature briefs

A brief is the contract for one large feature: the implementer builds from it, and the **other** agent's black-box
tests are written from it alone (without reading the code). Write one per large feature, as
`docs/brief/<feature>.md` (kebab-case), committed first on the feature branch. Small fixes don't need one.

Anything a tester would need to call or check must be in here — if it isn't, the tester reports it as an ambiguity
instead of reading the code. Product decisions are made by the user *before* the brief is handed over.

## Template

```markdown
# <Feature name>

**Branch:** feature/<feature> · **Implements:** Claude | Antigravity · **Black-box tests:** the other one
**Areas:** frontend / lib / Supabase · **Claimed shared files:** (e.g. src/App.jsx) or none

## Goal
One paragraph: what the person can do afterwards that they can't today, and why.

## Decisions already made
- The user's choices (with the alternatives that were rejected, in one line each).

## Behaviour
Concrete, testable statements. Inputs → expected outputs: amounts in cents, dates, who sees what, which texts appear.
1. …

## Edge cases
Zero / odd cents / rounding, empty, one member vs many, guests, multiple payers, period boundaries, currencies,
permissions (non-member, non-owner), offline / errors.
- …

## Public surface (what tests may call)
- `src/lib/<module>.js`: `functionName(args) → returns` …
- Component `<Name>` props / visible labels / roles …
- Supabase: table/columns, RPC `name(args)` → shape, RLS expectation …

## Out of scope
- …

## Done when
- Behaviour + edge cases covered by tests; `npx vitest run` and `npx oxlint` green.
- `WHATS_NEW` updated if user-visible; README section updated; design-system mirror if design changed.
```
