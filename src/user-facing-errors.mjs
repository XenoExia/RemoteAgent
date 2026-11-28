function stripKnownPrefixes(messageText) {
  return messageText
    .replace(/^OpenCode request failed:\s*/i, "")
    .replace(/^Telegram request failed:\s*/i, "")
    .replace(/^Error:\s*/i, "")
    .trim();
}

function limitMessage(messageText, max = 120) {
  if (messageText.length <= max) {
    return messageText;
  }
  return `${messageText.slice(0, max - 1)}…`;
}

export function formatUserFacingError(error) {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const messageText = stripKnownPrefixes(rawMessage);
  const lowerMessage = messageText.toLowerCase();

  if (
    lowerMessage.includes("fetch failed")
    || lowerMessage.includes("connect timeout")
    || lowerMessage.includes("und_err_connect_timeout")
    || lowerMessage.includes("timed out")
  ) {
    return "网络连接暂时异常，请稍后重试；如果持续失败，请检查 OpenCode 服务和当前网络连接。";
  }

  if (
    lowerMessage.includes("query is too old")
    || lowerMessage.includes("query id is invalid")
    || lowerMessage.includes("response timeout expired")
  ) {
    return "这个按钮已经过期，请重新打开会话列表后再试一次。";
  }

  return `错误：${limitMessage(messageText || "发生未知错误，请稍后重试。")}`;
}

export async function replyWithFormattedError(reply, message, error) {
  await reply(message, formatUserFacingError(error));
}
