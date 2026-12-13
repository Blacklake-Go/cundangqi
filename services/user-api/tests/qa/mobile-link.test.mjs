import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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
import { signed, isolated } from "./google-issuer.mjs";
setupMobile({ sms: true });
async function login(suffix, channel = "android") {
  const device = input(suffix, channel);
  const { data } = await verify(await ticket(device));
  return {
    client: asUser(data.access_token),
    uid: data.user.id,
    installation_id: device.installation_id,
  };
}
async function assertion(owner, sub) {
  const { client, installation_id } = owner;
  const { data } = await client.startLink(
    "google",
    installation_id,
    randomUUID(),
  );
  return { ...data, installation_id, identity_token: signed(sub, data.nonce) };
}
async function prove(owner, sub) {
  const proof = await assertion(owner, sub);
  const {
    data: { challenge_id },
  } = await owner.client.verifyLink("google", proof, randomUUID());
  const otp = deliveries.get(challenge_id);
  assert(otp);
  return { installation_id: owner.installation_id, challenge_id, otp };
}
const submit = (owner, body, key = randomUUID()) =>
  owner.client.completeLink("google", body, key);
const methods = async (owner) =>
  (await owner.client.identities()).data.map((x) => x.provider);
function enable(t) {
  isolated(t);
  process.env.MOBILE_OAUTH_LINK_ENABLED = "true";
}
test("disabled or foreign session, wrong channel and wrong installation never initiate binding", async (t) => {
  isolated(t);
  delete process.env.MOBILE_OAUTH_LINK_ENABLED;
  const a = await login("11");
  await assert.rejects(
    api.startLink("google", a.installation_id, randomUUID()),
    { status: 401 },
  );
  await assert.rejects(assertion(a, randomUUID()), {
    code: "PROVIDER_UNAVAILABLE",
  });
  process.env.MOBILE_OAUTH_LINK_ENABLED = "true";
  await assert.rejects(
    a.client.startLink("apple", a.installation_id, randomUUID()),
    { status: 403 },
  );
  await assert.rejects(
    a.client.startLink("google", randomUUID(), randomUUID()),
    { code: "LINK_EXPIRED" },
  );
  assert.throws(() =>
    a.client.startLink("ios", a.installation_id, randomUUID()),
  );
  assert.equal(
    (await db.query("select 1 from mobile_oauth_attempts")).rowCount,
    0,
  );
});
test("guest login proofs cannot link, invalid provider tokens never send an OTP and replay is rejected", async (t) => {
  enable(t);
  const a = await login("12");
  const { installation_id, client } = a;
  await advance();
  const sent = deliveries.size;
  const { data: challenge } = await api.startGoogle(
    { channel: "android", installation_id, consent },
    randomUUID(),
  );
  await assert.rejects(
    client.verifyLink(
      "google",
      {
        ...challenge,
        installation_id,
        identity_token: signed(randomUUID(), challenge.nonce),
      },
      randomUUID(),
    ),
    { code: "OAUTH_INVALID" },
  );
  const data = await assertion(a, randomUUID());
  await assert.rejects(api.callbackGoogle(data, randomUUID()), {
    code: "OAUTH_INVALID",
  });
  await assert.rejects(
    client.verifyLink(
      "google",
      { ...data, identity_token: signed(randomUUID(), "wrong") },
      randomUUID(),
    ),
    { code: "OAUTH_INVALID" },
  );
  await assert.rejects(client.verifyLink("google", data, randomUUID()), {
    code: "OAUTH_INVALID",
  });
  assert.equal(deliveries.size, sent);
  assert.deepEqual(await methods(a), ["phone"]);
});
test("OTP cannot be moved between sessions, reused for login, or applied twice", async (t) => {
  enable(t);
  const a = await login("13");
  await advance();
  const b = await login("13");
  await advance();
  const sub = randomUUID();
  const proof = await prove(a, sub);
  await assert.rejects(
    submit(b, { ...proof, installation_id: b.installation_id }),
    { code: "LINK_EXPIRED" },
  );
  await assert.rejects(verify({ ...input("13", "android"), ...proof }), {
    code: "OTP_EXPIRED",
  });
  const wrong = proof.otp === "000000" ? "000001" : "000000";
  await assert.rejects(submit(a, { ...proof, otp: wrong }), {
    code: "OTP_INVALID",
  });
  assert.deepEqual(await methods(a), ["phone"]);
  const key = randomUUID();
  const result = await submit(a, proof, key);
  assert.equal(result.data.provider, "google");
  await assert.rejects(submit(a, proof, key), { code: "IDEMPOTENCY_REPLAY" });
  await assert.rejects(submit(a, proof), { code: "ALREADY_LINKED" });
  assert.deepEqual(await methods(a), ["google", "phone"]);
  assert.equal((await a.client.me()).data.id, a.uid);
  assert.equal(
    (
      await db.query(
        "SELECT 1 FROM user_identity_events WHERE user_id=$1 AND event_type='google_linked'",
        [a.uid],
      )
    ).rowCount,
    1,
  );
});
test("concurrent claims for one provider subject never overwrite, conflict is scoped to the losing session and proof", async (t) => {
  enable(t);
  const a = await login("14"),
    b = await login("15");
  await advance();
  const sub = randomUUID();
  const proofs = await Promise.all([prove(a, sub), prove(b, sub)]);
  const owners = [a, b];
  const pair = await Promise.allSettled(
    owners.map((o, i) => submit(o, proofs[i])),
  );
  assert.equal(pair.filter((r) => r.status === "fulfilled").length, 1);
  const winner = pair.findIndex((r) => r.status === "fulfilled"),
    loser = 1 - winner;
  let error = pair[loser].reason;
  if (error.code === "CONCURRENT_UPDATE")
    await assert.rejects(submit(owners[loser], proofs[loser]), (e) => {
      error = e;
      return e.code === "IDENTITY_CONFLICT";
    });
  assert.equal(error.code, "IDENTITY_CONFLICT");
  const id = error.requestId;
  assert.deepEqual(await methods(owners[winner]), ["google", "phone"]);
  assert.deepEqual(await methods(owners[loser]), ["phone"]);
  await assert.rejects(owners[winner].client.conflict(id), { status: 404 });
  assert.deepEqual((await owners[loser].client.conflict(id)).data, {
    state: "unverified",
  });
  await advance();
  const challenge = (await owners[loser].client.startConflict(id, randomUUID()))
    .data;
  const verified = await owners[loser].client.verifyConflict(
    id,
    {
      challenge_id: challenge.challenge_id,
      otp: deliveries.get(challenge.challenge_id),
    },
    randomUUID(),
  );
  assert.equal(verified.data.state, "verified");
  await db.query(
    "UPDATE user_identity_credentials SET revoked_at=clock_timestamp() WHERE user_id=$1 AND provider='google_subject'",
    [owners[winner].uid],
  );
  await assert.rejects(
    owners[loser].client.requestMerge(
      id,
      verified.data.preview_id,
      randomUUID(),
    ),
    { status: 404 },
  );
  assert.equal(
    (await db.query("SELECT 1 FROM user_merge_records")).rowCount,
    0,
  );
});
test("session revocation and expired OTP block a previously issued link challenge", async (t) => {
  enable(t);
  const a = await login("16");
  await advance();
  const proof = await prove(a, randomUUID());
  await a.client.logout(randomUUID());
  await assert.rejects(submit(a, proof), { status: 401 });
  const b = await login("17");
  await advance();
  const proofB = await prove(b, randomUUID());
  await db.query(
    "UPDATE mobile_login_challenges SET expires_at=now()-interval '1 second' WHERE id=$1",
    [proofB.challenge_id],
  );
  await assert.rejects(submit(b, proofB), { code: "OTP_EXPIRED" });
  assert.deepEqual(await methods(b), ["phone"]);
});
test("replacing the phone credential invalidates both pending provider and OTP proofs even for the same number", async (t) => {
  enable(t);
  const a = await login("18");
  await advance();
  const pending = await assertion(a, randomUUID());
  const proof = await prove(a, randomUUID());
  const { getVault } = await import("../../apps/api/dist/auth-common.js");
  const backup = getVault().seal("qq_subject", randomUUID());
  await db.query(
    "INSERT INTO user_identity_credentials(user_id,provider,subject_hash,encrypted_subject,verified_at) VALUES ($1,'qq_subject',$2,$3,now())",
    [a.uid, backup.hash, backup.encrypted],
  );
  await db.query(
    `WITH old AS (UPDATE user_identity_credentials SET revoked_at=now()
    WHERE user_id=$1 AND provider='phone' AND revoked_at IS NULL RETURNING *)
    INSERT INTO user_identity_credentials(user_id,provider,subject_hash,encrypted_subject,verified_at)
    SELECT user_id,provider,subject_hash,encrypted_subject,now() FROM old`,
    [a.uid],
  );
  await assert.rejects(a.client.verifyLink("google", pending, randomUUID()), {
    code: "OAUTH_INVALID",
  });
  await assert.rejects(submit(a, proof), { code: "LINK_EXPIRED" });
  assert.equal((await methods(a)).includes("google"), false);
});
test("a newer agreement blocks pending link proofs and new starts until accepted", async (t) => {
  enable(t);
  const a = await login("19");
  await advance();
  const proof = await prove(a, randomUUID());
  const pending = await assertion(a, randomUUID());
  const sent = deliveries.size;
  await db.query(
    "INSERT INTO legal_documents(kind,version,content,effective_at) VALUES('privacy','2','isolated',now())",
  );
  await assert.rejects(submit(a, proof), { code: "CONSENT_OUTDATED" });
  await assert.rejects(a.client.verifyLink("google", pending, randomUUID()), {
    code: "CONSENT_OUTDATED",
  });
  await assert.rejects(assertion(a, randomUUID()), {
    code: "CONSENT_OUTDATED",
  });
  assert.equal(deliveries.size, sent);
  assert.deepEqual(await methods(a), ["phone"]);
});
