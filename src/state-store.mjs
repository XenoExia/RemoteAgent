import fs from "node:fs";
import path from "node:path";

function defaultState() {
  return {
    users: {}
  };
}

export class StateStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.state = defaultState();
    this.ensureLoaded();
  }

  ensureLoaded() {
    const dirPath = path.dirname(this.filePath);
    fs.mkdirSync(dirPath, { recursive: true });

    if (!fs.existsSync(this.filePath)) {
      this.persist();
      return;
    }

    try {
      const raw = fs.readFileSync(this.filePath, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && parsed.users && typeof parsed.users === "object") {
        this.state = parsed;
      }
    } catch {
      this.state = defaultState();
      this.persist();
    }
  }

  persist() {
    fs.writeFileSync(this.filePath, `${JSON.stringify(this.state, null, 2)}\n`, "utf8");
  }

  getUser(userId) {
    return this.state.users[userId] ?? {
      lastChatId: null,
      activeSessionId: null,
      lastDeliveredMessageKeyBySession: {}
    };
  }

  setLastChatId(userId, chatId) {
    const user = this.getUser(userId);
    this.state.users[userId] = {
      ...user,
      lastChatId: chatId
    };
    this.persist();
  }

  getLastChatId(userId) {
    return this.getUser(userId).lastChatId ?? null;
  }

  setActiveSession(userId, sessionId) {
    const user = this.getUser(userId);
    this.state.users[userId] = {
      ...user,
      activeSessionId: sessionId
    };
    this.persist();
  }

  getActiveSession(userId) {
    return this.getUser(userId).activeSessionId ?? null;
  }

  getLastDeliveredMessageKey(userId, sessionId) {
    const user = this.getUser(userId);
    return user.lastDeliveredMessageKeyBySession?.[sessionId] ?? null;
  }

  setLastDeliveredMessageKey(userId, sessionId, key) {
    const user = this.getUser(userId);
    const next = {
      ...user,
      lastDeliveredMessageKeyBySession: {
        ...(user.lastDeliveredMessageKeyBySession ?? {}),
        [sessionId]: key
      }
    };
    this.state.users[userId] = next;
    this.persist();
  }

  getTrackedUsers() {
    return Object.entries(this.state.users).map(([userId, value]) => ({
      userId,
      lastChatId: value.lastChatId ?? null,
      activeSessionId: value.activeSessionId ?? null
    }));
  }
}
