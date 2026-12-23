import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { WechatProvider } from "../apps/api/dist/wechat.js";
import { Failure } from "../apps/api/dist/http.js";

const opaque = () => randomBytes(24).toString("base64url");
const appid = opaque();
const secret = opaque();
const access = opaque();
const credential = { access_token: access, expires_in: 7200 };
const phone = () => ({
  countryCode: "1",
  purePhoneNumber: "2025550123",
  watermark: { appid, timestamp: Math.floor(Date.now() / 1000) },
});

// This isolated test worker never exercises the real credential exchange or paid phone API.
function setup(t, ...replies) {
  process.env.WECHAT_MINI_PROGRAM_APP_ID = appid;
  process.env.WECHAT_MINI_PROGRAM_APP_SECRET = secret;
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, options });
    const next = replies.shift();
    if (next instanceof Error) throw next;
    return next instanceof Response ? next : Response.json(next);
  });
  return { calls, provider: new WechatProvider() };
}

async function denied(result, status = 503, code = "WECHAT_UNAVAILABLE") {
  await assert.rejects(
    result,
    (error) =>
      error instanceof Failure &&
      error.getStatus() === status &&
      error.code === code &&
      [appid, secret, access].every(
        (value) => !String(error.stack).includes(value),
      ),
  );
}

test("missing configuration and invalid inputs fail before a network request", async (t) => {
  const { calls, provider } = setup(t);
  await denied(provider.exchange(""), 400, "VALIDATION_ERROR");
  await denied(provider.phone("not a code"), 400, "VALIDATION_ERROR");
  await denied(provider.phone(opaque(), ""), 400, "PHONE_NOT_VERIFIED");
  delete process.env.WECHAT_MINI_PROGRAM_APP_SECRET;
  await denied(provider.exchange(opaque()));
  await denied(provider.phone(opaque()));
  assert.equal(calls.length, 0);
});

test("login returns only the verified subject and does not follow redirects", async (t) => {
  const code = opaque() + "+&#=";
  const openid = opaque();
  const { calls, provider } = setup(t, {
    openid,
    session_key: opaque(),
    unionid: opaque(),
  });
  assert.equal(await provider.exchange(code), openid);
  const [{ url, options }] = calls;
  assert.equal(
    url.origin + url.pathname,
    "https://api.weixin.qq.com/sns/jscode2session",
  );
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    appid,
    secret,
    js_code: code,
    grant_type: "authorization_code",
  });
  assert.equal(options.method ?? "GET", "GET");
  assert.equal(options.redirect, "error");
  assert.ok(options.signal instanceof AbortSignal);
});

test("login identity exposes unionid separately and never returns session_key", async (t) => {
  const openid = opaque();
  const unionid = opaque();
  const { provider } = setup(t, {
    openid,
    unionid,
    session_key: opaque(),
  });
  const identity = await provider.exchangeIdentity(opaque());
  assert.deepEqual(identity, { openid, unionid });
  assert.equal("session_key" in identity, false);
});

test("login refuses invalid, blocked and malformed provider responses without disclosing secrets", async (t) => {
  const { calls, provider } = setup(
    t,
    { errcode: 40029, openid: opaque(), errmsg: secret },
    { errcode: 40226 },
    { errcode: 45011 },
    { errcode: -1, openid: opaque() },
    { errcode: "0", openid: opaque() },
    { openid: " " },
    null,
    new Error(secret),
    new Response(secret),
    new Response(secret, { status: 503 }),
  );
  await denied(provider.exchange(opaque()), 401, "WECHAT_CODE_INVALID");
  await denied(provider.exchange(opaque()), 403, "FORBIDDEN");
  await denied(provider.exchange(opaque()), 429, "RATE_LIMITED");
  for (let i = 0; i < 7; i++) await denied(provider.exchange(opaque()));
  assert.equal(calls.length, 10);
});

test("active user OpenID is sent to WeChat, stable token reused, verified number normalized to E.164", async (t) => {
  const { calls, provider } = setup(
    t,
    credential,
    { errcode: 0, phone_info: phone() },
    {
      errcode: 0,
      phone_info: {
        ...phone(),
        countryCode: "44",
        purePhoneNumber: "7700900000",
      },
    },
  );
  const openid = opaque(),
    code = opaque();
  assert.equal(await provider.phone(code, openid), "+12025550123");
  assert.equal(await provider.phone(opaque(), openid), "+447700900000");
  assert.equal(calls.length, 3);
  assert.equal(
    calls[0].url.href,
    "https://api.weixin.qq.com/cgi-bin/stable_token",
  );
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    appid,
    secret,
    grant_type: "client_credential",
    force_refresh: false,
  });
  assert.ok(
    calls.every(
      ({ options }) =>
        options.method === "POST" &&
        options.redirect === "error" &&
        options.signal instanceof AbortSignal,
    ),
  );
  assert.equal(
    calls[1].url.origin + calls[1].url.pathname,
    "https://api.weixin.qq.com/wxa/business/getuserphonenumber",
  );
  assert.equal(calls[1].url.searchParams.get("access_token"), access);
  assert.deepEqual(JSON.parse(calls[1].options.body), { code, openid });
});

test("phone details retain formatted number, country code and watermark metadata", async (t) => {
  const info = { ...phone(), phoneNumber: "+12025550123" };
  const { provider } = setup(t, credential, {
    errcode: 0,
    phone_info: info,
  });
  const details = await provider.phoneDetails(opaque(), opaque());
  assert.equal(details.phone, "+12025550123");
  assert.equal(details.phoneNumber, "+12025550123");
  assert.equal(details.purePhoneNumber, "2025550123");
  assert.equal(details.countryCode, "1");
  assert.deepEqual(details.watermark, info.watermark);
});

test("invalid, stale and other-app phone assertions never become a verified identity", async (t) => {
  const info = phone();
  const now = info.watermark.timestamp;
  const bad = [
    { errcode: 40029, phone_info: info },
    { errcode: 40013, phone_info: info },
    ...[
      undefined,
      { ...info, watermark: undefined },
      { ...info, watermark: { timestamp: now, appid: opaque() } },
      { ...info, watermark: { timestamp: now - 300, appid } },
      { ...info, watermark: { timestamp: now + 600, appid } },
      { ...info, countryCode: "0" },
      { ...info, purePhoneNumber: "1.5" },
      { ...info, purePhoneNumber: "0".repeat(15) },
    ].map((phone_info) => ({ errcode: 0, phone_info })),
  ];
  const { calls, provider } = setup(t, credential, ...bad);
  for (let i = 0; i < bad.length; i++)
    await denied(provider.phone(opaque(), opaque()), 400, "PHONE_NOT_VERIFIED");
  assert.equal(calls.length, bad.length + 1);
});

test("bad token or upstream error cannot trigger an automatic retry of a one-time code", async (t) => {
  const { calls, provider } = setup(
    t,
    { errcode: 40125, ...credential },
    { access_token: access },
    { ...credential, expires_in: 0 },
    credential,
    { errcode: 42001, phone_info: phone() },
    credential,
    { errcode: 0, phone_info: phone() },
  );
  for (let i = 0; i < 4; i++) await denied(provider.phone(opaque(), opaque()));
  assert.equal(calls.length, 5);
  assert.equal(await provider.phone(opaque(), opaque()), "+12025550123");
  assert.equal(calls.length, 7);
});

test("local HTTP + PostgreSQL: bind verifies the active OpenID, rejects replay and competing owners, and audits both outcomes", async (t) => {
  const { cluster } = await import("../scripts/database.mjs");
  const { createApp } = await import("../apps/api/dist/main.js");
  const { Database } = await import("../apps/api/dist/db.js");
  const { getVault } = await import("../apps/api/dist/auth-common.js");
  const { randomUUID } = await import("node:crypto");
  const server = await cluster();
  process.env.DATABASE_URL = server.url;
  process.env.IDENTITY_LOOKUP_KEY = randomBytes(32).toString("hex");
  process.env.IDENTITY_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  process.env.WECHAT_MINI_PROGRAM_APP_ID = appid;
  process.env.WECHAT_MINI_PROGRAM_APP_SECRET = secret;
  let app;
  try {
    app = await createApp();
    await app.listen(0, "127.0.0.1");
    const base = (await app.getUrl()) + "/api/v1/client/auth/";
    const db = app.get(Database);
    const consent = {
      terms: randomUUID(),
      privacy: randomUUID(),
      agreed: true,
    };
    await db.query(
      `INSERT INTO legal_documents(id,kind,version,content,effective_at)
      VALUES($1,'terms','1','test',now()),($2,'privacy','1','test',now())`,
      [consent.terms, consent.privacy],
    );
    const network = globalThis.fetch;
    const identities = new Map();
    const offered = new Map();
    let calls = 0;
    t.mock.method(globalThis, "fetch", async (url, options) => {
      assert.equal(url.origin, "https://api.weixin.qq.com");
      if (url.pathname === "/sns/jscode2session")
        return Response.json({
          openid: identities.get(url.searchParams.get("js_code")),
        });
      if (url.pathname === "/cgi-bin/stable_token")
        return Response.json(credential);
      assert.equal(url.pathname, "/wxa/business/getuserphonenumber");
      calls++;
      const { code, openid } = JSON.parse(options.body);
      const expected = offered.get(code);
      offered.delete(code);
      if (!expected || expected !== openid)
        return Response.json({ errcode: 40029 });
      return Response.json({ errcode: 0, phone_info: phone() });
    });
    async function post(path, body, key = randomUUID(), accessToken) {
      const response = await network(base + path, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(8000),
        headers: {
          "content-type": "application/json",
          "idempotency-key": key,
          ...(accessToken && { authorization: "Bearer " + accessToken }),
        },
        body: JSON.stringify(body),
      });
      return { status: response.status, ...(await response.json()) };
    }
    async function login() {
      const code = opaque();
      const openid = opaque();
      identities.set(code, openid);
      const x = await post("wechat/login", {
        code,
        installation_id: randomUUID(),
        consent,
      });
      assert.equal(x.status, 200);
      return { openid, id: x.data.user.id, bearer: x.data.access_token };
    }
    const [a, b] = await Promise.all([login(), login()]);
    const offer = (user) => {
      const code = opaque();
      offered.set(code, user.openid);
      return { code };
    };
    const claim = (user, body, key) =>
      post("phone/bind", body, key, user?.bearer);
    assert.equal((await claim(null, offer(a))).status, 401);
    assert.equal(
      (await claim(a, { ...offer(a), phone: "+12025550123" })).status,
      400,
    );
    assert.equal(calls, 0);
    assert.equal((await claim(a, offer(b))).error.code, "PHONE_NOT_VERIFIED");
    const before = calls;
    const key = randomUUID();
    const body = offer(a);
    const responses = await Promise.all([
      claim(a, body, key),
      claim(a, body, key),
      claim(b, offer(b)),
    ]);
    assert.equal(calls, before + 2);
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409, 409]);
    assert.deepEqual(
      responses
        .filter((r) => r.error)
        .map((r) => r.error.code)
        .sort(),
      ["IDEMPOTENCY_REPLAY", "IDENTITY_CONFLICT"],
    );
    const winner = responses.findIndex((r) => r.status === 200);
    assert.deepEqual(responses[winner].data, { phone_bound: true });
    const { rows } = await db.query(
      "SELECT user_id,subject_hash,encrypted_subject FROM user_identity_credentials WHERE provider='phone'",
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].user_id, winner === 2 ? b.id : a.id);
    const vault = getVault();
    assert.ok(vault.hash("phone", "+12025550123").equals(rows[0].subject_hash));
    assert.equal(
      vault.open(rows[0].subject_hash, rows[0].encrypted_subject),
      "+12025550123",
    );
    const events = await db.query(
      "SELECT event_type,request_id FROM user_identity_events WHERE event_type LIKE 'phone_%' ORDER BY event_type",
    );
    assert.deepEqual(
      events.rows.map((r) => r.event_type),
      ["phone_bind_conflict", "phone_bound"],
    );
    assert.equal(events.rows[1].request_id, responses[winner].request_id);
    assert.equal(
      events.rows[0].request_id,
      responses.find((r) => r.error?.code === "IDENTITY_CONFLICT").request_id,
    );
  } finally {
    try {
      await app?.close();
    } finally {
      await server.stop();
    }
  }
});
