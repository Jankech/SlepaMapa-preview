import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

const ORIGIN = "https://slepa-mapa.cz";
const request = (path, init = {}) => new Request("https://worker.test" + path, {
  ...init,
  headers: { Origin: ORIGIN, ...(init.headers || {}) },
});

test("leaderboard submissions require a server-issued session and reject zero-second scores", async () => {
  const values = new Map();
  const env = {
    ALLOWED_ORIGINS: ORIGIN,
    LEADERBOARD_RATE_LIMITER: { limit: async () => ({ success: true }) },
    SESSIONS: {
      put: async (key, value) => values.set(key, JSON.parse(value)),
      get: async (key) => values.get(key) ?? null,
      delete: async (key) => values.delete(key),
      list: async () => ({ keys: [], list_complete: true }),
    },
  };
  const started = await worker.fetch(request("/leaderboard/start", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ exercise_id: "sample", mode: "find" }),
  }), env);
  assert.equal(started.status, 201);
  const { session_token } = await started.json();
  values.get("leaderboard-session:" + session_token).started_at = Date.now() - 3000;
  const rejected = await worker.fetch(request("/leaderboard", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Student", exercise_id: "sample", exercise_title: "Sample", mode: "find", errors: 0, duration_seconds: 0, session_token }),
  }), env);
  assert.equal(rejected.status, 400);
});

test("leaderboard submission validates the server-issued session, duration, and nickname", async () => {
  const values = new Map();
  const env = {
    ALLOWED_ORIGINS: ORIGIN,
    LEADERBOARD_RATE_LIMITER: { limit: async () => ({ success: true }) },
    SESSIONS: {
      put: async (key, value) => values.set(key, JSON.parse(value)),
      get: async (key) => values.get(key) ?? null,
      delete: async (key) => values.delete(key),
      list: async () => ({ keys: [], list_complete: true }),
    },
  };
  const started = await worker.fetch(request("/leaderboard/start", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ exercise_id: "sample", mode: "find" }),
  }), env);
  const { session_token } = await started.json();
  values.get("leaderboard-session:" + session_token).started_at = Date.now() - 5000;
  const invalidName = await worker.fetch(request("/leaderboard", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "kurva", exercise_id: "sample", exercise_title: "Sample", mode: "find", errors: 0, duration_seconds: 5, session_token }),
  }), env);
  assert.equal(invalidName.status, 400);
  const accepted = await worker.fetch(request("/leaderboard", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Student", exercise_id: "sample", exercise_title: "Sample", mode: "find", errors: 0, duration_seconds: 5, session_token }),
  }), env);
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).accepted, true);
  assert.equal(values.has("leaderboard-session:" + session_token), false);
});

test("admin read endpoints have a dedicated rate limiter", async () => {
  let observed = "";
  const response = await worker.fetch(request("/summary", {
    headers: { "CF-Connecting-IP": "192.0.2.55" },
  }), {
    ALLOWED_ORIGINS: ORIGIN,
    ADMIN_READ_RATE_LIMITER: { limit: async ({ key }) => { observed = key; return { success: false }; } },
    SESSIONS: { list: async () => { throw new Error("heavy query must not run after rate limit"); } },
  });
  assert.equal(response.status, 429);
  assert.equal(observed, "/summary:192.0.2.55");
  assert.equal(response.headers.get("Retry-After"), "60");
});

test("admin read rate limiting does not affect public leaderboard reads", async () => {
  const response = await worker.fetch(request("/leaderboard?exercise_id=sample&mode=find"), {
    ALLOWED_ORIGINS: ORIGIN,
    ADMIN_READ_RATE_LIMITER: { limit: async () => ({ success: false }) },
    SESSIONS: { get: async () => [] },
  });
  assert.equal(response.status, 200);
});

test("admin summary remains available if its optional rate limiter is not configured", async () => {
  const response = await worker.fetch(request("/summary"), {
    ALLOWED_ORIGINS: ORIGIN,
    SESSIONS: { list: async () => ({ keys: [] }) },
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).sessions, 0);
});

test("admin summary remains available if its optional rate limiter throws", async () => {
  const response = await worker.fetch(request("/summary"), {
    ALLOWED_ORIGINS: ORIGIN,
    ADMIN_READ_RATE_LIMITER: { limit: async () => { throw new Error("simulated limiter outage"); } },
    SESSIONS: { list: async () => ({ keys: [] }) },
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).sessions, 0);
});

test("GET /summary is available without ADMIN_TOKEN", async () => {
  const response = await worker.fetch(request("/summary"), {
    ALLOWED_ORIGINS: ORIGIN,
    ADMIN_READ_RATE_LIMITER: { limit: async () => ({ success: true }) },
    SESSIONS: { list: async () => ({ keys: [] }) },
  });
  assert.equal(response.status, 200);
});

test("GET /summary accepts requests without an admin token", async () => {
  const response = await worker.fetch(request("/summary", {
    headers: { "X-Admin-Token": "correct-secret" },
  }), {
    ALLOWED_ORIGINS: ORIGIN,
    ADMIN_TOKEN: "correct-secret",
    ADMIN_READ_RATE_LIMITER: { limit: async () => ({ success: true }) },
    SESSIONS: { list: async () => ({ keys: [] }) },
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).sessions, 0);
});


test("POST /event stores validated page-view events without raw IP or query text", async () => {
  let stored = null;
  const response = await worker.fetch(request("/event", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "192.0.2.9" },
    body: JSON.stringify({
      event_name: "page_view",
      session_id: "00000000-0000-4000-8000-000000000001",
      page_path: "/evropa/reky/",
      referrer_host: "example.com",
      utm_source: "newsletter",
      query_length: 12,
    }),
  }), {
    ALLOWED_ORIGINS: ORIGIN,
    IP_HASH_SECRET: "test-hmac-secret",
    SESSIONS: { put: async (key, value, options) => { stored = { key, record: JSON.parse(value), options }; } },
  });
  assert.equal(response.status, 202);
  assert.equal(stored.record.event_name, "page_view");
  assert.equal(stored.record.page_path, "/evropa/reky/");
  assert.equal(stored.record.referrer_host, "example.com");
  assert.equal(stored.record.ip_hash.length, 64);
  assert.equal("ip" in stored.record, false);
  assert.equal("query" in stored.record, false);
  assert.equal(stored.options.expirationTtl, 7776000);
});

test("POST /event rejects unknown event names and malformed paths", async () => {
  const base = {
    session_id: "00000000-0000-4000-8000-000000000001",
    page_path: "/",
  };
  const unknown = await worker.fetch(request("/event", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({...base,event_name:"custom_event"}),
  }), { ALLOWED_ORIGINS: ORIGIN, SESSIONS: { put: async () => {} } });
  assert.equal(unknown.status, 400);
  const malformed = await worker.fetch(request("/event", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({...base,event_name:"page_view",page_path:"/path?email=private@example.com"}),
  }), { ALLOWED_ORIGINS: ORIGIN, SESSIONS: { put: async () => {} } });
  assert.equal(malformed.status, 400);
});

test("public writes are rate limited with an HMAC key", async () => {
  let observedKey = "";
  const response = await worker.fetch(request("/feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "192.0.2.1" },
    body: JSON.stringify({ message: "test" }),
  }), {
    ALLOWED_ORIGINS: ORIGIN,
    IP_HASH_SECRET: "test-hmac-secret",
    WRITE_RATE_LIMITER: { limit: async ({ key }) => { observedKey = key; return { success: false }; } },
  });
  assert.equal(response.status, 429);
  assert.match(observedKey, /^[a-f0-9]{64}$/);
});

test("public writes remain available if the optional rate-limit binding is missing", async () => {
  let stored = false;
  const response = await worker.fetch(request("/request", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: "test" }),
  }), {
    ALLOWED_ORIGINS: ORIGIN,
    SESSIONS: { put: async () => { stored = true; } },
  });
  assert.equal(response.status, 201);
  assert.equal(stored, true);
});

test("public writes remain available if the rate-limit HMAC secret is missing", async () => {
  let stored = false, called = false;
  const response = await worker.fetch(request("/feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: "test" }),
  }), {
    ALLOWED_ORIGINS: ORIGIN,
    SESSIONS: { put: async () => { stored = true; } },
    WRITE_RATE_LIMITER: { limit: async () => { called = true; return { success: true }; } },
  });
  assert.equal(response.status, 201);
  assert.equal(stored, true);
  assert.equal(called, false);
});

test("POST /delete preview is available without ADMIN_TOKEN", async () => {
  const response = await worker.fetch(request("/delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "preview", exercise_id: "sample-exercise" }),
  }), {
    ALLOWED_ORIGINS: ORIGIN,
    SESSIONS: { list: async () => ({ keys: [] }) },
  });
  assert.equal(response.status, 200);
});

test("POST /delete rejects destructive requests without ADMIN_TOKEN", async () => {
  const response = await worker.fetch(request("/delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "delete", exercise_id: "sample-exercise" }),
  }), {
    ALLOWED_ORIGINS: ORIGIN,
    SESSIONS: { list: async () => ({ keys: [] }) },
  });
  assert.equal(response.status, 401);
});

test("public writes reject payloads larger than 64 KB", async () => {
  const response = await worker.fetch(request("/feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "x".repeat(65537),
  }), { ALLOWED_ORIGINS: ORIGIN });
  assert.equal(response.status, 413);
});

test("GET /summary includes average session duration and per-day exercise stats", async () => {
  const record = {
    session_id: "00000000-0000-4000-8000-000000000001",
    exercise_id: "europe-capitals",
    exercise_title: "Slepá mapa Evropy – hlavní města",
    started_at: new Date().toISOString(),
    status: "completed",
    attempts: 12,
    errors: 2,
    duration_seconds: 180,
    ip_hash: "visitor-hash",
    ip_hash_month: new Date().toISOString().slice(0,7),
  };
  const response = await worker.fetch(request("/summary", { headers: { "X-Admin-Token": "correct-secret" } }), {
    ALLOWED_ORIGINS: ORIGIN,
    ADMIN_TOKEN: "correct-secret",
    ADMIN_READ_RATE_LIMITER: { limit: async () => ({ success: true }) },
    SESSIONS: {
      list: async ({ prefix }) => prefix === "session:" ? ({ keys: [{ name: "session:" + record.session_id }] }) : ({ keys: [] }),
      get: async (keys) => new Map(keys.map(key => [key, key === "session:" + record.session_id ? record : null]).filter(([, value]) => value)),
    },
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.average_duration_seconds, 180);
  const today = data.daily.at(-1);
  assert.equal(today.exercises[0].exercise_id, "europe-capitals");
  assert.equal(today.exercises[0].sessions, 1);
  assert.equal(today.exercises[0].attempts, 12);
});

test("GET /admin/leaderboards is available without the admin token", async () => {
  const response = await worker.fetch(request("/admin/leaderboards"), {
    ALLOWED_ORIGINS: ORIGIN,
    ADMIN_TOKEN: "correct-secret",
    ADMIN_READ_RATE_LIMITER: { limit: async () => ({ success: true }) },
    SESSIONS: { list: async () => ({ keys: [] }) },
  });
  assert.equal(response.status, 200);
});

test("GET /admin/leaderboards groups stored TOP 10 results by exercise and mode", async () => {
  const records = {
    "leaderboard:europe%3Acapitals:find:__top10": [
      { exercise_id: "europe:capitals", exercise_title: "Hlavní města Evropy", mode: "find", created_at: "2026-12-06T10:00:00.000Z" },
      { exercise_id: "europe:capitals", exercise_title: "Hlavní města Evropy", mode: "find", created_at: "2026-12-06T11:00:00.000Z" },
    ],
    "leaderboard:europe%3Acapitals:identify:__top10": [
      { exercise_id: "europe:capitals", exercise_title: "Hlavní města Evropy", mode: "identify", created_at: "2026-12-07T08:00:00.000Z" },
    ],
  };
  const response = await worker.fetch(request("/admin/leaderboards", {
    headers: { "X-Admin-Token": "correct-secret" },
  }), {
    ALLOWED_ORIGINS: ORIGIN,
    ADMIN_TOKEN: "correct-secret",
    ADMIN_READ_RATE_LIMITER: { limit: async () => ({ success: true }) },
    SESSIONS: {
      list: async () => ({ keys: Object.keys(records).map(name => ({ name })) }),
      get: async keys => new Map(keys.map(key => [key, records[key]]).filter(([, value]) => value)),
    },
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.groups.length, 2);
  assert.deepEqual(data.groups.map(group => group.mode), ["identify", "find"]);
  assert.equal(data.groups[0].exercise_id, "europe:capitals");
  assert.equal(data.groups[0].count, 1);
  assert.equal(data.groups[1].count, 2);
  assert.equal(data.groups[1].latest_at, "2026-12-06T11:00:00.000Z");
});


test("scheduled daily report sends only at 08:00 Amsterdam time and uses the existing EMAIL_TO", async () => {
  const values = new Map([
    ["session:one", { started_at: "2026-12-06T09:00:00.000Z", status: "completed", exercise_id: "cz-regions", exercise_title: "Kraje ČR" }],
    ["session:two", { started_at: "2026-12-06T10:00:00.000Z", status: "in_progress", exercise_id: "cz-regions", exercise_title: "Kraje ČR" }],
    ["leaderboard-event:2026-12-06:entry1", "1"],
    ["leaderboard:cz-regions:find:__top10", [{ id: "entry1" }, { id: "entry2" }]],
  ]);
  const sent = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    sent.push({ url, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ id: "email-id" }), { status: 200 });
  };
  const kv = {
    get: async key => Array.isArray(key) ? new Map(key.map(item => [item, values.get(item) ?? null]).filter(([, value]) => value !== null)) : (values.get(key) ?? null),
    put: async (key, value) => { values.set(key, value); },
    list: async ({ prefix, cursor, limit }) => {
      const keys = [...values.keys()].filter(key => key.startsWith(prefix)).map(name => ({ name })).slice(0, limit || 1000);
      return { keys, list_complete: true };
    },
  };
  let pending;
  try {
    worker.scheduled({ scheduledTime: Date.parse("2026-12-07T07:00:00.000Z") }, {
      SESSIONS: kv, EMAIL_TO: "existing@example.test", EMAIL_FROM: "reports@example.test", RESEND_API_KEY: "test-key",
    }, { waitUntil: promise => { pending = promise; } });
    await pending;
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].body.to, ["existing@example.test"]);
    assert.match(sent[0].body.subject, /2026-12-06/);
    assert.match(sent[0].body.text, /Relace zahájené: 2/);
    assert.match(sent[0].body.text, /Nové přijaté výsledky žebříčku: 1/);
    assert.match(sent[0].body.text, /Aktuálně uložené TOP 10 záznamy: 2/);
    assert.ok(values.has("daily-report-sent:2026-12-06"));
    pending = undefined;
    worker.scheduled({ scheduledTime: Date.parse("2026-12-07T07:00:00.000Z") }, {
      SESSIONS: kv, EMAIL_TO: "existing@example.test", EMAIL_FROM: "reports@example.test", RESEND_API_KEY: "test-key",
    }, { waitUntil: promise => { pending = promise; } });
    await pending;
    assert.equal(sent.length, 1, "same report day must not be sent twice");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("scheduled daily report does not send at the other seasonal cron hour", async () => {
  let sent = false;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { sent = true; return new Response("{}", { status: 200 }); };
  let pending;
  try {
    worker.scheduled({ scheduledTime: Date.parse("2026-12-07T06:00:00.000Z") }, {
      EMAIL_TO: "existing@example.test", EMAIL_FROM: "reports@example.test", RESEND_API_KEY: "test-key",
      SESSIONS: { get: async () => null, list: async () => ({ keys: [] }), put: async () => {} },
    }, { waitUntil: promise => { pending = promise; } });
    await pending;
    assert.equal(sent, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("feedback accepts an optional reply email and stores it with the message", async () => {
  let stored = null;
  const response = await worker.fetch(request("/feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: "Řeka chybí", email: "tester@example.test" }),
  }), {
    ALLOWED_ORIGINS: ORIGIN,
    SESSIONS: { put: async (key, value) => { stored = { key, record: JSON.parse(value) }; } },
  });
  assert.equal(response.status, 201);
  assert.equal(stored.record.email, "tester@example.test");
  assert.equal(stored.record.message, "Řeka chybí");
});

test("feedback email is optional and invalid email addresses are rejected", async () => {
  let stored = false;
  const optionalResponse = await worker.fetch(request("/issue", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: "Test bez e-mailu" }),
  }), {
    ALLOWED_ORIGINS: ORIGIN,
    SESSIONS: { put: async () => { stored = true; } },
  });
  assert.equal(optionalResponse.status, 201);
  assert.equal(stored, true);

  const invalidResponse = await worker.fetch(request("/feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: "Test", email: "not-an-email" }),
  }), {
    ALLOWED_ORIGINS: ORIGIN,
    SESSIONS: { put: async () => { throw new Error("must not store invalid email"); } },
  });
  assert.equal(invalidResponse.status, 400);
  assert.equal((await invalidResponse.json()).error, "Invalid email address");
});

test("GET /popular is public and returns only recent exercise IDs, most used first", async () => {
  const recent = new Date().toISOString();
  const data = new Map([
    ["session:1", { exercise_id: "rivers", started_at: recent }],
    ["session:2", { exercise_id: "regions", started_at: recent }],
    ["session:3", { exercise_id: "regions", started_at: recent }],
    ["session:4", { exercise_id: "old", started_at: "2000-01-01T00:00:00Z" }],
  ]);
  let cached = null;
  const env = { ALLOWED_ORIGINS: ORIGIN, SESSIONS: {
    get: async key => Array.isArray(key) ? new Map(key.map(name => [name, data.get(name)])) : cached,
    list: async () => ({ keys: [...data.keys()].map(name => ({ name })) }),
    put: async (key, value) => { cached = JSON.parse(value); },
  } };
  const response = await worker.fetch(request("/popular"), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ids: ["regions", "rivers"] });
  data.clear();
  assert.deepEqual(await (await worker.fetch(request("/popular"), env)).json(), { ids: ["regions", "rivers"] });
});

test("exercise variants count as one exercise in /popular and /delete", async () => {
  const now = new Date().toISOString();
  const data = new Map([
    ["session:1", { exercise_id: "regions::easy::all", started_at: now }],
    ["session:2", { exercise_id: "regions::hard::all", started_at: now }],
    ["session:3", { exercise_id: "rivers::all::all", started_at: now }],
  ]);
  const env = { ALLOWED_ORIGINS: ORIGIN, SESSIONS: {
    list: async ({ prefix }) => ({ keys: [...data.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })) }),
    get: async keys => Array.isArray(keys) ? new Map(keys.map(k => [k, data.get(k)])) : null,
    put: async () => {},
  } };
  const popular = await (await worker.fetch(request("/popular"), env)).json();
  assert.deepEqual(popular.ids, ["regions", "rivers"]);
  const preview = await (await worker.fetch(request("/delete", { method: "POST", body: JSON.stringify({ action: "preview", exercise_id: "regions" }) }), env)).json();
  assert.equal(preview.sessions, 2);
});
