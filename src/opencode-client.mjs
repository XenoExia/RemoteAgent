import crypto from "node:crypto";

const OPENCODE_REQUEST_TIMEOUT_MS = 15000;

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

function buildBasicAuthHeader(password) {
  if (!password) {
    return null;
  }
  return `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`;
}

function normalizeResponseData(payload) {
  if (payload && typeof payload === "object" && "data" in payload) {
    return payload.data;
  }
  return payload;
}

function normalizeSessionListData(payload) {
  const normalized = normalizeResponseData(payload);
  if (Array.isArray(normalized)) {
    return normalized;
  }
  if (normalized && typeof normalized === "object" && Array.isArray(normalized.sessions)) {
    return normalized.sessions;
  }
  return [];
}

function tryParseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function extractTextParts(parts) {
  if (!Array.isArray(parts)) {
    return [];
  }

  const chunks = [];
  for (const part of parts) {
    if (!part || typeof part !== "object") {
      continue;
    }
    if ((part.type === "text" || part.type === "reasoning") && typeof part.text === "string" && part.text.trim()) {
      chunks.push(part.text.trim());
      continue;
    }
    if (part.type === "tool_result") {
      if (typeof part.content === "string" && part.content.trim()) {
        chunks.push(part.content.trim());
        continue;
      }
      if (Array.isArray(part.content)) {
        for (const block of part.content) {
          if (block && typeof block === "object" && (block.type === "text" || block.type === "reasoning") && typeof block.text === "string" && block.text.trim()) {
            chunks.push(block.text.trim());
          }
        }
      }
    }
  }

  return chunks;
}

function limitText(text, max = 3500) {
  if (text.length <= max) {
    return text;
  }
  return `${text.slice(0, max - 20)}\n\n[truncated]`;
}

export class OpenCodeClient {
  constructor({ baseUrl, directory, serverPassword }) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.directory = directory;
    this.authHeader = buildBasicAuthHeader(serverPassword);
  }

  async request(path, options = {}) {
    const headers = new Headers(options.headers ?? {});
    if (this.authHeader) {
      headers.set("Authorization", this.authHeader);
    }

    const hasBody = options.body !== undefined;
    if (hasBody) {
      headers.set("Content-Type", "application/json");
    }

    const response = await fetchWithTimeout(`${this.baseUrl}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: hasBody ? JSON.stringify(options.body) : undefined
    }, options.timeoutMs ?? OPENCODE_REQUEST_TIMEOUT_MS, `OpenCode request ${path}`);

    const text = await response.text();
    const payload = text ? tryParseJson(text) : null;
    if (!response.ok) {
      const message = payload && typeof payload === "object"
        ? payload.error || payload.message || text || `${response.status} ${response.statusText}`
        : text || `${response.status} ${response.statusText}`;
      throw new Error(`OpenCode request failed: ${message}`);
    }
    return payload;
  }

  async listSessions() {
    const payload = await this.request(`/session?directory=${encodeURIComponent(this.directory)}`);
    return normalizeSessionListData(payload);
  }

  async getSession(sessionId) {
    return normalizeResponseData(await this.request(`/session/${encodeURIComponent(sessionId)}`));
  }

  async getMessages(sessionId) {
    const payload = await this.request(`/session/${encodeURIComponent(sessionId)}/message`);
    const messages = normalizeResponseData(payload);
    return Array.isArray(messages) ? messages : [];
  }

  async getTodos(sessionId) {
    const payload = await this.request(`/session/${encodeURIComponent(sessionId)}/todo`);
    const todos = normalizeResponseData(payload);
    return Array.isArray(todos) ? todos : [];
  }

  async getDiff(sessionId) {
    return normalizeResponseData(await this.request(`/session/${encodeURIComponent(sessionId)}/diff`));
  }

  async createSession({ title, parentId = null } = {}) {
    const payload = await this.request(`/session?directory=${encodeURIComponent(this.directory)}`, {
      method: "POST",
      body: {
        ...(title ? { title } : {}),
        ...(parentId ? { parentID: parentId } : {})
      }
    });
    return normalizeResponseData(payload);
  }

  async promptSession(sessionId, text) {
    return this.request(`/session/${encodeURIComponent(sessionId)}/message?directory=${encodeURIComponent(this.directory)}`, {
      method: "POST",
      body: {
        parts: [{ type: "text", text }]
      }
    });
  }

  async abortSession(sessionId) {
    return this.request(`/session/${encodeURIComponent(sessionId)}/abort`, {
      method: "POST"
    });
  }

  async resumeSession(sessionId) {
    return this.promptSession(sessionId, "continue");
  }

  getSessionDisplayName(session) {
    const title = session?.title?.trim();
    return title || session?.id || "untitled";
  }

  formatSessions(sessions, limit = 20) {
    const lines = sessions.slice(0, limit).map((session, index) => {
      const updated = session?.time?.updated || session?.time_updated || session?.updatedAt || "?";
      const directory = session?.directory || session?.cwd || "";
      return `${index + 1}. ${this.getSessionDisplayName(session)}\n   id: ${session?.id ?? "?"}\n   updated: ${updated}${directory ? `\n   dir: ${directory}` : ""}`;
    });
    return lines.length > 0 ? lines.join("\n\n") : "No sessions found.";
  }

  summarizeMessages(messages, limit = 8) {
    const recent = [...messages]
      .filter((message) => message?.info?.role)
      .sort((a, b) => (a?.info?.time?.created ?? 0) - (b?.info?.time?.created ?? 0))
      .slice(-limit);

    if (recent.length === 0) {
      return "No messages found.";
    }

    return recent.map((message) => {
      const role = message.info?.role ?? "unknown";
      const text = extractTextParts(message.parts).join("\n").trim() || "[no text]";
      return `${role}: ${limitText(text, 500)}`;
    }).join("\n\n");
  }

  summarizeTodos(todos) {
    if (!Array.isArray(todos) || todos.length === 0) {
      return "No todos found.";
    }
    return todos.map((todo, index) => `- [${todo.status ?? "unknown"}] ${todo.content ?? todo.title ?? `todo ${index + 1}`}`).join("\n");
  }

  summarizeDiff(diff) {
    if (!diff) {
      return "No diff available.";
    }
    if (typeof diff === "string") {
      return limitText(diff, 3500);
    }
    return limitText(JSON.stringify(diff, null, 2), 3500);
  }

  getAssistantMessages(messages, afterCount = 0) {
    return messages
      .slice(afterCount)
      .filter((message) => message?.info?.role === "assistant")
      .sort((a, b) => (a?.info?.time?.created ?? 0) - (b?.info?.time?.created ?? 0))
      .map((message) => {
        const text = extractTextParts(message.parts).join("\n\n").trim();
        const keySource = message.id
          ? `id:${message.id}`
          : [
              message.info?.time?.created ?? "",
              message.info?.role ?? "",
              text
            ].join("|");

        return {
          message,
          text,
          key: crypto.createHash("sha1").update(keySource).digest("hex")
        };
      })
      .filter((entry) => entry.text);
  }

  getLastAssistantMessage(messages, afterCount = 0) {
    const candidates = this.getAssistantMessages(messages, afterCount);
    const last = candidates.at(-1) ?? null;
    if (!last) {
      return null;
    }
    return last;
  }

  async waitForAssistantReply(sessionId, anchorCount, timeoutMs, pollIntervalMs) {
    const startedAt = Date.now();

    while (Date.now() - startedAt < timeoutMs) {
      const messages = await this.getMessages(sessionId);
      if (messages.length > anchorCount) {
        const lastAssistant = this.getLastAssistantMessage(messages, anchorCount);
        if (lastAssistant?.text) {
          return { ...lastAssistant, messages };
        }
      }
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }

    return null;
  }
}
