import assert from "node:assert/strict";
import test from "node:test";

import { OpenCodeClient } from "../src/opencode-client.mjs";

function createJsonResponse(payload) {
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    async text() {
      return JSON.stringify(payload);
    }
  };
}

test("listSessions supports raw array payload", { concurrency: false }, async (t) => {
  const sessions = [
    { id: "ses_raw_1" },
    { id: "ses_raw_2" }
  ];

  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = async () => createJsonResponse(sessions);

  const client = new OpenCodeClient({
    baseUrl: "http://127.0.0.1:4096",
    directory: "/home/xenozy",
    serverPassword: ""
  });

  assert.deepEqual(await client.listSessions(), sessions);
});

test("listSessions supports wrapped data payload", { concurrency: false }, async (t) => {
  const sessions = [
    { id: "ses_data_1" },
    { id: "ses_data_2" }
  ];

  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = async () => createJsonResponse({ data: sessions });

  const client = new OpenCodeClient({
    baseUrl: "http://127.0.0.1:4096",
    directory: "/home/xenozy",
    serverPassword: ""
  });

  assert.deepEqual(await client.listSessions(), sessions);
});

test("listSessions supports wrapped sessions payload", { concurrency: false }, async (t) => {
  const sessions = [
    { id: "ses_wrapped_1" },
    { id: "ses_wrapped_2" }
  ];

  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = async () => createJsonResponse({ sessions });

  const client = new OpenCodeClient({
    baseUrl: "http://127.0.0.1:4096",
    directory: "/home/xenozy",
    serverPassword: ""
  });

  assert.deepEqual(await client.listSessions(), sessions);
});

test("listSessions preserves directory query", { concurrency: false }, async (t) => {
  let requestedUrl = "";
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = async (url) => {
    requestedUrl = String(url);
    return createJsonResponse([]);
  };

  const client = new OpenCodeClient({
    baseUrl: "http://127.0.0.1:4096",
    directory: "/home/xenozy/project/opencode-telegram-bridge",
    serverPassword: ""
  });

  await client.listSessions();

  assert.match(
    requestedUrl,
    /\/session\?directory=%2Fhome%2Fxenozy%2Fproject%2Fopencode-telegram-bridge/
  );
});
