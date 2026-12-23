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

const lookup = randomBytes(32);
const encryption = randomBytes(32);
const consent = { terms: randomUUID(), privacy: randomUUID(), agreed: true };
const opaque = () => randomBytes(24).toString("base64url");
const phone = (n) => "+120255501" + String(n).padStart(2, "0");
const phoneCodes = new Map();
const users = new Map();
let app,
  db,
  server,
  requests = 0;

before(async () => {
  server = await cluster();
  process.env.DATABASE_URL = server.url;
  process.env.IDENTITY_LOOKUP_KEY = lookup.toString("hex");
  process.env.IDENTITY_ENCRYPTION_KEY = encryption.toString("hex");
  db = new pg.Client({ connectionString: server.url });
  await db.connect();
  await db.query(
    `INSERT INTO legal_documents(id,kind,version,content,effective_at) VALUES
    ($1,'terms','1','test terms',now()), ($2,'privacy','1','test privacy',now())`,
    [consent.terms, consent.privacy],
  );
  const { createApp } = await import("../../apps/api/dist/main.js");
  const { WechatProvider } = await import("../../apps/api/dist/wechat.js");
  const { Failure } = await import("../../apps/api/dist/http.js");
  app = await createApp();
  const provider = app.get(WechatProvider);
  provider.exchangeIdentity = async (code) => {
    const result = users.get(code);
    users.delete(code);
    assert.ok(result);
    return { openid: result, unionid: null };
  };
  provider.phone = async (code, openid) => {
    requests++;
    const result = phoneCodes.get(code);
    phoneCodes.delete(code);
    if (!result || result.openid !== openid)
      throw new Failure(400, "PHONE_NOT_VERIFIED", "请重新授权验证手机号");
    await result.wait?.();
    return result.number;
  };
  await app.listen(0, "127.0.0.1");
});
after(async () => {
  try {
    await Promise.all([app?.close(), db?.end()]);
  } finally {
    await server?.stop();
  }
});

async function post(path, body, access, key = randomUUID()) {
  const headers = { "content-type": "application/json" };
  if (key) headers["idempotency-key"] = key;
  if (access) headers.authorization = "Bearer " + access;
  const reply = await fetch(
    (await app.getUrl()) + "/api/v1/client/auth/" + path,
    {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    },
  );
  const result = await reply.json();
  assert.ok(
    result.request_id &&
      result.request_id === reply.headers.get("x-request-id"),
  );
  if (!reply.ok)
    assert.deepEqual(Object.keys(result).sort(), ["error", "request_id"]);
  return { ...result, status: reply.status };
}
async function account() {
  const code = opaque(),
    openid = opaque();
  users.set(code, openid);
  const result = await post("wechat/login", {
    code,
    installation_id: randomUUID(),
    consent,
  });
  assert.equal(result.status, 200);
  return { id: result.data.user.id, token: result.data.access_token, openid };
}
function proof(user, number, wait) {
  const code = opaque();
  phoneCodes.set(code, { openid: user.openid, number, wait });
  return { code };
}
const bind = (user, body, key) => post("phone/bind", body, user.token, key);
const credentials = async (id) =>
  (
    await db.query(
      `SELECT subject_hash,encrypted_subject FROM user_identity_credentials
    WHERE user_id=$1 AND provider='phone' AND revoked_at IS NULL`,
      [id],
    )
  ).rows;
function reject(reply, status, code) {
  assert.equal(reply.status, status);
  assert.equal(reply.error.code, code);
}
async function audit(reply, user, event) {
  const { rows } = await db.query(
    "SELECT user_id,event_type FROM user_identity_events WHERE request_id=$1",
    [reply.request_id],
  );
  assert.deepEqual(rows, [{ user_id: user.id, event_type: event }]);
}

test("binding requires authenticated ownership, a verified provider code and a valid E.164 response", async () => {
  const a = await account(),
    b = await account();
  const body = proof(a, phone(1));
  const before = requests;
  reject(await post("phone/bind", body), 401, "AUTH_REQUIRED");
  reject(await bind(a, body, null), 400, "VALIDATION_ERROR");
  reject(await bind(a, { ...body, phone: phone(2) }), 400, "VALIDATION_ERROR");
  reject(await bind(a, { ...body, user_id: b.id }), 400, "VALIDATION_ERROR");
  assert.equal(requests, before);
  reject(await bind(b, body), 400, "PHONE_NOT_VERIFIED");
  reject(await bind(a, body), 400, "PHONE_NOT_VERIFIED");
  reject(await bind(a, proof(a, "invalid")), 400, "PHONE_NOT_VERIFIED");
  assert.equal(
    (await credentials(a.id)).length + (await credentials(b.id)).length,
    0,
  );
});

test("successful binding persists protected phone data and neither replay nor cross-user conflict overwrites it", async () => {
  const a = await account(),
    b = await account();
  const number = phone(3),
    body = proof(a, number),
    key = randomUUID();
  const success = await bind(a, body, key);
  assert.equal(success.status, 200);
  assert.deepEqual(success.data, { phone_bound: true });
  await audit(success, a, "phone_bound");
  const count = requests;
  reject(await bind(a, body, key), 409, "IDEMPOTENCY_REPLAY");
  assert.equal(requests, count);
  const deniedKey = randomUUID(),
    duplicate = proof(b, number);
  const denied = await bind(b, duplicate, deniedKey);
  reject(denied, 409, "IDENTITY_CONFLICT");
  await audit(denied, b, "phone_bind_conflict");
  reject(await bind(b, duplicate, deniedKey), 409, "IDEMPOTENCY_REPLAY");
  const change = await bind(a, proof(a, phone(4)));
  reject(change, 409, "IDENTITY_CONFLICT");
  await audit(change, a, "phone_bind_conflict");
  const rows = await credentials(a.id);
  assert.equal(rows.length, 1);
  assert.equal((await credentials(b.id)).length, 0);
  const { subject_hash, encrypted_subject } = rows[0];
  const expected = createHmac("sha256", lookup)
    .update("phone\0" + number)
    .digest();
  assert.ok(subject_hash.equals(expected));
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryption,
    encrypted_subject.subarray(0, 12),
  );
  decipher.setAAD(expected);
  decipher.setAuthTag(encrypted_subject.subarray(12, 28));
  assert.ok(
    Buffer.concat([
      decipher.update(encrypted_subject.subarray(28)),
      decipher.final(),
    ]).toString() === number,
  );
  assert.equal(
    (await db.query("SELECT id FROM user_merge_records")).rowCount,
    0,
  );
});

test("two simultaneous verified claims leave one owner and two correctly attributed audit records", async () => {
  const pair = [await account(), await account()];
  const barrier = Promise.withResolvers();
  let arrivals = 0;
  const wait = async () => {
    if (++arrivals === 2) barrier.resolve();
    await barrier.promise;
  };
  const timeout = setTimeout(
    () => barrier.reject(new Error("both requests did not reach exchange")),
    4000,
  );
  try {
    const replies = await Promise.all(
      pair.map((user) => bind(user, proof(user, phone(5), wait))),
    );
    assert.equal(arrivals, 2);
    assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 409]);
    for (const [index, reply] of replies.entries()) {
      const winner = reply.status === 200;
      if (!winner) reject(reply, 409, "IDENTITY_CONFLICT");
      await audit(
        reply,
        pair[index],
        winner ? "phone_bound" : "phone_bind_conflict",
      );
      assert.equal((await credentials(pair[index].id)).length, winner ? 1 : 0);
    }
  } finally {
    clearTimeout(timeout);
  }
});
