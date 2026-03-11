# Telegram OpenCode Bridge MVP Plan

## Goal

Build a small Node.js service that lets a Telegram chat act as a remote client for local OpenCode sessions on the host machine.

## Scope

### In

- List sessions from local OpenCode
- Attach Telegram user to an existing session
- Create a new session
- Send plain-text prompts into the active session
- Read recent history, todo list, and diff summary
- Abort a running session
- Resume a session by sending `continue`
- Push new assistant output back to Telegram

### Out

- Multi-host routing
- Web dashboard
- Rich Telegram buttons
- Multi-tenant RBAC
- Git approval workflows

## Architecture

1. `TelegramBridge`
   - polls Telegram updates
   - dispatches commands or plain text

2. `OpenCodeClient`
   - calls local OpenCode HTTP endpoints
   - normalizes sessions, messages, todos, and diffs

3. `StateStore`
   - stores `telegram_user_id -> active_session_id`
   - stores last delivered assistant message id/signature

4. `MonitorLoop`
   - periodically checks active sessions
   - pushes newly observed assistant output to Telegram

## Delivery Steps

1. Create zero-dependency Node project skeleton
   - QA: read `package.json`, `.env.example`, and `README.md`; confirm startup command is `node src/index.mjs` and required env vars are documented.
2. Implement config loading and local state persistence
   - QA: inspect `src/config.mjs` and `src/state-store.mjs`; confirm required env validation exists and `telegram_user_id -> active_session_id` plus delivery cursor are persisted.
3. Implement OpenCode HTTP adapter
   - QA: inspect `src/opencode-client.mjs`; confirm support for `GET /session`, `GET /session/{id}`, `GET /session/{id}/message`, `GET /session/{id}/todo`, `GET /session/{id}/diff`, `POST /session`, `POST /session/{id}/message`, and `POST /session/{id}/abort`.
4. Implement Telegram polling adapter
   - QA: inspect `src/telegram-client.mjs` and `src/index.mjs`; confirm long polling uses `getUpdates`, outgoing replies use `sendMessage`, and update polling retries after transport failures.
5. Implement command handlers
   - QA: inspect `src/index.mjs`; confirm handlers exist for `/sessions`, `/use`, `/new`, `/current`, `/history`, `/todo`, `/diff`, `/pause`, `/resume`, plus plain-text forwarding.
6. Implement background monitor for new assistant output
   - QA: inspect `src/index.mjs`; confirm monitor sends unseen assistant outputs in order, uses stored chat id, and releases pending session locks after replies or timeout.
7. Validate file-level correctness and document runtime setup
   - QA: read `README.md` and `.env.example`; confirm setup steps, limitations, and MVP behavior are documented consistently with the code.

## Verification

- Static inspection of changed files
- LSP diagnostics on all source files
- Runnable startup path should be documented and dependency-free except Node 18+
- Command-flow acceptance target:
  - `/sessions` lists sessions
  - `/use <id|index>` updates the active session pointer
  - `/new` creates and attaches a session
  - plain text sends a prompt without blocking polling
  - `/resume` sends `continue` without blocking polling
  - monitor pushes unseen assistant output back to the same Telegram chat

## Risks

- OpenCode API response shapes may vary slightly by version
- Telegram user id allowlist must be configured correctly
- Without Node runtime validation in this environment, startup errors must be minimized through conservative code paths
