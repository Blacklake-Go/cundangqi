import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { before, after, test } from "node:test";
import pg from "pg";
import { cluster } from "../../scripts/database.mjs";

const details = "/profile/professional";
const preferences = "/profile/preferences";
const privacy = "/privacy/requests";
const key = () => randomBytes(32).toString("hex");
const secret = key();
const suffix = () => randomBytes(4).toString("hex").toUpperCase();
const contact = { phone: "+12025550187", email: randomUUID() + "@example.invalid" };
const body = {
  height: "171.23",
  weight: "58.25",
  shoe: "38.5",
  bust: "82.1",
  waist: "65.45",
  hips: "88.90",
  clothing: "S",
  styling: randomUUID(),
  skills: randomUUID(),
};
const privateFields = [
  contact.phone,
  contact.email,
  body.styling,
  body.skills,
  body.height,
  body.waist,
  secret,
];
const defaults = {
  timezone: "Asia/Shanghai",
  currency: "CNY",
  week_start: 0,
  schedule_status: "pending",
  date_display: "YYYY-MM-DD",
};
let db, server, app, base, owner, other;
const readSafely = (value) =>
  assert.ok(
    !privateFields.some((item) => JSON.stringify(value).includes(item)),
    "private value escaped expected response",
  );
async function identity(nickname) {
  const token = randomBytes(32).toString("base64url");
  const {
    rows: [{ id }],
  } = await db.query("INSERT INTO users(root_code) VALUES($1) RETURNING id", [suffix()]);
  await db.query(
    "INSERT INTO user_profiles(user_id,nickname,profession,onboarding_completed_at) VALUES($1,$2,$3,now())",
    [id, nickname, nickname ? "actor" : null],
  );
  await db.query(
    "INSERT INTO user_channel_accounts(user_id,channel,channel_account_code) VALUES($1,'wechat',$2)",
    [id, "wx_" + suffix()],
  );
  await db.query(
    `WITH i AS (INSERT INTO user_installations(user_id,channel,device_hash) VALUES($1,'wechat',$2) RETURNING id)
  INSERT INTO user_sessions(user_id,installation_id,token_hash,expires_at)
  SELECT $1,id,$3,now()+interval '10 minutes' FROM i`,
    [id, randomBytes(32), createHash("sha256").update(token).digest()],
  );
  return { id, token };
}
before(async () => {
  server = await cluster();
  process.env.DATABASE_URL = server.url;
  process.env.PROFILE_ENCRYPTION_KEY = secret;
  process.env.IDENTITY_LOOKUP_KEY = key();
  process.env.IDENTITY_ENCRYPTION_KEY = key();
  process.env.CONTACT_ENCRYPTION_KEY = key();
  db = new pg.Client({ connectionString: server.url });
  await db.connect();
  owner = await identity("now");
  other = await identity(null);
  const { createApp } = await import("../../apps/api/dist/main.js");
  app = await createApp();
  await app.listen(0, "127.0.0.1");
  base = (await app.getUrl()) + "/api/v1/client";
});
after(async () => {
  try {
    if (other) {
      for (const table of [
        "user_body_profiles",
        "user_professional_profiles",
        "user_privacy_preferences",
        "privacy_requests",
        "client_commands",
      ]) {
        assert.equal(
          (await db.query("SELECT 1 FROM " + table + " WHERE user_id<>$1 LIMIT 1", [owner.id])).rowCount,
          0,
          "unexpected test data for second identity",
        );
      }
      for (const table of [
        "client_commands",
        "profile_audit_events",
        "user_profiles",
        "user_professional_profiles",
        "user_body_profiles",
      ]) {
        const { rows } = await db.query(
          "SELECT to_jsonb(t) record FROM " + table + " t WHERE user_id=$1",
          [owner.id],
        );
        readSafely(rows);
      }
    }
  } finally {
    try {
      await Promise.all([app?.close(), db?.end()]);
    } finally {
      await server?.stop();
    }
  }
});

async function api(
  path,
  payload,
  { actor = owner, status = 200, idempotency = randomUUID(), method = payload ? "POST" : "GET" } = {},
) {
  const request = await fetch(base + path, {
    method,
    headers: {
      ...(actor && { Authorization: "Bearer " + actor.token }),
      ...(payload && { "Content-Type": "application/json" }),
      ...(payload && idempotency && { "Idempotency-Key": idempotency }),
    },
    body: JSON.stringify(payload),
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  const response = await request.json();
  assert.ok(
    [status].flat().includes(request.status),
    method + " " + path.split("?")[0] + " returned " + request.status + " " + response.error?.code,
  );
  assert.equal(request.headers.get("cache-control"), "no-store");
  assert.ok(response.request_id && response.request_id === request.headers.get("x-request-id"));
  assert.deepEqual(Object.keys(response).sort(), [request.ok ? "data" : "error", "request_id"]);
  if (!request.ok || actor !== owner || path !== details) readSafely(response);
  if (!request.ok) {
    assert.ok(!/stack|cipher|nonce|decrypt|postgres|database/i.test(response.error.message));
    return response.error.code;
  }
  return response.data;
}
const cached = async (idempotency) =>
  (
    await db.query("SELECT response FROM client_commands WHERE user_id=$1 AND idempotency_key=$2", [
      owner.id,
      idempotency,
    ])
  ).rows;
const encrypted = async () =>
  (
    await db.query(
      `SELECT p.encrypted_contact,b.encrypted_body FROM user_professional_profiles p
 LEFT JOIN user_body_profiles b USING(user_id) WHERE user_id=$1`,
      [owner.id],
    )
  ).rows[0];
const savePrivate = () => api(details, { contact, body });
const equalSecrets = (a, b) =>
  assert.ok(
    JSON.stringify(a, Object.keys(a).sort()) === JSON.stringify(b, Object.keys(b).sort()),
    "private fixture value did not round trip",
  );

test("profile: existing onboarding role is readable, no mandatory private data, default reads are minimal", async () => {
  const basic = await api("/profile");
  assert.equal(basic.nickname, "now");
  assert.equal(basic.profession, "actor");
  assert.equal(basic.onboarding_completed, true);
  const own = await api(details);
  assert.deepEqual(own.roles, ["actor"]);
  assert.equal(own.body, null);
  assert.ok(!own.contact.phone && !own.contact.email);
  assert.deepEqual(await api(preferences), defaults);
  assert.deepEqual(await api(privacy), []);
});

test("profile: role order, confidential fields and audit-safe command replay without creating login credentials", async () => {
  const idempotency = randomUUID();
  const roles = ["host", "model", "actor"];
  const payload = { contact, body, roles, stage_name: "now 职业" };
  const saved = await api(details, payload, { idempotency });
  equalSecrets(saved.contact, contact);
  equalSecrets(saved.body, body);
  assert.deepEqual(saved.roles, roles);
  const first = await encrypted();
  for (const field of ["encrypted_contact", "encrypted_body"]) {
    assert.ok(first[field].length >= 29);
    for (const value of privateFields) assert.ok(!first[field].includes(value));
  }
  const retry = await api(details, payload, { idempotency });
  equalSecrets(retry.contact, contact);
  equalSecrets(retry.body, body);
  const same = await encrypted();
  assert.ok(
    first.encrypted_contact.equals(same.encrypted_contact) &&
      first.encrypted_body.equals(same.encrypted_body),
  );
  await api(details, { stage_name: "now 改动" }, { idempotency, status: 409 });
  readSafely(await cached(idempotency));
  const publicView = await api("/profile");
  assert.equal(publicView.profession, "host");
  const session = await api("/auth/me");
  for (const field of [
    "body",
    "contact",
    "phone",
    "email",
    "root_code",
    "encrypted_body",
    "encrypted_contact",
  ]) {
    assert.ok(!Object.hasOwn(publicView, field));
    assert.ok(!Object.hasOwn(session, field));
  }
  assert.equal(
    (await db.query("SELECT 1 FROM user_identity_credentials WHERE user_id=$1", [owner.id])).rowCount,
    0,
  );
});

test("profile: PATCH and WeChat POST merge concurrent changes without losing the unedited private block", async () => {
  await savePrivate();
  await Promise.all([
    api(details, { roles: ["creator", "host"] }, { method: "PATCH" }),
    api(details, { stage_name: "now 并发" }),
  ]);
  const merged = await api(details);
  assert.deepEqual(merged.roles, ["creator", "host"]);
  assert.equal(merged.stage_name, "now 并发");
  equalSecrets(merged.contact, contact);
  equalSecrets(merged.body, body);
  const cleared = await api(details, { body: null });
  assert.equal(cleared.body, null);
  equalSecrets(cleared.contact, contact);
  const redacted = await api(details, { contact: { phone: "", email: "" } });
  assert.ok(!redacted.contact.phone && !redacted.contact.email);
  assert.equal((await api(details)).body, null);
});

test("profile: missing auth, malformed values, forged ownership and duplicate roles are rejected", async () => {
  for (const path of [details, preferences, privacy]) {
    await api(path, undefined, { actor: null, status: 401 });
  }
  for (const [path, payload] of [
    [details, { roles: ["host"] }],
    [preferences, defaults],
    [privacy, { kind: "export" }],
  ]) {
    await api(path, payload, { actor: null, status: 401 });
    await api(path, payload, { idempotency: null, status: 400 });
    await api(path, { ...payload, user_id: owner.id }, { actor: other, status: 400 });
  }
  for (const invalid of [
    {},
    { roles: ["host", "host"] },
    { roles: ["unknown"] },
    { contact: { ...contact, phone: "---" } },
    { contact: { ...contact, email: "not an email" } },
    { body: { ...body, height: "0" } },
    { body: { ...body, weight: "80.123" } },
    { body: { ...body, waist: -1 } },
    { body: { ...body, share: true } },
    { stage_name: "a\u0000b" },
    { timezone: "Africa/Unknown" },
    { root_code: suffix() },
  ]) {
    await api(details, invalid, { status: 400 });
  }
});

test("profile: wrong or absent key prevents reading, partial mutation and idempotency commit", async () => {
  await savePrivate();
  const baseline = await api("/profile");
  const encoded = await encrypted();
  const idempotency = randomUUID();
  const payload = { stage_name: "now 密钥恢复", body: { ...body, skills: randomUUID() } };
  try {
    process.env.PROFILE_ENCRYPTION_KEY = key();
    await api(details, undefined, { status: 503 });
    await api(details, payload, { status: 503, idempotency });
    delete process.env.PROFILE_ENCRYPTION_KEY;
    await api(details, undefined, { status: 503 });
    await api(details, payload, { status: 503, idempotency });
  } finally {
    process.env.PROFILE_ENCRYPTION_KEY = secret;
  }
  assert.equal((await api("/profile")).stage_name, baseline.stage_name);
  assert.equal((await cached(idempotency)).length, 0);
  const after = await encrypted();
  assert.ok(
    encoded.encrypted_contact.equals(after.encrypted_contact) &&
      encoded.encrypted_body.equals(after.encrypted_body),
  );
  const restored = await api(details, payload, { idempotency });
  assert.equal(restored.stage_name, payload.stage_name);
  equalSecrets(restored.body, payload.body);
});

test("profile: swapping encrypted fields or altering one byte never produces a plausible private profile", async () => {
  await savePrivate();
  const original = await encrypted();
  const altered = Buffer.from(original.encrypted_contact);
  altered[altered.length - 1] ^= 1;
  const replace = (bytes) =>
    db.query("UPDATE user_professional_profiles SET encrypted_contact=$1 WHERE user_id=$2", [
      bytes,
      owner.id,
    ]);
  try {
    await replace(altered);
    await api(details, undefined, { status: 503 });
    await replace(original.encrypted_body);
    await api(details, undefined, { status: 503 });
  } finally {
    await replace(original.encrypted_contact);
  }
  equalSecrets((await api(details)).contact, contact);
});

test("profile: foreign selectors never reveal contact, body or requests or create login credentials", async () => {
  await savePrivate();
  const negative = await api(details, undefined, { actor: other });
  assert.equal(negative.body, null);
  assert.ok(!negative.contact.phone && !negative.contact.email);
  for (const path of [details, preferences, privacy]) {
    const data = await api(path + "?user_id=" + owner.id, undefined, {
      actor: other,
      status: [200, 400],
    });
    if (path === details && typeof data === "object") assert.equal(data.body, null);
  }
  assert.equal(
    (await db.query("SELECT 1 FROM user_identity_credentials WHERE user_id=$1", [other.id])).rowCount,
    0,
  );
});

test("preferences: UTC, Tokyo and Shanghai dates follow saved week start; profile reads share preferences", async () => {
  const mon = {
    timezone: "UTC",
    currency: "USD",
    week_start: 1,
    schedule_status: "available",
    date_display: "MM月DD日",
  };
  const key = randomUUID();
  assert.deepEqual(await api(preferences, mon, { idempotency: key }), mon);
  assert.deepEqual(await api(preferences, mon, { idempotency: key }), mon);
  await api(preferences, { ...mon, week_start: 0 }, { idempotency: key, status: 409 });
  assert.deepEqual(await api(preferences), mon);
  const snapshot = await api(details);
  assert.equal(snapshot.timezone, "UTC");
  assert.equal(snapshot.currency, "USD");
  assert.equal((await api("/profile")).timezone, "UTC");
  const week = () => api("/calendar/week?date=2024-03-03");
  const utc = await week();
  assert.equal(utc.from, "2024-02-26T00:00:00.000Z");
  assert.equal(utc.to, "2024-03-04T00:00:00.000Z");
  assert.equal(utc.days[6].date, "2024-03-03");
  await api(details, { timezone: "Asia/Tokyo", currency: "HKD" });
  assert.deepEqual(await api(preferences), { ...mon, timezone: "Asia/Tokyo", currency: "HKD" });
  assert.equal((await week()).from, "2024-02-25T15:00:00.000Z");
  await api(preferences, defaults);
  assert.equal((await week()).from, "2024-03-02T16:00:00.000Z");
  for (const invalid of [
    { week_start: 2 },
    { week_start: "1" },
    { timezone: "UTC+8" },
    { currency: "EUR" },
    { date_display: "system" },
    { schedule_status: "completed" },
    { dark_mode: true },
  ]) {
    await api(preferences, { ...defaults, ...invalid }, { status: 400 });
  }
  assert.deepEqual(await api(preferences), defaults);
});

test("privacy: same-key requests replay, competing keys conflict, requests cannot directly delete accounts or approve themselves", async () => {
  for (const invalid of [
    { kind: "payment" },
    { kind: "export", status: "approved" },
    { kind: "deletion", confirmed: true },
  ]) {
    await api(privacy, invalid, { status: 400 });
  }
  const idempotency = randomUUID();
  const [a, b] = await Promise.all([0, 1].map(() => api(privacy, { kind: "export" }, { idempotency })));
  assert.deepEqual(a, b);
  assert.equal(a.kind, "export");
  assert.equal(a.status, "pending");
  await api(privacy, { kind: "deletion" }, { status: 409, idempotency });
  await api(privacy, { kind: "export" }, { status: 409 });
  const outcomes = await Promise.all(
    [0, 1, 2].map(() => api(privacy, { kind: "deletion" }, { status: [200, 409] })),
  );
  assert.equal(outcomes.filter((x) => x.kind === "deletion" && x.status === "pending").length, 1);
  const requests = await api(privacy);
  assert.deepEqual(requests.map((x) => x.kind).sort(), ["deletion", "export"]);
  assert.deepEqual(await api(privacy, undefined, { actor: other }), []);
  assert.equal((await api("/auth/me")).id, owner.id);
  assert.equal((await api("/profile")).nickname, "now");
  assert.equal(
    (await db.query("SELECT status FROM users WHERE id=$1", [owner.id])).rows[0].status,
    "active",
  );
  assert.equal((await db.query("SELECT FROM export_jobs WHERE user_id=$1", [owner.id])).rowCount, 0);
  assert.equal(
    (await db.query("SELECT id FROM privacy_requests WHERE user_id=$1 AND status='pending'", [owner.id]))
      .rowCount,
    2,
  );
});

test("profile audit: private reads and writes leave no clear-text metadata and events resist mutation", async () => {
  const rows = await db.query("SELECT * FROM profile_audit_events WHERE user_id=$1", [owner.id]);
  assert.ok(rows.rowCount > 0);
  readSafely(rows.rows);
  const id = rows.rows[0].id;
  for (const sql of [
    "UPDATE profile_audit_events SET action='other' WHERE id=$1",
    "DELETE FROM profile_audit_events WHERE id=$1",
  ]) {
    await db.query("BEGIN");
    try {
      await assert.rejects(db.query(sql, [id]), { code: "23514" });
    } finally {
      await db.query("ROLLBACK");
    }
  }
});

test("profile: independent AES-GCM decoding verifies owner and field binding and fresh nonces", async () => {
  await savePrivate();
  const a = await encrypted();
  await savePrivate();
  const b = await encrypted();
  const decode = (ciphertext, scope, user) => {
    const decrypt = createDecipheriv(
      "aes-256-gcm",
      Buffer.from(secret, "hex"),
      ciphertext.subarray(0, 12),
    );
    decrypt.setAuthTag(ciphertext.subarray(12, 28));
    decrypt.setAAD(Buffer.from(scope + "\0" + user));
    return JSON.parse(
      Buffer.concat([decrypt.update(ciphertext.subarray(28)), decrypt.final()]).toString("utf8"),
    );
  };
  for (const [field, scope, expected] of [
    ["encrypted_contact", "contact", contact],
    ["encrypted_body", "body", body],
  ]) {
    assert.ok(!a[field].subarray(0, 12).equals(b[field].subarray(0, 12)));
    equalSecrets(decode(b[field], scope, owner.id), expected);
    assert.throws(() => decode(b[field], scope, other.id));
    assert.throws(() => decode(b[field], scope === "body" ? "contact" : "body", owner.id));
  }
});

test("profile: key separation and malformed keys fail closed without changing private data", async () => {
  await savePrivate();
  const base = await encrypted();
  try {
    for (const candidate of [
      process.env.CONTACT_ENCRYPTION_KEY,
      process.env.IDENTITY_LOOKUP_KEY,
      process.env.IDENTITY_ENCRYPTION_KEY,
      key().slice(2),
    ]) {
      process.env.PROFILE_ENCRYPTION_KEY = candidate;
      assert.equal(await api(details, { contact, body }, { status: 503 }), "PROFILE_UNAVAILABLE");
    }
  } finally {
    process.env.PROFILE_ENCRYPTION_KEY = secret;
  }
  const unchanged = await encrypted();
  assert.ok(
    base.encrypted_body.equals(unchanged.encrypted_body) &&
      base.encrypted_contact.equals(unchanged.encrypted_contact),
  );
});

test("SDK: real requests, private read and mutation audits, user cannot self-approve privacy operations", async () => {
  const { client, ApiError } = await import("../../packages/api-client/dist/client.js");
  const spec = JSON.parse(readFileSync("docs/api/client-openapi.json", "utf8")).paths;
  assert.ok(spec["/api/v1/client" + details].patch);
  const seen = new Set();
  const sdk = client(
    async ({ path, method, headers, body }) => {
      assert.ok(path.startsWith("/api/v1/client/") && spec[path]?.[method.toLowerCase()]);
      assert.ok(headers.Authorization === "Bearer " + owner.token);
      if (method !== "GET") assert.match(headers["Idempotency-Key"], /^[a-f0-9-]{36}$/);
      seen.add(method + " " + path);
      const response = await fetch(base + path.slice("/api/v1/client".length), {
        method,
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      });
      return { status: response.status, body: await response.json() };
    },
    () => owner.token,
  );
  const privateWrite = await sdk.editProfessional({ body, contact }, randomUUID());
  const privateRead = await sdk.professional();
  equalSecrets(privateRead.data.contact, contact);
  equalSecrets(privateRead.data.body, body);
  const prefWrite = await sdk.savePreferences(defaults, randomUUID());
  assert.deepEqual((await sdk.preferences()).data, defaults);
  const requests = await sdk.privacyRequests();
  if (requests.data.some((item) => item.kind === "export")) {
    await assert.rejects(
      sdk.requestPrivacy("export", randomUUID()),
      (e) => e instanceof ApiError && e.code === "REQUEST_PENDING",
    );
  } else {
    assert.equal((await sdk.requestPrivacy("export", randomUUID())).data.status, "pending");
  }
  assert.equal(seen.size, 6);
  for (const [request, action] of [
    [privateWrite, "profile.edited"],
    [privateRead, "profile.read"],
    [prefWrite, "preferences.edited"],
    [requests, "privacy.read"],
  ]) {
    const results = await db.query(
      "SELECT action FROM profile_audit_events WHERE request_id=$1 AND user_id=$2",
      [request.request_id, owner.id],
    );
    assert.deepEqual(results.rows, [{ action }]);
  }
});

test("profile: disabling the original owner rejects pending API reads and writes before side effects", async () => {
  const prev = await encrypted();
  await db.query("UPDATE users SET status='disabled' WHERE id=$1", [owner.id]);
  try {
    await api(details, undefined, { status: 401 });
    await api(details, { body: null }, { status: 401 });
    await api(preferences, defaults, { status: 401 });
    await api(privacy, undefined, { status: 401 });
  } finally {
    await db.query("UPDATE users SET status='active' WHERE id=$1", [owner.id]);
  }
  const next = await encrypted();
  if (prev)
    assert.ok(
      prev.encrypted_body.equals(next.encrypted_body) &&
        prev.encrypted_contact.equals(next.encrypted_contact),
    );
});
