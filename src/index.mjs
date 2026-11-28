import process from "node:process";

import { acquireBridgeLock, releaseBridgeLock } from "./bridge-lock.mjs";
import { config } from "./config.mjs";
import { OpenCodeClient } from "./opencode-client.mjs";
import { StateStore } from "./state-store.mjs";
import { TelegramClient } from "./telegram-client.mjs";
import { processUpdatesLoop } from "./telegram-polling.mjs";
import { replyWithFormattedError } from "./user-facing-errors.mjs";

const telegram = new TelegramClient({ token: config.telegramBotToken });
const opencode = new OpenCodeClient({
  baseUrl: config.opencodeBaseUrl,
  directory: config.opencodeDirectory,
  serverPassword: config.opencodeServerPassword
});
const stateStore = new StateStore(config.bridgeStateFile);

const SESSION_LIST_LIMIT = 10;

let updateOffset = 0;
let monitorTimer = null;
let monitorInProgress = false;
const inFlightLocks = new Set();
const pendingOperations = new Map();
let bridgeLockFd = null;

function isAllowedUser(userId) {
  return config.allowedTelegramUserIds.has(String(userId));
}

function getUserId(message) {
  return String(message?.from?.id ?? "");
}

function getChatId(message) {
  return message?.chat?.id;
}

function buildInlineKeyboard(rows) {
  return {
    inline_keyboard: rows
  };
}

function truncateLabel(text, max = 18) {
  if (!text) {
    return "未命名会话";
  }
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function formatSessionUpdatedAt(session) {
  const raw = session?.time?.updated ?? session?.time_updated ?? session?.updatedAt;
  if (!raw) {
    return "未知";
  }
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value)) {
    return String(raw);
  }
  return new Date(value).toLocaleString("zh-CN", { hour12: false });
}

function buildSessionListText(sessions, activeSessionId) {
  const lines = ["🗂️ 会话列表", ""];
  if (activeSessionId) {
    lines.push(`当前会话：${activeSessionId}`);
    lines.push("");
  }

  if (sessions.length === 0) {
    lines.push("当前还没有可用会话。你可以点击下面的“新建会话”，或者发送 /new。", "", "点击下面按钮开始。");
    return lines.join("\n");
  }

  sessions.slice(0, SESSION_LIST_LIMIT).forEach((session, index) => {
    const currentMark = session.id === activeSessionId ? "（当前）" : "";
    lines.push(`${index + 1}. ${opencode.getSessionDisplayName(session)} ${currentMark}`.trim());
    lines.push(`更新时间：${formatSessionUpdatedAt(session)}`);
    if (session?.directory) {
      lines.push(`目录：${session.directory}`);
    }
    lines.push("");
  });

  lines.push("点击下面的“进入”按钮即可切换会话。", "如果列表不够新，可以点“刷新列表”。");
  return lines.join("\n").trim();
}

function buildSessionListKeyboard(sessions) {
  const rows = sessions.slice(0, SESSION_LIST_LIMIT).map((session, index) => ([
    {
      text: `进入 ${index + 1}｜${truncateLabel(opencode.getSessionDisplayName(session))}`,
      callback_data: `session:open:${session.id}`
    }
  ]));

  rows.push([
    { text: "📍 同步到最近会话", callback_data: "session:latest" }
  ]);

  rows.push([
    { text: "🔄 刷新列表", callback_data: "session:list" },
    { text: "➕ 新建会话", callback_data: "session:new" }
  ]);

  return buildInlineKeyboard(rows);
}

function buildSessionActionsKeyboard(sessionId) {
  return buildInlineKeyboard([
    [
      { text: "🗂️ 返回会话列表", callback_data: "session:list" }
    ],
    [
      { text: "📜 查看历史", callback_data: `session:history:${sessionId}` },
      { text: "▶️ 继续会话", callback_data: `session:resume:${sessionId}` }
    ]
  ]);
}

function buildSessionSummaryText(session) {
  return [
    "📌 当前会话",
    `标题：${opencode.getSessionDisplayName(session)}`,
    `ID：${session?.id ?? "未知"}`,
    `更新时间：${formatSessionUpdatedAt(session)}`,
    session?.directory ? `目录：${session.directory}` : null,
    "",
    "你现在可以直接发送普通文本，我会把它转发到这个会话。"
  ].filter(Boolean).join("\n");
}

function toCallbackMessage(callbackQuery) {
  return {
    ...callbackQuery.message,
    from: callbackQuery.from
  };
}

async function reply(message, text) {
  const chatId = getChatId(message);
  if (chatId === undefined || chatId === null) {
    return;
  }
  console.log(`Replying to chat ${chatId}: ${String(text).slice(0, 120).replace(/\s+/g, " ")}`);
  await telegram.sendMessage(chatId, text);
}

async function replyWithKeyboard(message, text, replyMarkup) {
  const chatId = getChatId(message);
  if (chatId === undefined || chatId === null) {
    return;
  }
  console.log(`Replying to chat ${chatId}: ${String(text).slice(0, 120).replace(/\s+/g, " ")}`);
  await telegram.sendMessage(chatId, text, {
    reply_markup: replyMarkup
  });
}

async function editOrReply(message, text, replyMarkup) {
  const chatId = getChatId(message);
  const messageId = message?.message_id;
  if (text.length > 3500) {
    await replyWithKeyboard(message, text, replyMarkup);
    return;
  }
  if (chatId === undefined || chatId === null || messageId === undefined || messageId === null) {
    await replyWithKeyboard(message, text, replyMarkup);
    return;
  }

  try {
    await telegram.editMessageText(chatId, messageId, text, {
      reply_markup: replyMarkup
    });
  } catch (error) {
    const messageText = error instanceof Error ? error.message : String(error);
    if (messageText.includes("message is not modified")) {
      return;
    }
    await replyWithKeyboard(message, text, replyMarkup);
  }
}

function rememberChat(message) {
  const userId = getUserId(message);
  const chatId = getChatId(message);
  if (userId && chatId !== undefined && chatId !== null) {
    stateStore.setLastChatId(userId, chatId);
  }
}

async function acknowledgeCallbackQuery(callbackQuery, text = "处理中…") {
  try {
    await telegram.answerCallbackQuery(callbackQuery.id, text);
  } catch (error) {
    const messageText = error instanceof Error ? error.message : String(error);
    console.error(`answerCallbackQuery failed for ${callbackQuery.id}`, messageText);
  }
}

function getMonitorTargets() {
  const targets = new Map();

  for (const tracked of stateStore.getTrackedUsers()) {
    if (!tracked.activeSessionId || tracked.lastChatId === null) {
      continue;
    }

    const key = `${tracked.userId}:${tracked.activeSessionId}`;
    targets.set(key, {
      userId: tracked.userId,
      chatId: tracked.lastChatId,
      sessionId: tracked.activeSessionId
    });
  }

  for (const pending of pendingOperations.values()) {
    if (!pending?.userId || !pending?.sessionId || pending.chatId === null || pending.chatId === undefined) {
      continue;
    }

    const key = `${pending.userId}:${pending.sessionId}`;
    if (!targets.has(key)) {
      targets.set(key, {
        userId: pending.userId,
        chatId: pending.chatId,
        sessionId: pending.sessionId
      });
    }
  }

  return [...targets.values()];
}

async function primeSessionCursor(userId, sessionId) {
  try {
    const messages = await opencode.getMessages(sessionId);
    const lastAssistant = opencode.getLastAssistantMessage(messages);
    if (lastAssistant?.key) {
      stateStore.setLastDeliveredMessageKey(userId, sessionId, lastAssistant.key);
    }
  } catch (error) {
    console.error("Failed to prime session cursor", error);
  }
}

async function requireActiveSession(message) {
  const userId = getUserId(message);
  const sessionId = stateStore.getActiveSession(userId);
  if (!sessionId) {
    await replyWithKeyboard(
      message,
      "你当前还没有进入会话。请先打开会话列表并选择一个会话。",
      buildInlineKeyboard([
        [{ text: "🗂️ 打开会话列表", callback_data: "session:list" }],
        [{ text: "➕ 新建会话", callback_data: "session:new" }]
      ])
    );
    return null;
  }
  return sessionId;
}

function buildLockKey(message, sessionId) {
  return `${getUserId(message)}:${sessionId}`;
}

async function runWithSessionLock(message, sessionId, work) {
  const lockKey = buildLockKey(message, sessionId);
  if (inFlightLocks.has(lockKey)) {
    await reply(message, `会话 ${sessionId} 还有一个进行中的请求，请稍等。`);
    return null;
  }

  inFlightLocks.add(lockKey);
  try {
    return await work();
  } catch (error) {
    pendingOperations.delete(lockKey);
    inFlightLocks.delete(lockKey);
    throw error;
  }
}

function markPendingOperation(message, sessionId, anchorCount) {
  const lockKey = buildLockKey(message, sessionId);
  pendingOperations.set(lockKey, {
    userId: getUserId(message),
    chatId: getChatId(message),
    sessionId,
    anchorCount,
    startedAt: Date.now()
  });
}

function clearPendingOperationByLockKey(lockKey) {
  pendingOperations.delete(lockKey);
  inFlightLocks.delete(lockKey);
}

function clearPendingOperation(message, sessionId) {
  clearPendingOperationByLockKey(buildLockKey(message, sessionId));
}

function parseCommand(text) {
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) {
    return null;
  }

  const [rawName] = trimmed.split(/\s+/);
  return {
    name: rawName.slice(1).toLowerCase(),
    rawArgs: trimmed.slice(rawName.length).trim()
  };
}

async function showSessions(message, { edit = false } = {}) {
  const sessions = await opencode.listSessions();
  const text = buildSessionListText(sessions, stateStore.getActiveSession(getUserId(message)));
  const keyboard = buildSessionListKeyboard(sessions);

  if (edit) {
    await editOrReply(message, text, keyboard);
    return;
  }

  await replyWithKeyboard(message, text, keyboard);
}

async function openLatestSession(message, { edit = false } = {}) {
  const sessions = await opencode.listSessions();
  const latest = sessions[0];
  if (!latest?.id) {
    if (edit) {
      await editOrReply(
        message,
        "当前还没有可同步的会话。你可以先新建一个会话。",
        buildInlineKeyboard([[{ text: "➕ 新建会话", callback_data: "session:new" }]])
      );
      return;
    }

    await replyWithKeyboard(
      message,
      "当前还没有可同步的会话。你可以先新建一个会话。",
      buildInlineKeyboard([[{ text: "➕ 新建会话", callback_data: "session:new" }]])
    );
    return;
  }

  await openSessionById(message, latest.id, { edit });
}

async function openSessionById(message, sessionId, { edit = false } = {}) {
  const userId = getUserId(message);
  const session = await opencode.getSession(sessionId);
  stateStore.setActiveSession(userId, sessionId);
  await primeSessionCursor(userId, sessionId);

  if (edit) {
    await editOrReply(message, buildSessionSummaryText(session), buildSessionActionsKeyboard(sessionId));
    return;
  }

  await replyWithKeyboard(message, buildSessionSummaryText(session), buildSessionActionsKeyboard(sessionId));
}

async function handleSessions(message) {
  await showSessions(message);
}

async function handleUse(message, rawArg) {
  if (!rawArg) {
    await reply(message, "用法：/use <会话ID或序号>");
    return;
  }

  const sessions = await opencode.listSessions();
  let target = sessions.find((session) => session?.id === rawArg);
  if (!target) {
    const index = Number(rawArg);
    if (Number.isInteger(index) && index > 0) {
      target = sessions[index - 1];
    }
  }

  if (!target?.id) {
    await reply(message, `没有找到会话：${rawArg}`);
    return;
  }

  await openSessionById(message, target.id);
}

async function handleNew(message, title) {
  const created = await opencode.createSession({
    title: title || `手机远程会话 ${new Date().toLocaleString("zh-CN", { hour12: false })}`
  });
  if (!created?.id) {
    throw new Error("OpenCode 没有返回会话 ID");
  }

  await openSessionById(message, created.id);
}

async function handleLatest(message) {
  await openLatestSession(message);
}

async function handleCurrent(message) {
  const sessionId = await requireActiveSession(message);
  if (!sessionId) {
    return;
  }
  await openSessionById(message, sessionId);
}

async function handleHistory(message, rawArg, { edit = false } = {}) {
  const sessionId = await requireActiveSession(message);
  if (!sessionId) {
    return;
  }

  const limit = rawArg ? Number(rawArg) : 8;
  const messages = await opencode.getMessages(sessionId);
  const text = `📜 最近消息\n\n${opencode.summarizeMessages(messages, Number.isFinite(limit) && limit > 0 ? limit : 8)}`;

  if (edit) {
    await editOrReply(message, text, buildSessionActionsKeyboard(sessionId));
    return;
  }

  await replyWithKeyboard(message, text, buildSessionActionsKeyboard(sessionId));
}

async function handleTodo(message) {
  const sessionId = await requireActiveSession(message);
  if (!sessionId) {
    return;
  }
  const todos = await opencode.getTodos(sessionId);
  await reply(message, `📝 Todo 列表\n\n${opencode.summarizeTodos(todos)}`);
}

async function handleDiff(message) {
  const sessionId = await requireActiveSession(message);
  if (!sessionId) {
    return;
  }
  const diff = await opencode.getDiff(sessionId);
  await reply(message, `🧩 变更摘要\n\n${opencode.summarizeDiff(diff)}`);
}

async function handlePause(message) {
  const sessionId = await requireActiveSession(message);
  if (!sessionId) {
    return;
  }
  await opencode.abortSession(sessionId);
  clearPendingOperation(message, sessionId);
  await reply(message, `已暂停会话 ${sessionId}`);
}

async function handleResume(message) {
  const sessionId = await requireActiveSession(message);
  if (!sessionId) {
    return;
  }

  await runWithSessionLock(message, sessionId, async () => {
    const existingMessages = await opencode.getMessages(sessionId);
    await opencode.resumeSession(sessionId);
    markPendingOperation(message, sessionId, existingMessages.length);
    await reply(message, `已向会话 ${sessionId} 发送“继续”。有新输出时我会自动推送给你。`);
  });
}

async function handleHelp(message) {
  await replyWithKeyboard(message, [
    "🤖 远程 OpenCode 控制台",
    "",
    "推荐操作：",
    "1. 优先点“同步到最近会话”挂到电脑最近活跃会话",
    "2. 或者点击“会话列表”，再点“进入”切换到指定会话",
    "3. 进入后直接发普通文本即可",
    "",
    "其他命令：",
    "/sessions —— 查看会话列表",
    "/latest —— 直接同步到最近活跃会话",
    "/new [标题] —— 新建会话",
    "/current —— 查看当前会话",
    "/history [条数] —— 查看最近消息",
    "/todo —— 查看当前 Todo",
    "/diff —— 查看当前变更摘要",
    "/pause —— 暂停当前会话",
    "/resume —— 继续当前会话"
  ].join("\n"), buildInlineKeyboard([
    [{ text: "📍 同步到最近会话", callback_data: "session:latest" }],
    [{ text: "🗂️ 会话列表", callback_data: "session:list" }],
    [{ text: "➕ 新建会话", callback_data: "session:new" }]
  ]));
}

async function forwardPlainText(message) {
  const sessionId = await requireActiveSession(message);
  if (!sessionId) {
    return;
  }

  const prompt = message.text?.trim();
  if (!prompt) {
    return;
  }

  await runWithSessionLock(message, sessionId, async () => {
    const existingMessages = await opencode.getMessages(sessionId);
    await opencode.promptSession(sessionId, prompt);
    markPendingOperation(message, sessionId, existingMessages.length);
    await reply(message, `已发送到会话 ${sessionId}。后续有新输出时，我会自动推送给你。`);
  });
}

async function handleCommand(message, command) {
  switch (command.name) {
    case "help":
    case "start":
      await handleHelp(message);
      return;
    case "sessions":
      await handleSessions(message);
      return;
    case "use":
      await handleUse(message, command.rawArgs);
      return;
    case "new":
      await handleNew(message, command.rawArgs);
      return;
    case "latest":
      await handleLatest(message);
      return;
    case "current":
      await handleCurrent(message);
      return;
    case "history":
      await handleHistory(message, command.rawArgs);
      return;
    case "todo":
      await handleTodo(message);
      return;
    case "diff":
      await handleDiff(message);
      return;
    case "pause":
      await handlePause(message);
      return;
    case "resume":
      await handleResume(message);
      return;
    default:
      await reply(message, `未知命令：/${command.name}`);
  }
}

async function handleCallbackQuery(callbackQuery) {
  const message = toCallbackMessage(callbackQuery);
  const userId = getUserId(message);
  if (!isAllowedUser(userId)) {
    await telegram.answerCallbackQuery(callbackQuery.id, "没有权限");
    return;
  }

  rememberChat(message);
  const [scope, action, sessionId] = String(callbackQuery.data ?? "").split(":");
  if (scope !== "session") {
    await telegram.answerCallbackQuery(callbackQuery.id, "未知操作");
    return;
  }

  if (["open", "history", "resume"].includes(action) && !sessionId) {
    await telegram.answerCallbackQuery(callbackQuery.id, "会话不存在");
    return;
  }

  const ackTextByAction = {
    list: "正在刷新列表…",
    latest: "正在同步最近会话…",
    open: "正在进入会话…",
    history: "正在读取历史…",
    resume: "正在发送继续指令…",
    new: "正在新建会话…"
  };

  if (!ackTextByAction[action]) {
    await telegram.answerCallbackQuery(callbackQuery.id, "未知操作");
    return;
  }

  await acknowledgeCallbackQuery(callbackQuery, ackTextByAction[action]);

  try {
    switch (action) {
      case "list":
        await showSessions(message, { edit: true });
        return;
      case "latest":
        await openLatestSession(message, { edit: true });
        return;
      case "open":
        await openSessionById(message, sessionId, { edit: true });
        return;
      case "history":
        await opencode.getSession(sessionId);
        stateStore.setActiveSession(userId, sessionId);
        await primeSessionCursor(userId, sessionId);
        await handleHistory(message, "8", { edit: true });
        return;
      case "resume":
        await opencode.getSession(sessionId);
        stateStore.setActiveSession(userId, sessionId);
        await handleResume(message);
        return;
      case "new":
        await handleNew(message, `手机远程会话 ${new Date().toLocaleString("zh-CN", { hour12: false })}`);
        return;
    }
  } catch (error) {
    if (callbackQuery.message) {
      await replyWithFormattedError(reply, callbackQuery.message, error);
      return;
    }
    const messageText = error instanceof Error ? error.message : String(error);
    console.error(`callback operation failed for ${callbackQuery.id}`, messageText);
  }
}

async function handleMessage(message) {
  const userId = getUserId(message);
  if (!isAllowedUser(userId)) {
    console.log(`Rejected unauthorized user ${userId}`);
    await reply(message, "没有权限。请确认 Telegram 用户 ID 是否已加入允许列表。");
    return;
  }
  rememberChat(message);

  const text = message?.text;
  console.log(`Received message from ${userId}: ${String(text ?? "").slice(0, 120).replace(/\s+/g, " ")}`);
  if (typeof text !== "string" || !text.trim()) {
    await reply(message, "当前版本只支持纯文本消息。");
    return;
  }

  const command = parseCommand(text);
  if (command) {
    await handleCommand(message, command);
    return;
  }

  await forwardPlainText(message);
}

async function processUpdates() {
  await processUpdatesLoop({
    telegramClient: telegram,
    handleMessage,
    handleCallbackQuery,
    reply,
    getUpdateOffset: () => updateOffset,
    setUpdateOffset: (nextOffset) => {
      updateOffset = nextOffset;
    },
    pollIntervalMs: config.pollIntervalMs
  });
}

async function monitorSessions() {
  for (const target of getMonitorTargets()) {
    try {
      const messages = await opencode.getMessages(target.sessionId);
      const assistantMessages = opencode.getAssistantMessages(messages);
      const lockKey = `${target.userId}:${target.sessionId}`;
      const pending = pendingOperations.get(lockKey);
      const hasReplyAfterAnchor = pending
        ? assistantMessages.some((entry) => messages.indexOf(entry.message) >= pending.anchorCount)
        : false;

      if (hasReplyAfterAnchor) {
        clearPendingOperationByLockKey(lockKey);
      }

      if (assistantMessages.length === 0) {
        continue;
      }

      const deliveredKey = stateStore.getLastDeliveredMessageKey(target.userId, target.sessionId);
      let startIndex = 0;
      if (deliveredKey) {
        const foundIndex = assistantMessages.findIndex((entry) => entry.key === deliveredKey);
        startIndex = foundIndex >= 0 ? foundIndex + 1 : Math.max(assistantMessages.length - 1, 0);
      }

      const unseen = assistantMessages.slice(startIndex);
      for (const entry of unseen) {
        try {
          await telegram.sendMessage(target.chatId, `【会话 ${target.sessionId}】\n${entry.text}`);
          stateStore.setLastDeliveredMessageKey(target.userId, target.sessionId, entry.key);
        } catch (error) {
          const messageText = error instanceof Error ? error.message : String(error);
          console.error(`telegram delivery failed for session ${target.sessionId}`, messageText);
          break;
        }
      }
    } catch (error) {
      const messageText = error instanceof Error ? error.message : String(error);
      console.error(`monitor fetch failed for session ${target.sessionId}`, messageText);
    }
  }

  for (const [lockKey, pending] of pendingOperations.entries()) {
    if (Date.now() - pending.startedAt < config.syncReplyTimeoutMs) {
      continue;
    }
    clearPendingOperationByLockKey(lockKey);
    try {
      await telegram.sendMessage(pending.chatId, `【会话 ${pending.sessionId}】\n等待超时：暂时还没有检测到新的 assistant 文本输出。你可以稍后重试，或发送 /history 查看当前进展。`);
    } catch (error) {
      const messageText = error instanceof Error ? error.message : String(error);
      console.error(`timeout notification delivery failed for session ${pending.sessionId}`, messageText);
    }
  }
}

function startMonitorLoop() {
  monitorTimer = setInterval(() => {
    if (monitorInProgress) {
      return;
    }
    monitorInProgress = true;
    monitorSessions().catch((error) => {
      console.error("monitor loop failure", error);
    }).finally(() => {
      monitorInProgress = false;
    });
  }, config.monitorIntervalMs);
}

function ensureSingleInstance() {
  const lockState = acquireBridgeLock(config.bridgeLockFile);
  bridgeLockFd = lockState.fd;
  if (lockState.recoveredStaleLock) {
    console.warn(`Recovered stale bridge lock (${lockState.staleLockReason}) at ${config.bridgeLockFile}`);
  }
}

function releaseSingleInstance() {
  releaseBridgeLock(config.bridgeLockFile, bridgeLockFd);
  bridgeLockFd = null;
}

async function main() {
  ensureSingleInstance();
  console.log("Starting opencode-telegram-bridge");
  console.log(`OpenCode base URL: ${config.opencodeBaseUrl}`);
  console.log(`OpenCode directory: ${config.opencodeDirectory}`);
  console.log(`Allowed Telegram users: ${[...config.allowedTelegramUserIds].join(", ")}`);
  startMonitorLoop();
  await processUpdates();
}

process.on("SIGINT", () => {
  if (monitorTimer) {
    clearInterval(monitorTimer);
  }
  releaseSingleInstance();
  process.exit(0);
});

process.on("SIGTERM", () => {
  if (monitorTimer) {
    clearInterval(monitorTimer);
  }
  releaseSingleInstance();
  process.exit(0);
});

main().catch((error) => {
  releaseSingleInstance();
  console.error(error);
  process.exit(1);
});
