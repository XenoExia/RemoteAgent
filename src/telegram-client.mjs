function chunkText(text, maxLength = 3900) {
  if (text.length <= maxLength) {
    return [text];
  }

  const chunks = [];
  let start = 0;
  while (start < text.length) {
    chunks.push(text.slice(start, start + maxLength));
    start += maxLength;
  }
  return chunks;
}

const TELEGRAM_REQUEST_TIMEOUT_MS = 15000;

function buildTimeoutError(label, timeoutMs) {
  return new Error(`${label} timed out after ${timeoutMs}ms`);
}

async function fetchWithTimeout(url, options, timeoutMs, label) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(buildTimeoutError(label, timeoutMs)), timeoutMs);

  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal
    });
  } catch (error) {
    if (controller.signal.aborted) {
      throw controller.signal.reason instanceof Error
        ? controller.signal.reason
        : buildTimeoutError(label, timeoutMs);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export class TelegramClient {
  constructor({ token }) {
    this.token = token;
    this.baseUrl = `https://api.telegram.org/bot${token}`;
  }

  async request(method, body) {
    const response = await fetchWithTimeout(`${this.baseUrl}/${method}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body)
    }, TELEGRAM_REQUEST_TIMEOUT_MS, `Telegram request ${method}`);

    const payload = await response.json();
    if (!response.ok || !payload.ok) {
      throw new Error(`Telegram request failed: ${payload.description || response.statusText}`);
    }
    return payload.result;
  }

  async getUpdates(offset, timeoutSeconds = 30) {
    const query = new URLSearchParams({
      offset: String(offset),
      timeout: String(timeoutSeconds),
      allowed_updates: JSON.stringify(["message", "callback_query"])
    });

    const timeoutMs = (timeoutSeconds * 1000) + 5000;
    const response = await fetchWithTimeout(`${this.baseUrl}/getUpdates?${query.toString()}`, undefined, timeoutMs, "Telegram getUpdates");
    const payload = await response.json();
    if (!response.ok || !payload.ok) {
      throw new Error(`Telegram request failed: ${payload.description || response.statusText}`);
    }
    return payload.result;
  }

  async sendMessage(chatId, text, options = {}) {
    const chunks = chunkText(text);
    for (let index = 0; index < chunks.length; index += 1) {
      const chunk = chunks[index];
      await this.request("sendMessage", {
        chat_id: chatId,
        text: chunk,
        ...(index === chunks.length - 1 ? options : {})
      });
    }
  }

  async editMessageText(chatId, messageId, text, options = {}) {
    return this.request("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text,
      ...options
    });
  }

  async answerCallbackQuery(callbackQueryId, text = "") {
    return this.request("answerCallbackQuery", {
      callback_query_id: callbackQueryId,
      ...(text ? { text } : {})
    });
  }
}
