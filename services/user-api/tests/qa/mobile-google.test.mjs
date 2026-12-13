import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, generateKeyPairSync } from "node:crypto";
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
import {
  audience,
  android,
  privateKey,
  signed,
  isolated,
} from "./google-issuer.mjs";
const start = async (sub, patch = {}, key = privateKey) => {
  const installation_id = randomUUID();
  const { data } = await api.startGoogle(
    { installation_id, channel: "android", consent },
    randomUUID(),
  );
  return {
    ...data,
    installation_id,
    identity_token: signed(sub, data.nonce, patch, key),
  };
};
async function auth(sub) {
  const a = await start(sub);
  const { data } = await api.callbackGoogle(a, randomUUID());
  return {
    state: data.state,
    proof: { ticket: data.ticket, installation_id: a.installation_id },
  };
}
const confirm = (proof, decision = { mode: "skip" }) =>
  api.confirmGoogle({ ...proof, decision }, randomUUID());
const count = async () => (await db.query("SELECT 1 FROM users")).rowCount;
test("disabled Android Google adapter and arbitrary platform data fail closed", async (t) => {
  isolated(t);
  delete process.env.MOBILE_GOOGLE_ENABLED;
  await assert.rejects(start(randomUUID()), { code: "PROVIDER_UNAVAILABLE" });
  process.env.MOBILE_GOOGLE_ENABLED = "true";
  for (const patch of [
    { channel: "ios" },
    { channel: "google" },
    { email: "test@example.invalid" },
    { provider: "apple" },
  ])
    await assert.rejects(
      api.startGoogle(
        {
          channel: "android",
          installation_id: randomUUID(),
          consent,
          ...patch,
        },
        randomUUID(),
      ),
      { code: "VALIDATION_ERROR" },
    );
  assert.equal(await count(), 0);
});
test("Google verification rejects wrong signer, issuer, audience, Android presenter, time and nonce", async (t) => {
  isolated(t);
  for (const patch of [
    { iss: "accounts.example.invalid" },
    { aud: android },
    { azp: audience },
    { azp: undefined },
    { nonce: randomUUID() },
    { iat: 1 },
    { exp: 1 },
    { sub: "" },
  ]) {
    const a = await start(randomUUID(), patch);
    await assert.rejects(api.callbackGoogle(a, randomUUID()), {
      code: "OAUTH_INVALID",
    });
  }
  const wrong = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const a = await start(randomUUID(), {}, wrong.privateKey);
  await assert.rejects(api.callbackGoogle(a, randomUUID()), {
    code: "OAUTH_INVALID",
  });
  assert.equal(await count(), 0);
});
test("provider, device and state cannot be swapped, tickets are consumed once, no raw token or subject retained", async (t) => {
  isolated(t);
  const sub = randomUUID();
  const a = await start(sub);
  await assert.rejects(
    api.callbackGoogle({ ...a, state: randomUUID() }, randomUUID()),
    { code: "OAUTH_INVALID" },
  );
  await assert.rejects(
    api.callbackGoogle({ ...a, installation_id: randomUUID() }, randomUUID()),
    { code: "OAUTH_INVALID" },
  );
  await assert.rejects(
    api.callbackApple({ ...a, authorization_code: randomUUID() }, randomUUID()),
    { code: "OAUTH_INVALID" },
  );
  await assert.rejects(
    api.callbackGoogle({ ...a, profile: { name: "untrusted" } }, randomUUID()),
    { code: "VALIDATION_ERROR" },
  );
  const results = await Promise.allSettled([
    api.callbackGoogle(a, randomUUID()),
    api.callbackGoogle(a, randomUUID()),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const data = results.find((r) => r.status === "fulfilled").value.data;
  assert.equal(data.state, "confirm");
  const proof = { installation_id: a.installation_id, ticket: data.ticket };
  const row = (
    await db.query("SELECT * FROM mobile_oauth_attempts WHERE state=$1", [
      a.state,
    ])
  ).rows[0];
  assert.equal(row.provider, "google");
  assert.equal(row.channel, "android");
  for (const value of [a.identity_token, sub, a.nonce, data.ticket])
    assert(!JSON.stringify(row).includes(value));
  assert.equal(
    (
      await db.query("SELECT 1 FROM mobile_apple_attempts WHERE state=$1", [
        a.state,
      ])
    ).rowCount,
    0,
  );
  await assert.rejects(
    api.confirmApple({ ...proof, decision: { mode: "skip" } }, randomUUID()),
    { code: "OAUTH_INVALID" },
  );
  await assert.rejects(confirm(proof, { mode: "existing" }), {
    code: "OAUTH_INVALID",
  });
  await assert.rejects(confirm({ ...proof, installation_id: randomUUID() }), {
    code: "OAUTH_INVALID",
  });
  assert.equal(await count(), 0);
  const { data: session } = await confirm(proof);
  assert.equal(session.user.channel, "android");
  assert.match(session.user.channel_account_code, /^android_/);
  assert.deepEqual(
    (await asUser(session.access_token).identities()).data.map(
      (r) => r.provider,
    ),
    ["google"],
  );
  await assert.rejects(confirm(proof), { code: "OAUTH_INVALID" });
  const known = await auth(sub);
  assert.equal(known.state, "existing");
  assert.equal(
    (await confirm(known.proof, { mode: "existing" })).data.user.id,
    session.user.id,
  );
  const another = await auth(randomUUID());
  assert.equal(another.state, "confirm");
  assert.equal(await count(), 1);
});
test("concurrent Google first login and phone proof preserve a single shared UUID across Android and iOS", async (t) => {
  isolated(t);
  const before = await count();
  const sub = randomUUID();
  const a = await auth(sub),
    b = await auth(sub);
  const outcomes = await Promise.allSettled([
    confirm(a.proof),
    confirm(b.proof),
  ]);
  assert.equal(outcomes.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(await count(), before + 1);
  const next = await auth(randomUUID());
  const number = input("94");
  const {
    data: { challenge_id },
  } = await api.sendGooglePhone(
    { ...next.proof, phone: number.phone },
    randomUUID(),
  );
  const decision = {
    mode: "phone",
    phone: number.phone,
    challenge_id,
    otp: deliveries.get(challenge_id),
  };
  const { data: session } = await confirm(next.proof, decision);
  await advance();
  const { data: ios } = await verify(await ticket(number));
  assert.equal(ios.user.id, session.user.id);
  assert.match(ios.user.channel_account_code, /^apple_/);
  assert.deepEqual(
    (await asUser(ios.access_token).identities()).data.map((x) => x.provider),
    ["google", "phone"],
  );
});
