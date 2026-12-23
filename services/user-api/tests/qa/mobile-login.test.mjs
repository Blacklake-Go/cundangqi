import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  setupMobile,
  app,
  api,
  asUser,
  consent,
  db,
  input,
  ticket,
  verify,
  challenge,
  advance,
  interceptSMS,
} from "./mobile-harness.mjs";
setupMobile();
test("unconfigured SMS and stale consent cannot create any identity", async () => {
  await assert.rejects(
    api.sendPhoneCode(
      { ...input("01"), consent: { ...consent, terms: randomUUID() } },
      randomUUID(),
    ),
    { code: "CONSENT_OUTDATED" },
  );
  await assert.rejects(api.sendPhoneCode(input("01"), randomUUID()), {
    code: "PROVIDER_UNAVAILABLE",
  });
  assert.equal((await db.query("SELECT 1 FROM users")).rowCount, 0);
  assert.equal(
    (
      await db.query(
        "SELECT 1 FROM mobile_login_challenges WHERE delivered_at IS NOT NULL",
      )
    ).rowCount,
    0,
  );
  interceptSMS();
});
test("concurrent send throttling, phone and device binding, persistent retry limit", async () => {
  const data = input("02");
  const pair = await Promise.allSettled([ticket(data), ticket(data)]);
  const success = pair.find((r) => r.status === "fulfilled").value;
  assert.equal(
    pair.find((r) => r.status === "rejected").reason.code,
    "RATE_LIMITED",
  );
  for (const changes of [
    { channel: "android" },
    { phone: input("03").phone },
    { installation_id: randomUUID() },
  ])
    await assert.rejects(verify({ ...success, ...changes }), {
      code: "OTP_EXPIRED",
    });
  for (let i = 0; i < 5; i++)
    await assert.rejects(
      verify({
        ...success,
        otp: success.otp === "000000" ? "000001" : "000000",
      }),
      { code: "OTP_INVALID" },
    );
  await assert.rejects(verify(success), { code: "RATE_LIMITED" });
  assert.equal((await db.query("SELECT 1 FROM users")).rowCount, 0);
});
test("expired challenges and replay are denied", async () => {
  const t = await ticket(input("04"));
  await db.query(
    "UPDATE mobile_login_challenges SET expires_at=now()-interval '1 second' WHERE id=$1",
    [t.challenge_id],
  );
  await assert.rejects(verify(t), { code: "OTP_EXPIRED" });
});
test("one challenge issues once, iOS and Android share a protected phone UUID, no root returned", async () => {
  const t = await ticket(input("05"));
  const results = await Promise.allSettled([verify(t), verify(t)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const ios = results.find((r) => r.status === "fulfilled").value.data;
  await assert.rejects(verify(t), { code: "OTP_EXPIRED" });
  await db.query(
    "UPDATE mobile_login_challenges SET issued_at=now()-interval '61 seconds' WHERE id=$1",
    [t.challenge_id],
  );
  const android = (await verify(await ticket(input("05", "android")))).data;
  assert.equal(ios.user.id, android.user.id);
  assert.match(ios.user.channel_account_code, /^apple_/);
  assert.match(android.user.channel_account_code, /^android_/);
  assert.equal("root_code" in ios.user, false);
  const { rows } = await db.query(
    "SELECT root_code,provider,encrypted_subject FROM users JOIN user_identity_credentials c ON c.user_id=users.id",
  );
  assert.equal(rows.length, 1);
  assert.match(rows[0].root_code, /^[A-Z0-9]{8}$/);
  assert.equal(rows[0].provider, "phone");
  assert(!rows[0].encrypted_subject.includes(t.phone));
  assert.equal(
    (await db.query("SELECT 1 FROM user_legal_consents")).rowCount,
    2,
  );
  assert.equal((await db.query("SELECT 1 FROM user_sessions")).rowCount, 2);
});
test("identity projection requires session, excludes other accounts, revoked phone and internal subjects", async () => {
  await assert.rejects(api.identities(), { status: 401 });
  const t = await ticket(input("06"));
  const { data } = await verify(t);
  const url = await app.getUrl();
  const read = () =>
    fetch(url + "/api/v1/client/account/identities", {
      headers: { authorization: "Bearer " + data.access_token },
    }).then((r) => r.json());
  const projection = await read();
  assert.equal(projection.data.length, 1);
  assert.equal(projection.data[0].identifier, "****0106");
  assert.deepEqual(Object.keys(projection.data[0]).sort(), [
    "identifier",
    "provider",
    "verified_at",
  ]);
  assert(!JSON.stringify(projection).includes(t.phone));
  const revoke = () =>
    db.query(
      "UPDATE user_identity_credentials SET revoked_at=clock_timestamp() WHERE user_id=$1 AND provider='phone'",
      [data.user.id],
    );
  await assert.rejects(revoke(), {
    code: "23514",
    message: "last login credential",
  });
  const { getVault } = await import("../../apps/api/dist/auth-common.js");
  const proof = getVault().seal("qq_subject", randomUUID());
  await db.query(
    "INSERT INTO user_identity_credentials(user_id,provider,subject_hash,encrypted_subject,verified_at) VALUES($1,'qq_subject',$2,$3,now())",
    [data.user.id, proof.hash, proof.encrypted],
  );
  await revoke();
  const { data: active } = await read();
  assert.equal(active.length, 1);
  assert.equal(active[0].provider, "qq");
  assert.equal(active[0].identifier, null);
});
test("Web SMS login binds its own channel to the existing Android identity", async () => {
  const androidTicket = await ticket(input("76", "android"));
  const android = (await verify(androidTicket)).data;
  await db.query(
    "UPDATE mobile_login_challenges SET issued_at=now()-interval '61 seconds' WHERE id=$1",
    [androidTicket.challenge_id],
  );
  const webTicket = await ticket(input("76", "web"));
  await assert.rejects(verify({ ...webTicket, channel: "android" }), { code: "OTP_EXPIRED" });
  const web = (await verify(webTicket)).data;
  assert.equal(web.user.id, android.user.id);
  assert.equal(web.user.channel, "web");
  assert.match(web.user.channel_account_code, /^web_/);
  const response = await fetch((await app.getUrl()) + "/api/v1/client/auth/me", {
    headers: { authorization: "Bearer " + web.access_token },
  });
  assert.equal(response.status, 200);
  const { data } = await response.json();
  assert.equal(data.id, android.user.id);
  assert.equal(data.channel, "web");
  await assert.rejects(verify(webTicket), { code: "OTP_EXPIRED" });
});
test("change needs two proofs bound to session and purpose, preserves root and revokes other sessions", async () => {
  const a = input("11");
  const current = (await verify(await ticket(a))).data;
  await advance();
  const other = (await verify(await ticket(input("11", "android")))).data;
  const owner = asUser(current.access_token);
  const before = (
    await db.query("select root_code from users where id=$1", [current.user.id])
  ).rows[0];
  await advance();
  const phone = input("12").phone;
  const old = await challenge(owner);
  const next = await challenge(owner, phone);
  const body = { phone, current: old, next };
  await assert.rejects(verify({ ...input("12"), ...next }), {
    code: "OTP_EXPIRED",
  });
  await assert.rejects(
    asUser(other.access_token).completePhoneChange(body, randomUUID()),
    { code: "OTP_EXPIRED" },
  );
  await assert.rejects(
    owner.completePhoneChange({ phone, next }, randomUUID()),
    { code: "PHONE_PROOF_REQUIRED" },
  );
  await assert.rejects(owner.completePhoneChange(body, randomUUID()), {
    code: "LAST_LOGIN_METHOD",
  });
  assert.equal((await owner.identities()).data[0].identifier, "****0111");
  const { getVault } = await import("../../apps/api/dist/auth-common.js");
  const credential = getVault().seal("apple_subject", randomUUID());
  await db.query(
    "INSERT INTO user_identity_credentials(user_id,provider,subject_hash,encrypted_subject,verified_at) VALUES($1,'apple_subject',$2,$3,now())",
    [current.user.id, credential.hash, credential.encrypted],
  );
  await advance();
  const change = {
    phone,
    current: await challenge(owner),
    next: await challenge(owner, phone),
  };
  assert.equal(
    (await owner.completePhoneChange(change, randomUUID())).data.phone_bound,
    true,
  );
  assert.equal(
    (await owner.identities()).data.find((i) => i.provider === "phone")
      .identifier,
    "****0112",
  );
  assert.deepEqual(
    (
      await db.query("select root_code from users where id=$1", [
        current.user.id,
      ])
    ).rows[0],
    before,
  );
  await assert.rejects(asUser(other.access_token).me(), { status: 401 });
  await assert.rejects(owner.completePhoneChange(change, randomUUID()), {
    code: "VALIDATION_ERROR",
  });
});
test("a phone owned by another UUID never overwrites or auto merges", async () => {
  const one = (await verify(await ticket(input("21")))).data;
  const two = (await verify(await ticket(input("22")))).data;
  await advance();
  const clientA = asUser(one.access_token);
  const phone = input("22").phone;
  await assert.rejects(
    clientA.completePhoneChange(
      {
        phone,
        current: await challenge(clientA),
        next: await challenge(clientA, phone),
      },
      randomUUID(),
    ),
    { code: "IDENTITY_CONFLICT" },
  );
  assert.equal((await clientA.identities()).data[0].identifier, "****0121");
  assert.equal(
    (await asUser(two.access_token).identities()).data[0].identifier,
    "****0122",
  );
  assert.equal(
    (await db.query("select * from user_merge_records")).rowCount,
    0,
  );
});
test("first phone binding requires a verified challenge, is single-use and keeps the owner", async () => {
  const login = (await verify(await ticket(input("31")))).data;
  const owner = asUser(login.access_token);
  const uid = login.user.id;
  // Represent a pre-existing verified non-phone credential, not a provider login.
  const { getVault } = await import("../../apps/api/dist/auth-common.js");
  const proof = getVault().seal("google_subject", randomUUID());
  await db.query(
    "INSERT INTO user_identity_credentials(user_id,provider,subject_hash,encrypted_subject,verified_at) VALUES($1,'google_subject',$2,$3,now())",
    [uid, proof.hash, proof.encrypted],
  );
  await db.query(
    "UPDATE user_identity_credentials SET revoked_at=clock_timestamp() WHERE user_id=$1 AND provider='phone'",
    [uid],
  );
  await assert.rejects(challenge(owner), { code: "PHONE_NOT_BOUND" });
  const phone = input("32").phone;
  const next = await challenge(owner, phone);
  const command = randomUUID();
  const bad = next.otp === "000000" ? "000001" : "000000";
  await assert.rejects(
    owner.completePhoneChange(
      { phone, next: { ...next, otp: bad } },
      randomUUID(),
    ),
    { code: "OTP_INVALID" },
  );
  assert.deepEqual(
    (await owner.identities()).data.map((i) => i.provider),
    ["google"],
  );
  assert.equal(
    (await owner.completePhoneChange({ phone, next }, command)).data
      .phone_bound,
    true,
  );
  await assert.rejects(owner.completePhoneChange({ phone, next }, command), {
    code: "IDEMPOTENCY_REPLAY",
  });
  assert.equal((await owner.me()).data.id, uid);
  assert.equal(
    (await owner.identities()).data.find((i) => i.provider === "phone")
      .identifier,
    "****0132",
  );
  const events = await db.query(
    "SELECT 1 FROM user_identity_events WHERE user_id=$1 AND event_type='phone_bound'",
    [uid],
  );
  assert.equal(events.rowCount, 1);
  const boundCred = await db.query(
    "SELECT phone_masked FROM user_identity_credentials WHERE user_id=$1 AND provider='phone' AND revoked_at IS NULL",
    [uid],
  );
  assert.equal(boundCred.rows[0].phone_masked, "****0132");
});
test("wechat SMS registration writes phone_masked, onboarding flag, channel code, events, backfills null phone_masked, and audits disabled logins", async () => {
  const phone = "+8613900008899";
  const wechatData = {
    consent,
    phone,
    channel: "wechat",
    installation_id: randomUUID(),
  };
  const firstTicket = await ticket(wechatData);
  const registered = (await verify(firstTicket)).data;
  assert.equal(registered.user.channel, "wechat");
  assert.match(registered.user.channel_account_code, /^wx_[A-Z0-9]{8}$/);
  assert.equal(registered.user.onboarding_completed, false);

  const profileRes = await fetch(
    (await app.getUrl()) + "/api/v1/client/profile?account=2",
    { headers: { authorization: "Bearer " + registered.access_token } },
  );
  assert.equal(profileRes.status, 200);
  const profileBody = await profileRes.json();
  assert.equal(profileBody.data.phone_masked, "+86 139****8899");

  const eventTypes = (
    await db.query(
      "SELECT event_type FROM user_identity_events WHERE user_id=$1 ORDER BY created_at ASC",
      [registered.user.id],
    )
  ).rows.map((row) => row.event_type);
  assert(eventTypes.includes("identity_created"));
  assert(eventTypes.includes("mobile_phone_login"));

  // Existing user with NULL phone_masked gets backfilled on next SMS login.
  await db.query(
    "UPDATE user_identity_credentials SET phone_masked=NULL WHERE user_id=$1 AND provider='phone'",
    [registered.user.id],
  );
  await advance();
  const relogin = (await verify(await ticket({ ...wechatData, channel: "web" }))).data;
  assert.equal(relogin.user.id, registered.user.id);
  assert.match(relogin.user.channel_account_code, /^web_[A-Z0-9]{8}$/);
  const backfilled = await db.query(
    "SELECT phone_masked FROM user_identity_credentials WHERE user_id=$1 AND provider='phone' AND revoked_at IS NULL",
    [registered.user.id],
  );
  assert.equal(backfilled.rows[0].phone_masked, "+86 139****8899");

  // Disabled user cannot log in and inactive_login_denied is persisted.
  await db.query("UPDATE users SET status='disabled' WHERE id=$1", [
    registered.user.id,
  ]);
  await advance();
  const deniedTicket = await ticket(wechatData);
  await assert.rejects(verify(deniedTicket), { status: 403, code: "FORBIDDEN" });
  const deniedEvents = await db.query(
    "SELECT 1 FROM user_identity_events WHERE user_id=$1 AND event_type='inactive_login_denied'",
    [registered.user.id],
  );
  assert.equal(deniedEvents.rowCount, 1);
});
