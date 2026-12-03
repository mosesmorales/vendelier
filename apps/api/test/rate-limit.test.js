import { createApp } from "../dist/create-app.js";
import { RateLimiter } from "../dist/commerce/rate-limit.js";

const ENV_KEYS = [
  "RATE_LIMIT_LOGIN_MAX",
  "RATE_LIMIT_LOGIN_CLIENT_MAX",
  "RATE_LIMIT_CHECKOUT_MAX",
  "RATE_LIMIT_CHECKOUT_CLIENT_MAX",
  "RATE_LIMIT_DISABLED",
  "API_TRUST_PROXY",
];
const saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = saved[key];
    }
  }
});

test("counts hits in a fixed window and reports when to retry", () => {
  let now = 1_000;
  const limiter = new RateLimiter(() => now);
  expect(limiter.hit("k", 2, 10_000)).toEqual({ allowed: true, retryAfterSeconds: 10 });
  expect(limiter.hit("k", 2, 10_000).allowed).toBe(true);
  now += 4_000;
  expect(limiter.hit("k", 2, 10_000)).toEqual({ allowed: false, retryAfterSeconds: 6 });
  expect(limiter.hit("other", 2, 10_000).allowed).toBe(true);
  now += 6_000;
  expect(limiter.hit("k", 2, 10_000).allowed).toBe(true);
});

async function withApp(run) {
  const app = await createApp({ logger: false });
  try {
    await app.listen(0, "127.0.0.1");
    await run(await app.getUrl());
  } finally {
    await app.close();
  }
}

const post = (url, body, headers = {}) => fetch(url, {
  method: "POST",
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(body),
});

// The guard runs before validation, so malformed bodies (answered with 400 without touching the database)
// still use up the budget. That lets these tests run without PostgreSQL.
test("limits sign-in attempts per account and per client", async () => {
  process.env.RATE_LIMIT_LOGIN_MAX = "3";
  process.env.RATE_LIMIT_LOGIN_CLIENT_MAX = "5";
  await withApp(async (base) => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect((await post(`${base}/auth/login`, { email: "Victim@Example.com " })).status).toBe(400);
    }
    const blocked = await post(`${base}/auth/login`, { email: "victim@example.com" });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await blocked.json()).message).toMatch(/Too many sign-in attempts/);

    // Another account from the same client still has room until the per-client budget runs out.
    expect((await post(`${base}/auth/login`, { email: "other@example.com" })).status).toBe(400);
    expect((await post(`${base}/auth/login`, { email: "third@example.com" })).status).toBe(429);
  });
});

test("another account keeps its own per-account budget", async () => {
  process.env.RATE_LIMIT_LOGIN_MAX = "2";
  process.env.RATE_LIMIT_LOGIN_CLIENT_MAX = "10";
  await withApp(async (base) => {
    await post(`${base}/auth/login`, { email: "a@example.com" });
    await post(`${base}/auth/login`, { email: "a@example.com" });
    expect((await post(`${base}/auth/login`, { email: "a@example.com" })).status).toBe(429);
    expect((await post(`${base}/auth/login`, { email: "b@example.com" })).status).toBe(400);
  });
});

test("limits checkouts per store and client", async () => {
  process.env.RATE_LIMIT_CHECKOUT_MAX = "2";
  await withApp(async (base) => {
    expect((await post(`${base}/store/demo/checkout`, {})).status).toBe(400);
    expect((await post(`${base}/store/demo/checkout`, {})).status).toBe(400);
    expect((await post(`${base}/store/demo/checkout`, {})).status).toBe(429);
    expect((await post(`${base}/store/other/checkout`, {})).status).toBe(400);
  });
});

test("uses the address appended by a trusted proxy", async () => {
  process.env.RATE_LIMIT_LOGIN_CLIENT_MAX = "1";
  process.env.API_TRUST_PROXY = "true";
  await withApp(async (base) => {
    const from = (address) => ({ "X-Forwarded-For": `203.0.113.9, ${address}` });
    expect((await post(`${base}/auth/login`, { email: "a@example.com" }, from("198.51.100.1"))).status).toBe(400);
    expect((await post(`${base}/auth/login`, { email: "b@example.com" }, from("198.51.100.1"))).status).toBe(429);
    expect((await post(`${base}/auth/login`, { email: "c@example.com" }, from("198.51.100.2"))).status).toBe(400);
  });
});

test("keeps the per-account budget when the client address changes", async () => {
  process.env.RATE_LIMIT_LOGIN_MAX = "1";
  process.env.API_TRUST_PROXY = "true";
  await withApp(async (base) => {
    const from = (address) => ({ "X-Forwarded-For": address });
    expect((await post(`${base}/auth/login`, { email: "a@example.com" }, from("198.51.100.1"))).status).toBe(400);
    expect((await post(`${base}/auth/login`, { email: "A@example.com" }, from("198.51.100.2"))).status).toBe(429);
  });
});

test("can be disabled through the environment", async () => {
  process.env.RATE_LIMIT_LOGIN_MAX = "1";
  process.env.RATE_LIMIT_DISABLED = "true";
  await withApp(async (base) => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect((await post(`${base}/auth/login`, { email: "a@example.com" })).status).toBe(400);
    }
  });
});
