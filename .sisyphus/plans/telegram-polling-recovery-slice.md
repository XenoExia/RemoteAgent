# Telegram Polling Recovery Slice

## Goal

Make `processUpdates()` recover more gracefully from Telegram `getUpdates` conflicts and transport timeouts without changing the broader command-handling or session-monitoring flows.

## Why this slice

- `bridge-runtime.log` shows repeated `Telegram request failed: Conflict: terminated by other getUpdates request` storms.
- The same log also shows repeated transport-level `fetch failed` / connect timeout errors while polling Telegram.
- Current source in `src/index.mjs` handles all `getUpdates` failures with the same fixed delay and no error classification.
- This is a narrow follow-up slice after startup lock recovery and should not expand into all command-path error UX.

## In Scope

- Add a small testable polling-recovery helper.
- Classify `getUpdates` failures into at least:
  - conflict / duplicate poller
  - timeout / transient network failure
  - generic failure
- Apply differentiated retry delays in `processUpdates()`.
- Keep polling loop non-crashing and non-blocking.

## Out of Scope

- Rewriting Telegram transport architecture (no webhooks)
- General user-facing `fetch failed` sanitization across all command handlers
- Monitor loop OpenCode fetch recovery
- Startup lock or session-list behavior

## Files to Change

1. `src/index.mjs`
   - route polling error handling through a small helper and use differentiated retry delays
2. `src/telegram-polling.mjs`
   - classify polling errors and compute retry delays
3. `test/telegram-polling.test.mjs`
   - cover conflict, timeout, and generic failure cases

## Implementation Steps

1. Extract polling error classification and retry-delay selection into a helper.
2. Write failing tests for:
   - conflict errors get the longest backoff
   - timeout/fetch failures get transient backoff
   - generic failures fall back to config poll interval
3. Wire `processUpdates()` to use the helper.
4. Run focused tests and diagnostics.

## Acceptance Criteria

### AC1 — conflict gets longer backoff

Command:

```bash
npm test -- --test-name-pattern "conflict backoff"
```

Expected:

- exit code `0`
- helper returns a retry delay greater than the base poll interval for duplicate-poller conflicts

### AC2 — timeout gets transient backoff

Command:

```bash
npm test -- --test-name-pattern "timeout backoff"
```

Expected:

- exit code `0`
- helper returns a bounded retry delay for timeout/fetch failures

### AC3 — generic failure falls back

Command:

```bash
npm test -- --test-name-pattern "generic failure backoff"
```

Expected:

- exit code `0`
- helper returns the configured base poll interval

### AC4 — polling helper labels retryability

Command:

```bash
npm test -- --test-name-pattern "retryable classification"
```

Expected:

- exit code `0`
- helper marks conflict and timeout errors as retryable and preserves a machine-readable reason

### AC5 — processUpdates wiring uses the helper

Command:

```bash
npm test -- --test-name-pattern "processUpdates uses polling recovery"
```

Expected:

- exit code `0`
- focused test proves the polling loop uses helper-derived retry delay selection instead of directly sleeping on the base poll interval for every failure

## Verification

1. `npm test`
   - expected: all tests pass
2. `lsp_diagnostics` on:
   - `src/index.mjs`
   - `src/telegram-polling.mjs`
   - `test/telegram-polling.test.mjs`
   - expected: zero diagnostics

## Atomic Commit Plan

1. `test: add telegram polling recovery coverage`
2. `fix: back off Telegram polling on conflict and timeout`

## Isolation Rule

Stage only the polling-slice files for this pass and do not expand into command-path user-facing error text unless a failing test proves the helper needs one more narrow change.
