import fs from "node:fs";
import path from "node:path";
import process from "node:process";

function defaultProcessKill(pid, signal) {
  process.kill(pid, signal);
}

function getStaleLockState(lockFilePath, { fsModule, processKill }) {
  if (!fsModule.existsSync(lockFilePath)) {
    return {
      removed: false,
      reason: null
    };
  }

  try {
    const raw = fsModule.readFileSync(lockFilePath, "utf8").trim();
    const pid = Number(raw);
    if (Number.isInteger(pid) && pid > 0) {
      try {
        processKill(pid, 0);
        return {
          removed: false,
          reason: null
        };
      } catch {
        fsModule.unlinkSync(lockFilePath);
        return {
          removed: true,
          reason: "dead_pid"
        };
      }
    }

    fsModule.unlinkSync(lockFilePath);
    return {
      removed: true,
      reason: "invalid_pid"
    };
  } catch {
    try {
      fsModule.unlinkSync(lockFilePath);
      return {
        removed: true,
        reason: "unreadable_lock"
      };
    } catch {
      return {
        removed: false,
        reason: null
      };
    }
  }
}

export function acquireBridgeLock(lockFilePath, {
  fsModule = fs,
  processKill = defaultProcessKill,
  pid = process.pid
} = {}) {
  fsModule.mkdirSync(path.dirname(lockFilePath), { recursive: true });
  const staleLock = getStaleLockState(lockFilePath, { fsModule, processKill });

  try {
    const fd = fsModule.openSync(lockFilePath, "wx");
    fsModule.writeFileSync(fd, String(pid), "utf8");
    return {
      fd,
      recoveredStaleLock: staleLock.removed,
      staleLockReason: staleLock.reason
    };
  } catch (error) {
    const messageText = error instanceof Error ? error.message : String(error);
    throw new Error(`bridge 单实例锁获取失败，可能已有另一个 bridge 在运行：${messageText}`);
  }
}

export function releaseBridgeLock(lockFilePath, lockFd, { fsModule = fs } = {}) {
  if (lockFd === null || lockFd === undefined) {
    return;
  }

  try {
    fsModule.closeSync(lockFd);
  } catch {
    // ignore close errors on shutdown
  }

  try {
    fsModule.unlinkSync(lockFilePath);
  } catch {
    // ignore unlink errors on shutdown
  }
}
