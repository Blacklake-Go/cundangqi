import assert from "node:assert/strict";
import {
  createHmac,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { before, after, test } from "node:test";
import pg from "pg";
import { cluster } from "../../scripts/database.mjs";

const login = "/auth/wechat/login";
const refresh = "/auth/refresh";
const logout = "/auth/logout";
const me = "/auth/me";
const keys = ["DATABASE_URL", "IDENTITY_LOOKUP_KEY", "IDENTITY_ENCRYPTION_KEY"];
const previous = keys.map((key) => process.env[key]);
const lookup = randomBytes(32);
const encryption = randomBytes(32);
const consent = { terms: randomUUID(), privacy: randomUUID(), agreed: true };
const oldTerms = randomUUID();
const identities = new Map();
const subject = () => randomBytes(21).toString("base64url");
let app,
  db,
  server,
  exchanges = 0;

before(async () => {
  server = await cluster();
  process.env.DATABASE_URL = server.url;
  process.env.IDENTITY_LOOKUP_KEY = lookup.toString("hex");
  process.env.IDENTITY_ENCRYPTION_KEY = encryption.toString("hex");
  db = new pg.Client({ connectionString: server.url });
  await db.connect();
  await db.query(
    `INSERT INTO legal_documents(id,kind,version,content,effective_at) VALUES
    ($1,'terms','1','previous test terms',now()-interval '2 days'),
    ($2,'terms','2','current test terms',now()-interval '1 day'),
    ($3,'privacy','1','current test privacy',now()-interval '1 day')`,
    [oldTerms, consent.terms, consent.privacy],
  );
  const { createApp } = await import("../../apps/api/dist/main.js");
  const { WechatProvider } = await import("../../apps/api/dist/wechat.js");
  const { Failure } = await import("../../apps/api/dist/http.js");
  app = await createApp();
  // Only the external exchange is replaced. Each issued code is single-use.
  app.get(WechatProvider).exchangeIdentity = async (code) => {
    exchanges++;
    const verified = identities.get(code);
    identities.delete(code);
    if (!verified)
      throw new Failure(401, "WECHAT_CODE_INVALID", "请重新微信登录");
    return {
      openid: typeof verified === "function" ? await verified() : verified,
      unionid: null,
    };
  };
  await app.listen(0, "127.0.0.1");
});

after(async () => {
  keys.forEach((key, i) => {
    if (previous[i] === undefined) delete process.env[key];
    else process.env[key] = previous[i];
  });
  try {
    await Promise.all([app?.close(), db?.end()]);
  } finally {
    await server?.stop();
  }
});

function ticket(openid = subject(), installation_id = randomUUID()) {
  const code = randomBytes(16).toString("hex");
  identities.set(code, openid);
  return { code, installation_id, consent: { ...consent } };
}

async function send(path, body, key = randomUUID(), access) {
  const headers = { "content-type": "application/json" };
  if (key && body) headers["idempotency-key"] = key;
  if (access) headers.authorization = "Bearer " + access;
  const response = await fetch((await app.getUrl()) + "/api/v1/client" + path, {
    method: body ? "POST" : "GET",
    headers,
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  assert.equal(response.headers.get("cache-control"), "no-store");
  const result = await response.json();
  assert.ok(
    result.request_id &&
      result.request_id === response.headers.get("x-request-id"),
  );
  assert.deepEqual(Object.keys(result).sort(), [
    response.ok ? "data" : "error",
    "request_id",
  ]);
  if (!response.ok) {
    assert.deepEqual(Object.keys(result.error).sort(), ["code", "message"]);
    assert.ok(
      !/stack|postgres|token_hash|openid|root_code/i.test(result.error.message),
    );
  }
  return { ...result, status: response.status };
}

function refused(response, status, code) {
  assert.equal(response.status, status);
  if (code) assert.equal(response.error.code, code);
}

function issued(response) {
  assert.ok(
    [200, 201].includes(response.status),
    "issue failed: " + response.status + " " + response.error?.code,
  );
  const data = response.data;
  assert.deepEqual(Object.keys(data).sort(), [
    "access_token",
    "expires_in",
    "refresh_token",
    "user",
  ]);
  assert.ok(Number.isSafeInteger(data.expires_in) && data.expires_in > 0);
  assert.ok(
    /^[\w-]{43}$/.test(data.access_token) &&
      /^[\w-]{43}$/.test(data.refresh_token),
  );
  assert.ok(data.access_token !== data.refresh_token);
  assert.deepEqual(Object.keys(data.user).sort(), [
    "channel",
    "channel_account_code",
    "id",
    "onboarding_completed",
  ]);
  assert.equal(data.user.channel, "wechat");
  assert.match(data.user.channel_account_code, /^wx_[A-Z0-9]{8}$/);
  return data;
}
const readSession = (access) => send(me, undefined, null, access);
const rotate = (data, key) =>
  send(refresh, { refresh_token: data.refresh_token }, key);

test("invalid login, stale consent or missing write key cannot register a user", async () => {
  const valid = ticket();
  const prior = exchanges;
  for (const key of [null, "not-a-uuid"])
    refused(await send(login, valid, key), 400);
  for (const patch of [
    { consent: { ...consent, agreed: false } },
    { consent: undefined },
    { installation_id: "invalid" },
    { code: "" },
    { openid: subject() },
    { user_id: randomUUID() },
  ])
    refused(await send(login, { ...valid, ...patch }), 400);
  assert.equal(exchanges, prior);
  for (const wrong of [
    { terms: oldTerms },
    { privacy: consent.terms },
    { terms: randomUUID() },
  ]) {
    const response = await send(login, {
      ...ticket(),
      consent: { ...consent, ...wrong },
    });
    assert.ok(
      [400, 409].includes(response.status),
      "invalid agreement must fail",
    );
  }
  assert.equal((await db.query("SELECT id FROM users")).rowCount, 0);
  assert.equal((await db.query("SELECT id FROM user_sessions")).rowCount, 0);
});

test("provider rejection rolls back identity creation and a spent code cannot issue another session", async () => {
  const initial = (await db.query("SELECT id FROM users")).rowCount;
  const body = ticket();
  const invalid = { ...body, code: randomBytes(16).toString("hex") };
  refused(await send(login, invalid), 401, "WECHAT_CODE_INVALID");
  assert.equal((await db.query("SELECT id FROM users")).rowCount, initial);
  const first = issued(await send(login, body));
  refused(await send(login, body), 401, "WECHAT_CODE_INVALID");
  const sessions = await db.query(
    "SELECT id FROM user_sessions WHERE user_id=$1",
    [first.user.id],
  );
  assert.equal(sessions.rowCount, 1);
});

test("first login persists a separate root, verified protected credential and consent to both versions", async () => {
  const openid = subject();
  const response = await send(login, ticket(openid));
  const data = issued(response);
  const { id, channel_account_code } = data.user;
  assert.equal(data.user.onboarding_completed, false);
  const { rows: credentials } = await db.query(
    `SELECT root_code,provider,subject_hash,encrypted_subject
    FROM users u JOIN user_identity_credentials c ON u.id=c.user_id WHERE user_id=$1`,
    [id],
  );
  assert.equal(credentials.length, 1);
  const { root_code, provider, subject_hash, encrypted_subject } =
    credentials[0];
  assert.ok(
    /^[A-Z0-9]{8}$/.test(root_code) &&
      !channel_account_code.endsWith(root_code),
  );
  assert.ok(
    !JSON.stringify(response).includes(root_code) &&
      !JSON.stringify(response).includes(openid),
  );
  assert.equal(provider, "wechat_openid");
  const hash = createHmac("sha256", lookup)
    .update(provider + "\0" + openid)
    .digest();
  assert.ok(hash.equals(subject_hash));
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryption,
    encrypted_subject.subarray(0, 12),
  );
  decipher.setAAD(hash);
  decipher.setAuthTag(encrypted_subject.subarray(12, 28));
  assert.ok(
    Buffer.concat([
      decipher.update(encrypted_subject.subarray(28)),
      decipher.final(),
    ]).toString() === openid,
  );
  const versions = await db.query(
    "SELECT document_id FROM user_legal_consents WHERE user_id=$1",
    [id],
  );
  assert.deepEqual(
    versions.rows.map((row) => row.document_id).sort(),
    [consent.terms, consent.privacy].sort(),
  );
  const events = await db.query(
    "SELECT event_type FROM user_identity_events WHERE user_id=$1 AND request_id=$2",
    [id, response.request_id],
  );
  assert.ok(events.rows.some((row) => row.event_type === "identity_created"));
  assert.deepEqual((await readSession(data.access_token)).data, data.user);
  refused(await readSession(data.refresh_token), 401);
  refused(await send(refresh, { refresh_token: data.access_token }), 401);
});

test("same login key cannot issue twice even concurrently or disclose the first identity to a changed payload", async () => {
  const body = ticket();
  const key = randomUUID();
  const prior = exchanges;
  const both = await Promise.all([
    send(login, body, key),
    send(login, body, key),
  ]);
  const data = issued(both.find((x) => x.data) ?? both[0]);
  assert.equal(
    both.filter(
      (x) => x.status === 409 && x.error?.code === "IDEMPOTENCY_REPLAY",
    ).length,
    1,
  );
  refused(await send(login, body, key), 409, "IDEMPOTENCY_REPLAY");
  refused(await send(login, ticket(), key), 409, "IDEMPOTENCY_REPLAY");
  assert.equal(exchanges, prior + 1);
  assert.equal(
    (
      await db.query("SELECT id FROM user_sessions WHERE user_id=$1", [
        data.user.id,
      ])
    ).rowCount,
    1,
  );
});

test("simultaneous first sign-ins for one verified subject share one user and channel across devices", async () => {
  const openid = subject();
  const a = ticket(openid);
  const b = ticket(openid);
  const [first, second] = (
    await Promise.all([send(login, a), send(login, b)])
  ).map(issued);
  assert.deepEqual(first.user, second.user);
  assert.ok(first.access_token !== second.access_token);
  const params = [first.user.id];
  assert.equal(
    (
      await db.query(
        "SELECT id FROM user_installations WHERE user_id=$1",
        params,
      )
    ).rowCount,
    2,
  );
  assert.equal(
    (
      await db.query(
        "SELECT document_id FROM user_legal_consents WHERE user_id=$1",
        params,
      )
    ).rowCount,
    2,
  );
  await db.query(
    "UPDATE user_profiles SET onboarding_completed_at=now() WHERE user_id=$1",
    params,
  );
  const returning = issued(
    await send(login, ticket(openid, a.installation_id)),
  );
  assert.deepEqual(returning.user, {
    ...first.user,
    onboarding_completed: true,
  });
  assert.equal(
    (
      await db.query(
        "SELECT id FROM user_installations WHERE user_id=$1",
        params,
      )
    ).rowCount,
    2,
  );
});

test("refresh rotates both secrets, rejects stale material and never mints another pair on retry", async () => {
  const first = issued(await send(login, ticket()));
  refused(await rotate(first, null), 400);
  const key = randomUUID();
  const next = issued(await rotate(first, key));
  assert.deepEqual(first.user, next.user);
  assert.ok(
    first.access_token !== next.access_token &&
      first.refresh_token !== next.refresh_token,
  );
  refused(await rotate(first, key), 409, "IDEMPOTENCY_REPLAY");
  refused(await rotate(first), 401);
  refused(await readSession(first.access_token), 401);
  assert.deepEqual((await readSession(next.access_token)).data, next.user);
});

test("concurrent refresh with distinct keys consumes the old token once", async () => {
  const first = issued(await send(login, ticket()));
  const both = await Promise.all([rotate(first), rotate(first)]);
  const next = issued(both.find((x) => x.data) ?? both[0]);
  assert.equal(both.filter((x) => x.status === 401).length, 1);
  assert.deepEqual((await readSession(next.access_token)).data, first.user);
});

test("accounts on the same device stay separate and logout cannot target another account", async () => {
  const device = randomUUID();
  const a = issued(await send(login, ticket(subject(), device)));
  const b = issued(await send(login, ticket(subject(), device)));
  assert.notEqual(a.user.id, b.user.id);
  assert.notEqual(a.user.channel_account_code, b.user.channel_account_code);
  refused(await send(logout, {}), 401);
  refused(await send(logout, {}, null, a.access_token), 400);
  refused(
    await send(logout, { user_id: b.user.id }, randomUUID(), a.access_token),
    400,
  );
  const response = await send(logout, {}, randomUUID(), a.access_token);
  assert.deepEqual(response.data, { revoked: true });
  refused(await readSession(a.access_token), 401);
  refused(await rotate(a), 401);
  assert.deepEqual((await readSession(b.access_token)).data, b.user);
  assert.deepEqual(issued(await rotate(b)).user, b.user);
});

test("disabled accounts cannot mint sessions using either a new verified code or a refresh token", async () => {
  const openid = subject();
  const account = issued(await send(login, ticket(openid)));
  await db.query("UPDATE users SET status='disabled' WHERE id=$1", [
    account.user.id,
  ]);
  const blocked = await send(login, ticket(openid));
  refused(blocked, 403, "FORBIDDEN");
  assert.equal(
    (
      await db.query(
        "SELECT FROM user_identity_events WHERE user_id=$1 AND request_id=$2 AND event_type='inactive_login_denied'",
        [account.user.id, blocked.request_id],
      )
    ).rowCount,
    1,
  );
  refused(await readSession(account.access_token), 401);
  assert.ok([401, 403].includes((await rotate(account)).status));
  assert.equal(
    (
      await db.query("SELECT id FROM user_sessions WHERE user_id=$1", [
        account.user.id,
      ])
    ).rowCount,
    1,
  );
});

test("refresh expiration prevents reissue and expired access cannot authenticate", async () => {
  const first = issued(await send(login, ticket()));
  await db.query(
    `UPDATE user_sessions SET created_at=now()-interval '45 days',
    expires_at=now()-interval '40 days', refresh_expires_at=now()-interval '1 hour'
    WHERE user_id=$1`,
    [first.user.id],
  );
  refused(await readSession(first.access_token), 401);
  refused(await rotate(first), 401);
});

test("missing or reused identity keys prevent both registration and session creation", async () => {
  const before = (await db.query("SELECT id FROM users")).rowCount;
  try {
    delete process.env.IDENTITY_LOOKUP_KEY;
    refused(await send(login, ticket()), 503, "IDENTITY_UNAVAILABLE");
    process.env.IDENTITY_LOOKUP_KEY = process.env.IDENTITY_ENCRYPTION_KEY;
    refused(await send(login, ticket()), 503, "IDENTITY_UNAVAILABLE");
  } finally {
    process.env.IDENTITY_LOOKUP_KEY = lookup.toString("hex");
  }
  assert.equal((await db.query("SELECT id FROM users")).rowCount, before);
});

test("after a legal update, previous consent remains traceable and reapproval reuses the user", async () => {
  const openid = subject();
  const first = issued(await send(login, ticket(openid)));
  const newer = randomUUID();
  const previousTerms = consent.terms;
  const duringExchange = ticket(async () => {
    await db.query(
      "INSERT INTO legal_documents(id,kind,version,content,effective_at) VALUES ($1,'terms','3','updated test terms',now())",
      [newer],
    );
    return openid;
  });
  refused(await send(login, duringExchange), 409, "CONSENT_OUTDATED");
  const before = exchanges;
  refused(await send(login, ticket(openid)), 409, "CONSENT_OUTDATED");
  assert.equal(exchanges, before);
  const sessions = await db.query(
    "SELECT id FROM user_sessions WHERE user_id=$1",
    [first.user.id],
  );
  assert.equal(sessions.rowCount, 1);
  consent.terms = newer;
  const accepted = issued(await send(login, ticket(openid)));
  assert.deepEqual(accepted.user, first.user);
  const versions = await db.query(
    "SELECT document_id FROM user_legal_consents WHERE user_id=$1",
    [first.user.id],
  );
  assert.deepEqual(
    versions.rows.map((row) => row.document_id).sort(),
    [previousTerms, newer, consent.privacy].sort(),
  );
});
