import { replyWithFormattedError } from "./user-facing-errors.mjs";

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function classifyPollingFailure(error, basePollIntervalMs) {
  const messageText = error instanceof Error ? error.message : String(error);
  const lowerMessage = messageText.toLowerCase();

  if (messageText.includes("Conflict: terminated by other getUpdates request")) {
    return {
      reason: "conflict",
      retryable: true,
      retryDelayMs: Math.max(basePollIntervalMs * 10, 30000)
    };
  }

  if (
    lowerMessage.includes("timed out")
    || lowerMessage.includes("fetch failed")
    || lowerMessage.includes("connect timeout")
    || lowerMessage.includes("und_err_connect_timeout")
  ) {
    return {
      reason: "timeout",
      retryable: true,
      retryDelayMs: Math.max(basePollIntervalMs * 3, 5000)
    };
  }

  return {
    reason: "generic",
    retryable: true,
    retryDelayMs: basePollIntervalMs
  };
}

export async function processPollingFailure(error, {
  basePollIntervalMs,
  logger = console,
  sleep = defaultSleep
}) {
  logger.error("getUpdates failed", error);

  const recovery = classifyPollingFailure(error, basePollIntervalMs);
  if (recovery.reason !== "generic") {
    logger.warn(`getUpdates ${recovery.reason}; retrying in ${recovery.retryDelayMs}ms`);
  }

  await sleep(recovery.retryDelayMs);
  return recovery;
}

export async function processUpdatesLoop({
  telegramClient,
  handleMessage,
  handleCallbackQuery,
  reply,
  getUpdateOffset,
  setUpdateOffset,
  pollIntervalMs,
  timeoutSeconds = 30,
  logger = console,
  sleep = defaultSleep,
  shouldContinue = () => true
}) {
  while (shouldContinue()) {
    try {
      const updates = await telegramClient.getUpdates(getUpdateOffset(), timeoutSeconds);
      for (const update of updates) {
        setUpdateOffset(Math.max(getUpdateOffset(), update.update_id + 1));
        const message = update.message;
        const callbackQuery = update.callback_query;

        try {
          if (message) {
            await handleMessage(message);
            continue;
          }

          if (callbackQuery) {
            await handleCallbackQuery(callbackQuery);
          }
        } catch (error) {
          if (message) {
            await replyWithFormattedError(reply, message, error);
          } else if (callbackQuery?.message) {
            await replyWithFormattedError(reply, callbackQuery.message, error);
          }
        }
      }
    } catch (error) {
      await processPollingFailure(error, {
        basePollIntervalMs: pollIntervalMs,
        logger,
        sleep
      });
    }
  }
}
