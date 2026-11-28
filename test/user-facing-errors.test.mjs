import assert from "node:assert/strict";
import test from "node:test";

import { processUpdatesLoop } from "../src/telegram-polling.mjs";
import { formatUserFacingError, replyWithFormattedError } from "../src/user-facing-errors.mjs";

test("fetch failure message", () => {
  const text = formatUserFacingError(new Error("OpenCode request failed: fetch failed"));

  assert.doesNotMatch(text, /fetch failed/i);
  assert.match(text, /网络连接暂时异常/);
  assert.match(text, /稍后重试|检查/);
});

test("expired callback message", () => {
  const text = formatUserFacingError(new Error("Telegram request failed: Bad Request: query is too old and response timeout expired or query ID is invalid"));

  assert.match(text, /按钮已经过期/);
  assert.match(text, /重新打开会话列表/);
});

test("generic fallback message", () => {
  const text = formatUserFacingError(new Error("OpenCode request failed: upstream returned 500 with extra extra extra detail"));

  assert.match(text, /^错误：/);
  assert.doesNotMatch(text, /^错误：OpenCode request failed:/);
  assert.ok(text.length < 140);
});

test("processUpdates error reply uses formatter", async () => {
  const replies = [];
  let loopCount = 0;

  await processUpdatesLoop({
    telegramClient: {
      async getUpdates() {
        return [{
          update_id: 1,
          message: {
            chat: { id: 123 },
            from: { id: 456 },
            text: "/sessions"
          }
        }];
      }
    },
    handleMessage: async () => {
      throw new Error("OpenCode request failed: fetch failed");
    },
    handleCallbackQuery: async () => {},
    reply: async (_message, text) => {
      replies.push(text);
    },
    getUpdateOffset: () => 0,
    setUpdateOffset: () => {},
    pollIntervalMs: 2000,
    shouldContinue: () => {
      loopCount += 1;
      return loopCount === 1;
    }
  });

  assert.deepEqual(replies, ["网络连接暂时异常，请稍后重试；如果持续失败，请检查 OpenCode 服务和当前网络连接。"]);
});

test("callback fallback reply uses formatter", async () => {
  const replies = [];
  const message = {
    chat: { id: 123 },
    message_id: 456
  };

  await replyWithFormattedError(async (_message, text) => {
    replies.push(text);
  }, message, new Error("Telegram request failed: Bad Request: query is too old and response timeout expired or query ID is invalid"));

  assert.deepEqual(replies, ["这个按钮已经过期，请重新打开会话列表后再试一次。"]);
});
