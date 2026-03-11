import fs from "node:fs";
import path from "node:path";
import process from "node:process";

function loadDotEnv() {
  const envPath = path.resolve(process.cwd(), ".env");
  try {
    const raw = fs.readFileSync(envPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) {
        continue;
      }
      const eqIndex = trimmed.indexOf("=");
      if (eqIndex === -1) {
        continue;
      }
      const key = trimmed.slice(0, eqIndex).trim();
      const value = trimmed.slice(eqIndex + 1).trim();
      if (!(key in process.env)) {
        process.env[key] = value;
      }
    }
  } catch {
    // .env is optional; required vars are validated below.
  }
}

await loadDotEnv();

function requireEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function parseNumber(name, fallback) {
  const raw = process.env[name]?.trim();
  if (!raw) {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid numeric environment variable: ${name}`);
  }
  return value;
}

function parseAllowedUsers(raw) {
  const ids = raw.split(",").map((item) => item.trim()).filter(Boolean);
  if (ids.length === 0) {
    throw new Error("TELEGRAM_ALLOWED_USER_IDS must contain at least one user id");
  }
  return new Set(ids);
}

export const config = {
  telegramBotToken: requireEnv("TELEGRAM_BOT_TOKEN"),
  allowedTelegramUserIds: parseAllowedUsers(requireEnv("TELEGRAM_ALLOWED_USER_IDS")),
  opencodeBaseUrl: process.env.OPENCODE_BASE_URL?.trim() || "http://127.0.0.1:4096",
  opencodeDirectory: process.env.OPENCODE_DIRECTORY?.trim() || process.cwd(),
  opencodeServerPassword: process.env.OPENCODE_SERVER_PASSWORD?.trim() || "",
  bridgeStateFile: path.resolve(process.cwd(), process.env.BRIDGE_STATE_FILE?.trim() || "./data/state.json"),
  bridgeLockFile: path.resolve(process.cwd(), process.env.BRIDGE_LOCK_FILE?.trim() || "./data/bridge.lock"),
  pollIntervalMs: parseNumber("POLL_INTERVAL_MS", 2000),
  monitorIntervalMs: parseNumber("MONITOR_INTERVAL_MS", 8000),
  syncReplyTimeoutMs: parseNumber("SYNC_REPLY_TIMEOUT_MS", 90000)
};
