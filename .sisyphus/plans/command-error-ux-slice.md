# Command Error UX Slice

## Goal

Replace raw user-facing command errors like `错误：fetch failed` with concise Chinese guidance that explains the failure class and suggests the next action, without changing transport or polling behavior.

## Why this slice

- `bridge-runtime.log` shows user-facing replies such as `Error: fetch failed`, `错误：fetch failed`, and raw Telegram API errors about expired callback queries.
- Current source uses direct `错误：${messageText}` and `操作失败：${messageText}` reply patterns in `src/index.mjs`.
- This is the smallest remaining user-visible pain point for tonight's testing after session listing, stale-lock recovery, and polling backoff.

## In Scope

- Add a small helper that converts low-level network/API errors into concise Chinese user-facing messages.
- Apply that helper only to command and callback reply paths.
- Cover OpenCode fetch failure, Telegram expired callback failure, and generic fallback behavior with tests.

## Out of Scope

- Changing transport retry behavior
- Rewriting OpenCode or Telegram clients
- Changing monitor-loop logging
- Reworking overall button UX

## Files to Change

1. `src/index.mjs`
   - use a formatter/helper before replying with callback fallback errors
2. `src/telegram-polling.mjs`
   - use the formatter/helper before replying with command-path message/callback errors
3. `src/user-facing-errors.mjs`
   - classify and format command-path errors
4. `test/user-facing-errors.test.mjs`
   - cover network/API/generic message shaping

## Implementation Steps

1. Extract error formatting into a helper.
2. Write failing tests for:
   - OpenCode/network fetch failure becomes a friendly retry message
   - expired callback query becomes a refresh/retry guidance message
   - generic errors keep a bounded fallback message
   - `processUpdates` message/callback error replies use the formatter
3. Wire the helper into the existing reply paths in `src/telegram-polling.mjs` and `src/index.mjs`.
4. Run focused tests and diagnostics.

## Acceptance Criteria

### AC1 — fetch failure is human-readable

Command:

```bash
npm test -- --test-name-pattern "fetch failure message"
```

Expected:

- exit code `0`
- formatted text does not expose raw `fetch failed`
- formatted text tells the user to retry later or check service connectivity

### AC2 — expired callback guidance is actionable

Command:

```bash
npm test -- --test-name-pattern "expired callback message"
```

Expected:

- exit code `0`
- formatted text tells the user the button expired and to refresh/reopen the session list

### AC3 — generic fallback stays bounded

Command:

```bash
npm test -- --test-name-pattern "generic fallback message"
```

Expected:

- exit code `0`
- formatted text starts with `错误：` and remains concise

### AC4 — processUpdates replies use the formatter

Command:

```bash
npm test -- --test-name-pattern "processUpdates error reply uses formatter"
```

Expected:

- exit code `0`
- focused test proves command-path reply text is formatter output instead of raw error text

## Verification

1. `npm test`
   - expected: all tests pass
2. `lsp_diagnostics` on:
   - `src/index.mjs`
   - `src/user-facing-errors.mjs`
   - `test/user-facing-errors.test.mjs`
   - expected: zero diagnostics

## Atomic Commit Plan

1. `test: add command error message coverage`
2. `fix: format command-path network errors for Telegram users`

## Isolation Rule

Stage only the error-ux slice files for this pass and do not change polling/backoff behavior unless a failing test proves the formatter needs one more narrow integration point.
