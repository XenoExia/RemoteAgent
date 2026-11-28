# Startup Lock Recovery Slice

## Goal

Make bridge startup recover cleanly from a stale `data/bridge.lock` after reboot while preserving the existing single-instance guarantee for genuinely live processes.

## Why this slice

- `postreboot-bridge-status.txt` shows `opencode-telegram-bridge.service` failing in an auto-restart loop after reboot.
- `bridge-runtime.log` repeatedly shows `bridge 单实例锁获取失败 ... EEXIST ... data/bridge.lock`.
- `src/index.mjs` already contains stale-lock cleanup logic, but it is embedded in the main file and has no regression tests.
- This slice is smaller and safer than mixing startup recovery with Telegram polling recovery.

## In Scope

- Add a minimal testable helper for bridge lock acquisition/release.
- Add regression tests for stale lock recovery and live-lock rejection.
- Keep the existing runtime behavior in `src/index.mjs` but route it through the helper.

## Out of Scope

- Telegram `getUpdates` conflict handling
- Network timeout UX
- Session list behavior
- systemd or Windows scheduled-task redesign unless app-level fix proves insufficient

## Files to Change

1. `src/index.mjs`
   - delegate bridge lock handling to a small helper
2. `src/bridge-lock.mjs`
   - implement sync lock acquisition/release logic
3. `test/bridge-lock.test.mjs`
   - add regression coverage for stale and live lock cases

## Implementation Steps

1. Extract synchronous lock operations into `src/bridge-lock.mjs`.
2. Write failing tests for:
   - stale PID lock gets removed and replaced
   - invalid lock content gets treated as stale and replaced
   - live PID lock still throws
   - release removes the lock file
3. Wire `src/index.mjs` to use the helper without changing broader startup flow.
4. Run focused tests and diagnostics.

## Acceptance Criteria

### AC1 — stale PID lock recovers

Command:

```bash
npm test -- --test-name-pattern "stale pid lock"
```

Expected:

- exit code `0`
- helper acquires the lock and lock file content becomes the new pid

### AC2 — invalid lock content recovers

Command:

```bash
npm test -- --test-name-pattern "invalid lock content"
```

Expected:

- exit code `0`
- helper treats unreadable/non-numeric content as stale and replaces it

### AC3 — live lock is preserved

Command:

```bash
npm test -- --test-name-pattern "live pid lock"
```

Expected:

- exit code `0`
- helper throws an error instead of deleting an active lock

### AC4 — release removes lock file

Command:

```bash
npm test -- --test-name-pattern "release removes lock"
```
Expected:

- exit code `0`
- lock file no longer exists after release

## Verification

1. `npm test`
   - expected: all tests pass
2. `lsp_diagnostics` on:
   - `src/index.mjs`
   - `src/bridge-lock.mjs`
   - `test/bridge-lock.test.mjs`
   - expected: zero diagnostics

## Atomic Commit Plan

1. `test: add bridge lock recovery coverage`
2. `fix: recover startup from stale bridge lock`

## Isolation Rule

Stage only the startup-slice files for this pass and do not expand into unrelated pending edits in `src/telegram-client.mjs` or the session-list slice unless required by a failing test.
