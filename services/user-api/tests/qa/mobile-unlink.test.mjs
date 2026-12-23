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
  deliveries,
  input,
  ticket,
  verify,
  challenge,
  advance,
} from "./mobile-harness.mjs";
setupMobile({ sms: true });
async function seedVerifiedSubject(uid, provider, subject = randomUUID()) {
  const { getVault } = await import("../../apps/api/dist/auth-common.js");
  const proof = getVault().seal(provider, subject);
  await db.query(
    "INSERT INTO user_identity_credentials(user_id,provider,subject_hash,encrypted_subject,verified_at) VALUES($1,$2,$3,$4,clock_timestamp())",
    [uid, provider, proof.hash, proof.encrypted],
  );
}
async function unlinkTicket(owner, provider) {
  const {
    data: { challenge_id },
  } = await owner.startUnlink(provider, randomUUID());
  assert(deliveries.has(challenge_id));
  return { challenge_id, otp: deliveries.get(challenge_id) };
}
test("unlink rejects missing session, unknown provider, absent link or last usable credential before SMS", async () => {
  const { data: a } = await verify(await ticket(input("40")));
  const owner = asUser(a.access_token);
  const sent = deliveries.size;
  await assert.rejects(api.startUnlink("phone", randomUUID()), { status: 401 });
  assert.throws(() => owner.startUnlink("ios", randomUUID()));
  const raw = await fetch(
    (await app.getUrl()) +
      "/api/v1/client/account/identities/android/unlink/start",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + a.access_token,
        "Content-Type": "application/json",
        "Idempotency-Key": randomUUID(),
      },
      body: "{}",
    },
  );
  assert.equal(raw.status, 400);
  await assert.rejects(owner.startUnlink("google", randomUUID()), {
    code: "RESOURCE_NOT_FOUND",
  });
  await assert.rejects(owner.startUnlink("phone", randomUUID()), {
    code: "LAST_LOGIN_METHOD",
  });
  await seedVerifiedSubject(a.user.id, "qq_subject");
  await assert.rejects(owner.startUnlink("phone", randomUUID()), {
    code: "LAST_LOGIN_METHOD",
  });
  assert.equal(deliveries.size, sent);
});
test("unlink proof cannot cross owners, sessions, providers or purpose and records invalid attempts", async () => {
  const { data: a } = await verify(await ticket(input("41")));
  const { data: b } = await verify(await ticket(input("42")));
  await advance();
  const { data: android } = await verify(await ticket(input("41", "android")));
  for (const uid of [a.user.id, b.user.id])
    await seedVerifiedSubject(uid, "google_subject");
  await seedVerifiedSubject(a.user.id, "apple_subject");
  const owner = asUser(a.access_token);
  await advance();
  const wrongPurpose = await challenge(owner);
  await assert.rejects(owner.unlink("google", wrongPurpose, randomUUID()), {
    code: "OTP_EXPIRED",
  });
  await advance();
  const proof = await unlinkTicket(owner, "google");
  for (const actor of [asUser(b.access_token), asUser(android.access_token)])
    await assert.rejects(actor.unlink("google", proof, randomUUID()), {
      code: "OTP_EXPIRED",
    });
  await assert.rejects(owner.unlink("apple", proof, randomUUID()), {
    code: "OTP_EXPIRED",
  });
  const wrong = proof.otp === "000000" ? "000001" : "000000";
  for (let i = 0; i < 5; i++)
    await assert.rejects(
      owner.unlink("google", { ...proof, otp: wrong }, randomUUID()),
      { code: "OTP_INVALID" },
    );
  await assert.rejects(owner.unlink("google", proof, randomUUID()), {
    code: "RATE_LIMITED",
  });
  assert.equal((await owner.identities()).data.length, 3);
  assert.equal((await asUser(b.access_token).identities()).data.length, 2);
});
test("concurrent unlink revokes the requested provider once, retains account data and invalidates stale sessions", async () => {
  const { data: a } = await verify(await ticket(input("43")));
  const owner = asUser(a.access_token);
  await advance();
  const { data: other } = await verify(await ticket(input("43", "android")));
  await seedVerifiedSubject(a.user.id, "qq_subject");
  await db.query("UPDATE user_profiles SET nickname='QA' WHERE user_id=$1", [
    a.user.id,
  ]);
  await advance();
  const proof = await unlinkTicket(owner, "qq");
  const key = randomUUID();
  const results = await Promise.allSettled([
    owner.unlink("qq", proof, key),
    owner.unlink("qq", proof, randomUUID()),
  ]);
  const successes = results.filter((r) => r.status === "fulfilled");
  assert.equal(successes.length, 1);
  assert.equal(successes[0].value.data.provider, "qq");
  assert.equal(successes[0].value.data.session_revoked, false);
  const failed = results.find((r) => r.status === "rejected");
  assert(
    ["CONCURRENT_UPDATE", "RESOURCE_NOT_FOUND"].includes(failed.reason.code),
  );
  assert.deepEqual(
    (await owner.identities()).data.map((i) => i.provider),
    ["phone"],
  );
  assert.equal((await owner.me()).data.id, a.user.id);
  assert.equal((await owner.profile()).data.nickname, "QA");
  await assert.rejects(asUser(other.access_token).me(), { status: 401 });
  await assert.rejects(api.refresh(other.refresh_token, randomUUID()), {
    status: 401,
  });
  const result = await db.query(
    "SELECT request_id FROM user_identity_events WHERE user_id=$1 AND event_type='qq_unlinked'",
    [a.user.id],
  );
  assert.equal(result.rowCount, 1);
  assert.equal(result.rows[0].request_id, successes[0].value.request_id);
});
test("unlink rechecks active credential identity at confirmation and groups WeChat identities", async () => {
  const { data: a } = await verify(await ticket(input("44")));
  const owner = asUser(a.access_token);
  await seedVerifiedSubject(a.user.id, "wechat_openid");
  await seedVerifiedSubject(a.user.id, "wechat_unionid");
  await advance();
  const old = await unlinkTicket(owner, "wechat");
  await db.query(
    "UPDATE user_identity_credentials SET revoked_at=clock_timestamp() WHERE user_id=$1 AND provider='wechat_openid'",
    [a.user.id],
  );
  await seedVerifiedSubject(a.user.id, "wechat_openid");
  await assert.rejects(owner.unlink("wechat", old, randomUUID()), {
    code: "OTP_EXPIRED",
  });
  await advance();
  const proof = await unlinkTicket(owner, "wechat");
  const key = randomUUID();
  await owner.unlink("wechat", proof, key);
  await assert.rejects(owner.unlink("wechat", proof, key), {
    code: "IDEMPOTENCY_REPLAY",
  });
  assert.deepEqual(
    (await owner.identities()).data.map((i) => i.provider),
    ["phone"],
  );
});
test("verified mobile removal requires a working alternate and revokes mobile access and refresh", async () => {
  const { data: a } = await verify(await ticket(input("45")));
  const owner = asUser(a.access_token);
  const subject = randomUUID();
  await seedVerifiedSubject(a.user.id, "wechat_openid", subject);
  await assert.rejects(owner.startUnlink("phone", randomUUID()), {
    code: "LAST_LOGIN_METHOD",
  });
  const { WechatProvider } = await import("../../apps/api/dist/wechat.js");
  const wx = app.get(WechatProvider);
  const before = wx.exchangeIdentity;
  wx.exchangeIdentity = async () => ({ openid: subject, unionid: null });
  try {
    const login = () =>
      api.login(
        { code: randomUUID(), installation_id: randomUUID(), consent },
        randomUUID(),
      );
    const { data: wxSession } = await login();
    assert.equal(wxSession.user.id, a.user.id);
    await assert.rejects(
      asUser(wxSession.access_token).startUnlink("phone", randomUUID()),
      { status: 403 },
    );
    await advance();
    const proof = await unlinkTicket(owner, "phone");
    assert.equal(
      (await owner.unlink("phone", proof, randomUUID())).data.session_revoked,
      true,
    );
    await assert.rejects(owner.me(), { status: 401 });
    await assert.rejects(api.refresh(a.refresh_token, randomUUID()), {
      status: 401,
    });
    const { data: again } = await login();
    assert.equal(again.user.id, a.user.id);
    assert.deepEqual(
      (await asUser(again.access_token).identities()).data.map(
        (i) => i.provider,
      ),
      ["wechat"],
    );
    await assert.rejects(
      asUser(again.access_token).startUnlink("wechat", randomUUID()),
      { status: 403 },
    );
  } finally {
    wx.exchangeIdentity = before;
  }
});
