import assert from "node:assert/strict";
import test from "node:test";

import { classifyPollingFailure, processUpdatesLoop } from "../src/telegram-polling.mjs";

test("conflict backoff", () => {
  const recovery = classifyPollingFailure(
    new Error("Telegram request failed: Conflict: terminated by other getUpdates request; make sure that only one bot instance is running"),
    2000
  );

  assert.equal(recovery.reason, "conflict");
  assert.equal(recovery.retryable, true);
  assert.equal(recovery.retryDelayMs, 30000);
});

test("timeout backoff", () => {
  const recovery = classifyPollingFailure(
    new Error("Telegram getUpdates timed out after 35000ms"),
    2000
  );

  assert.equal(recovery.reason, "timeout");
  assert.equal(recovery.retryable, true);
  assert.equal(recovery.retryDelayMs, 6000);
});

test("generic failure backoff", () => {
  const recovery = classifyPollingFailure(
    new Error("unexpected parsing problem"),
    2000
  );

  assert.equal(recovery.reason, "generic");
  assert.equal(recovery.retryable, true);
  assert.equal(recovery.retryDelayMs, 2000);
});

test("retryable classification", () => {
  const conflict = classifyPollingFailure(
    new Error("Telegram request failed: Conflict: terminated by other getUpdates request"),
    1500
  );
  const timeout = classifyPollingFailure(
    new Error("fetch failed"),
    1500
  );

  assert.deepEqual(
    [conflict.reason, conflict.retryable, timeout.reason, timeout.retryable],
    ["conflict", true, "timeout", true]
  );
});

test("processUpdates uses polling recovery", async () => {
  const slept = [];
  const errors = [];
  const warnings = [];
  let loopCount = 0;

  await processUpdatesLoop({
    telegramClient: {
      async getUpdates() {
        throw new Error("Telegram request failed: Conflict: terminated by other getUpdates request; make sure that only one bot instance is running");
      }
    },
    handleMessage: async () => {},
    handleCallbackQuery: async () => {},
    reply: async () => {},
    getUpdateOffset: () => 0,
    setUpdateOffset: () => {},
    pollIntervalMs: 2000,
    sleep: async (ms) => {
      slept.push(ms);
    },
    logger: {
      error(...args) {
        errors.push(args);
      },
      warn(message) {
        warnings.push(message);
      }
    },
    shouldContinue: () => {
      loopCount += 1;
      return loopCount === 1;
    }
  });

  assert.deepEqual(slept, [30000]);
  assert.equal(errors.length, 1);
  assert.match(warnings[0], /retrying in 30000ms/);
});
