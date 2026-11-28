# Session List Reliability Slice

## Goal

Make `/sessions` reliably show historical OpenCode sessions for the configured directory without expanding scope into unrelated startup or polling fixes.

## Why this slice

- `用户体验.md` says `/sessions` cannot see historical sessions.
- Current uncommitted work in `src/opencode-client.mjs` already moves toward the fix by scoping `listSessions()` to `OPENCODE_DIRECTORY`.
- `session-list-sample.json` shows an observed OpenCode response shape of `{ "sessions": [...] }`, while current client normalization only handles raw arrays and `{ data: ... }`.
- This is the smallest user-visible fix with low blast radius.

## In Scope

- Add a minimal built-in Node test harness.
- Add characterization tests for OpenCode session list normalization.
- Normalize three observed payload shapes in `src/opencode-client.mjs`:
  - raw array
  - `{ data: [...] }`
  - `{ sessions: [...] }`
- Preserve directory scoping in `listSessions()`.

## Out of Scope

- Autostart / stale-lock recovery
- Telegram polling conflict recovery
- Callback query UX changes
- General logging cleanup

## Files to Change

1. `package.json`
   - add a `test` script using Node's built-in test runner
2. `src/opencode-client.mjs`
   - normalize session-list payload shapes with a minimal code change
3. `test/opencode-client.test.mjs`
   - add fixture-based tests for `listSessions()` behavior

## Implementation Steps

1. Add `npm test` support via `node --test`.
2. Write failing tests for `listSessions()` against three payload shapes.
3. Implement the minimal normalization change in `src/opencode-client.mjs`.
4. Run the focused test suite until green.
5. Re-run diagnostics on changed files.

## Acceptance Criteria

### AC1 — raw array payload

Command:

```bash
npm test -- --test-name-pattern "raw array payload"
```

Expected:

- exit code `0`
- `listSessions()` returns the same two session ids from the mock payload

### AC2 — wrapped data payload

Command:

```bash
npm test -- --test-name-pattern "wrapped data payload"
```

Expected:

- exit code `0`
- `listSessions()` unwraps `{ data: [...] }`

### AC3 — wrapped sessions payload

Command:

```bash
npm test -- --test-name-pattern "wrapped sessions payload"
```

Expected:

- exit code `0`
- `listSessions()` unwraps `{ sessions: [...] }`

### AC4 — directory scoping preserved

Command:

```bash
npm test -- --test-name-pattern "directory query"
```

Expected:

- exit code `0`
- request URL contains `/session?directory=` with the configured directory value

## Verification

1. `npm test`
   - expected: all tests pass
2. `lsp_diagnostics` on:
   - `src/opencode-client.mjs`
   - `test/opencode-client.test.mjs`
   - expected: zero diagnostics

## Atomic Commit Plan

1. `test: add session list normalization coverage`
2. `fix: normalize OpenCode session list responses`

## Rollback Boundary

This slice is isolated to the OpenCode session list contract and its tests. If it fails, revert only the test harness and `src/opencode-client.mjs` changes; do not touch startup or Telegram polling code in the same pass.
