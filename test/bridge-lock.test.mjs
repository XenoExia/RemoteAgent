import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { acquireBridgeLock, releaseBridgeLock } from "../src/bridge-lock.mjs";

function createTempLockPath(t) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-lock-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });
  return path.join(tempDir, "data", "bridge.lock");
}

test("stale pid lock recovers", { concurrency: false }, (t) => {
  const lockPath = createTempLockPath(t);
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  fs.writeFileSync(lockPath, "1111\n", "utf8");

  const lock = acquireBridgeLock(lockPath, {
    pid: 2222,
    processKill() {
      throw new Error("ESRCH");
    }
  });

  t.after(() => {
    releaseBridgeLock(lockPath, lock.fd);
  });

  assert.equal(lock.recoveredStaleLock, true);
  assert.equal(lock.staleLockReason, "dead_pid");
  assert.equal(fs.readFileSync(lockPath, "utf8"), "2222");
});

test("invalid lock content recovers", { concurrency: false }, (t) => {
  const lockPath = createTempLockPath(t);
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  fs.writeFileSync(lockPath, "not-a-pid\n", "utf8");

  const lock = acquireBridgeLock(lockPath, {
    pid: 3333,
    processKill() {
      throw new Error("should not be called");
    }
  });

  t.after(() => {
    releaseBridgeLock(lockPath, lock.fd);
  });

  assert.equal(lock.recoveredStaleLock, true);
  assert.equal(lock.staleLockReason, "invalid_pid");
  assert.equal(fs.readFileSync(lockPath, "utf8"), "3333");
});

test("live pid lock is preserved", { concurrency: false }, (t) => {
  const lockPath = createTempLockPath(t);
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  fs.writeFileSync(lockPath, "4444\n", "utf8");

  assert.throws(() => acquireBridgeLock(lockPath, {
    pid: 5555,
    processKill() {
      return undefined;
    }
  }), /bridge 单实例锁获取失败/);

  assert.equal(fs.readFileSync(lockPath, "utf8"), "4444\n");
});

test("release removes lock file", { concurrency: false }, () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-lock-release-"));
  const lockPath = path.join(tempDir, "data", "bridge.lock");

  const lock = acquireBridgeLock(lockPath, {
    pid: 6666,
    processKill() {
      throw new Error("ESRCH");
    }
  });

  releaseBridgeLock(lockPath, lock.fd);

  assert.equal(fs.existsSync(lockPath), false);
  fs.rmSync(tempDir, { recursive: true, force: true });
});
