import { test } from "node:test";
import assert from "node:assert/strict";
import {
  randomUUID,
  randomBytes,
  generateKeyPairSync,
  createHash,
  sign,
} from "node:crypto";
import {
  setupMobile,
  api,
  db,
  consent,
  deliveries,
  input,
  asUser,
  advance,
  ticket,
  verify,
} from "./mobile-harness.mjs";

setupMobile({ sms: true });
const clientId = "com.example.mobile.qa";
const issuer = "https://appleid.apple.com";
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const kid = randomUUID();
const fixtureSecret = randomBytes(32).toString("hex");
function encode(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}
function jwt(sub, nonce, claims = {}, key = privateKey) {
  const now = Math.floor(Date.now() / 1000);
  const data = [
    encode({ alg: "RS256", kid }),
    encode({
      iss: issuer,
      aud: clientId,
      sub,
      nonce,
      iat: now,
      exp: now + 120,
      email: "same@example.invalid",
      ...claims,
    }),
  ].join(".");
  return (
    data + "." + sign("sha256", Buffer.from(data), key).toString("base64url")
  );
}
function isolate(t) {
  Object.assign(process.env, {
    MOBILE_APPLE_ENABLED: "true",
    MOBILE_APPLE_CLIENT_ID: clientId,
    MOBILE_APPLE_CLIENT_SECRET: fixtureSecret,
  });
  const codes = new Map();
  const local = globalThis.fetch;
  let exchanges = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const target = new URL(url);
    if (target.hostname === "127.0.0.1") return local(url, options);
    assert.equal(target.origin, issuer);
    if (target.pathname === "/auth/keys")
      return Response.json({
        keys: [
          {
            ...publicKey.export({ format: "jwk" }),
            kid,
            alg: "RS256",
            use: "sig",
          },
        ],
      });
    assert.equal(target.pathname, "/auth/token");
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    assert.equal(options.body.get("grant_type"), "authorization_code");
    assert.equal(options.body.get("client_id"), clientId);
    assert(options.body.get("client_secret") === fixtureSecret);
    exchanges++;
    const code = options.body.get("code");
    const value = codes.get(code);
    codes.delete(code);
    if (!value)
      return Response.json({ error: "invalid_grant" }, { status: 400 });
    return Response.json({ id_token: value });
  });
  async function start(
    sub = randomUUID(),
    claims = {},
    signingKey = privateKey,
  ) {
    const installation_id = randomUUID();
    const { data } = await api.startApple(
      { installation_id, channel: "ios", consent },
      randomUUID(),
    );
    const code = randomUUID();
    const c_hash = createHash("sha256")
      .update(code)
      .digest()
      .subarray(0, 16)
      .toString("base64url");
    codes.set(code, jwt(sub, data.nonce));
    return {
      ...data,
      installation_id,
      authorization_code: code,
      identity_token: jwt(sub, data.nonce, { c_hash, ...claims }, signingKey),
    };
  }
  async function first(sub = randomUUID()) {
    const attempt = await start(sub);
    const { data } = await callback(attempt);
    assert.equal(data.state, "confirm");
    return { ticket: data.ticket, installation_id: attempt.installation_id };
  }
  return { start, first, codes, count: () => exchanges };
}
const callback = (body) => api.callbackApple(body, randomUUID());
const confirm = (auth, decision = { mode: "skip" }) =>
  api.confirmApple({ ...auth, decision }, randomUUID());
const userCount = async () => (await db.query("SELECT 1 FROM users")).rowCount;
test("disabled Apple adapter and invalid platform, installation or consent fail closed", async (t) => {
  const { count } = isolate(t);
  const body = { channel: "ios", installation_id: randomUUID(), consent };
  delete process.env.MOBILE_APPLE_ENABLED;
  await assert.rejects(api.startApple(body, randomUUID()), {
    code: "PROVIDER_UNAVAILABLE",
  });
  process.env.MOBILE_APPLE_ENABLED = "true";
  for (const patch of [
    { channel: "android" },
    { installation_id: "wrong" },
    { profile: { name: "x" } },
  ])
    await assert.rejects(api.startApple({ ...body, ...patch }, randomUUID()), {
      code: "VALIDATION_ERROR",
    });
  await assert.rejects(
    api.startApple(
      { ...body, consent: { ...consent, terms: randomUUID() } },
      randomUUID(),
    ),
    { code: "CONSENT_OUTDATED" },
  );
  assert.equal(count(), 0);
  assert.equal(await userCount(), 0);
});
test("server rejects signature, issuer, audience, expiration, nonce, code hash and exchanged subject mismatch", async (t) => {
  const { start, codes, count } = isolate(t);
  for (const patch of [
    { aud: "different" },
    { iss: "not-apple" },
    { nonce: randomUUID() },
    { exp: 10 },
    { iat: 1 },
    { sub: "" },
    { c_hash: "invalid" },
  ]) {
    await assert.rejects(callback(await start(randomUUID(), patch)), {
      code: "OAUTH_INVALID",
    });
  }
  const wrong = generateKeyPairSync("rsa", { modulusLength: 2048 });
  await assert.rejects(
    callback(await start(randomUUID(), {}, wrong.privateKey)),
    { code: "OAUTH_INVALID" },
  );
  assert.equal(count(), 0);
  const mismatch = await start();
  codes.set(mismatch.authorization_code, jwt(randomUUID(), mismatch.nonce));
  await assert.rejects(callback(mismatch), { code: "OAUTH_INVALID" });
  await assert.rejects(callback(mismatch), { code: "OAUTH_INVALID" });
  assert.equal(count(), 1);
  assert.equal(await userCount(), 0);
});
test("state and device are one-time, first login cannot silently create a user or expose provider data", async (t) => {
  const { start, count } = isolate(t);
  const sub = randomUUID();
  const a = await start(sub);
  await assert.rejects(callback({ ...a, state: randomUUID() }), {
    code: "OAUTH_INVALID",
  });
  await assert.rejects(callback({ ...a, installation_id: randomUUID() }), {
    code: "OAUTH_INVALID",
  });
  const results = await Promise.allSettled([callback(a), callback(a)]);
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(count(), 1);
  const data = results.find((x) => x.status === "fulfilled").value.data;
  assert.deepEqual(Object.keys(data).sort(), ["state", "ticket"]);
  const storage = (
    await db.query("SELECT * FROM mobile_apple_attempts WHERE state=$1", [
      a.state,
    ])
  ).rows[0];
  for (const secret of [
    sub,
    a.identity_token,
    a.authorization_code,
    a.nonce,
    data.ticket,
  ])
    assert(!JSON.stringify(storage).includes(secret));
  assert.equal(await userCount(), 0);
  await assert.rejects(
    confirm({ ticket: data.ticket, installation_id: randomUUID() }),
    { code: "OAUTH_INVALID" },
  );
  const proof = { ticket: data.ticket, installation_id: a.installation_id };
  const user = (await confirm(proof)).data.user;
  assert.equal(user.channel, "ios");
  assert.match(user.channel_account_code, /^apple_/);
  await assert.rejects(confirm(proof), { code: "OAUTH_INVALID" });
  const retry = await start(sub);
  const known = (await callback(retry)).data;
  assert.equal(known.state, "existing");
  const continuation = {
    ticket: known.ticket,
    installation_id: retry.installation_id,
  };
  assert.equal((await db.query("SELECT 1 FROM user_sessions")).rowCount, 1);
  await assert.rejects(confirm(continuation), { code: "OAUTH_INVALID" });
  await assert.rejects(
    api.sendApplePhone(
      { ...continuation, phone: input("90").phone },
      randomUUID(),
    ),
    { code: "OAUTH_INVALID" },
  );
  const session = (await confirm(continuation, { mode: "existing" })).data;
  assert.equal(session.user.id, user.id);
  await assert.rejects(
    asUser(session.access_token).startApple(
      { installation_id: randomUUID(), channel: "ios", consent },
      randomUUID(),
    ),
    { code: "ALREADY_SIGNED_IN" },
  );
  const other = await callback(await start());
  assert.equal(other.data.state, "confirm");
  assert.equal(await userCount(), 1);
});
test("simultaneous first confirmations for one subject cannot produce duplicate accounts", async (t) => {
  const { first } = isolate(t);
  const sub = randomUUID();
  const before = await userCount();
  const a = await first(sub),
    b = await first(sub);
  const results = await Promise.allSettled([confirm(a), confirm(b)]);
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(await userCount(), before + 1);
});
test("phone proof is scoped to confirmation, creates one shared root with both credentials and rejects claimed numbers", async (t) => {
  const { first } = isolate(t);
  const before = await userCount();
  const apple = await first();
  const phone = input("91");
  const code = (
    await api.sendApplePhone({ ...apple, phone: phone.phone }, randomUUID())
  ).data.challenge_id;
  const auth = { challenge_id: code, otp: deliveries.get(code) };
  await assert.rejects(
    verify({ ...phone, ...auth, installation_id: apple.installation_id }),
    { code: "OTP_EXPIRED" },
  );
  const created = (
    await confirm(apple, { mode: "phone", phone: phone.phone, ...auth })
  ).data;
  assert.deepEqual(
    (await asUser(created.access_token).identities()).data.map(
      (r) => r.provider,
    ),
    ["apple", "phone"],
  );
  await advance();
  const android = (await verify(await ticket(input("91", "android")))).data;
  assert.equal(android.user.id, created.user.id);
  assert.equal(await userCount(), before + 1);
  await advance();
  const other = await first();
  const second = (
    await api.sendApplePhone({ ...other, phone: phone.phone }, randomUUID())
  ).data.challenge_id;
  await assert.rejects(
    confirm(other, {
      mode: "phone",
      phone: phone.phone,
      challenge_id: second,
      otp: deliveries.get(second),
    }),
    { code: "IDENTITY_CONFLICT" },
  );
  await assert.rejects(confirm(other), { code: "OAUTH_INVALID" });
  assert.equal(await userCount(), before + 1);
});
test("Apple link requires both exchanged native code and an independent owner challenge; same subject later logs in to original root", async (t) => {
  const { codes, start } = isolate(t);
  process.env.MOBILE_OAUTH_LINK_ENABLED = "true";
  const data = input("97");
  const session = (await verify(await ticket(data))).data;
  const client = asUser(session.access_token);
  const before = await userCount();
  await advance();
  const installation_id = data.installation_id;
  const sub = randomUUID();
  const { data: request } = await client.startLink(
    "apple",
    installation_id,
    randomUUID(),
  );
  const authorization_code = randomUUID();
  const c_hash = createHash("sha256")
    .update(authorization_code)
    .digest()
    .subarray(0, 16)
    .toString("base64url");
  codes.set(authorization_code, jwt(sub, request.nonce));
  const assertion = {
    ...request,
    installation_id,
    identity_token: jwt(sub, request.nonce, { c_hash }),
    authorization_code,
  };
  await assert.rejects(api.callbackApple(assertion, randomUUID()), {
    code: "OAUTH_INVALID",
  });
  const {
    data: { challenge_id },
  } = await client.verifyLink("apple", assertion, randomUUID());
  const otp = deliveries.get(challenge_id);
  assert(otp);
  assert.deepEqual(
    (await client.identities()).data.map((i) => i.provider),
    ["phone"],
  );
  const { data: result } = await client.completeLink(
    "apple",
    { installation_id, otp, challenge_id },
    randomUUID(),
  );
  assert.equal(result.provider, "apple");
  const attempt = await start(sub);
  const { data: linked } = await callback(attempt);
  assert.equal(linked.state, "existing");
  const original = await confirm(
    { ticket: linked.ticket, installation_id: attempt.installation_id },
    { mode: "existing" },
  );
  assert.equal(original.data.user.id, session.user.id);
  assert.equal(await userCount(), before);
});
test("expired and superseded consent cannot establish an account", async (t) => {
  const { first, start } = isolate(t);
  const expired = await start();
  await db.query(
    "UPDATE mobile_apple_attempts SET expires_at=now()-interval '1 second' WHERE state=$1",
    [expired.state],
  );
  await assert.rejects(callback(expired), { code: "OAUTH_INVALID" });
  const pending = await first();
  await db.query(
    "INSERT INTO legal_documents(kind,version,content,effective_at) VALUES('terms','updated','isolated',now())",
  );
  await assert.rejects(confirm(pending), { code: "CONSENT_OUTDATED" });
});
