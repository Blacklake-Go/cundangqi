import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  setupMobile,
  api,
  asUser,
  app,
  db,
  input,
  advance,
  challenge,
  ticket,
  verify,
  deliveries,
} from "./mobile-harness.mjs";
setupMobile({ sms: true });
async function login(suffix, platform) {
  const { data } = await verify(await ticket(input(suffix, platform)));
  return { ...data, sdk: asUser(data.access_token) };
}
async function collide(client, other) {
  await advance();
  const phone = input(other).phone;
  const current = await challenge(client);
  const next = await challenge(client, phone);
  let id;
  await assert.rejects(
    client.completePhoneChange({ phone, current, next }, randomUUID()),
    (err) => {
      assert.equal(err.code, "IDENTITY_CONFLICT");
      id = err.requestId;
      return true;
    },
  );
  assert(id);
  return { id, next };
}
async function pair(x, y) {
  const a = await login(x);
  const b = await login(y, "android");
  return { a, b, ...(await collide(a.sdk, y)) };
}
async function reserve(client, id) {
  await advance();
  const {
    data: { challenge_id },
  } = await client.startConflict(id, randomUUID());
  const otp = deliveries.get(challenge_id);
  assert(otp);
  return { challenge_id, otp };
}
async function proof(client, id) {
  const code = await reserve(client, id);
  return (await client.verifyConflict(id, code, randomUUID())).data;
}
async function raw(owner, path, body) {
  const res = await fetch(
    (await app.getUrl()) + "/api/v1/client/account/identity-conflicts" + path,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        authorization: "Bearer " + owner.access_token,
        "Idempotency-Key": randomUUID(),
      },
      body: JSON.stringify(body),
    },
  );
  return res.status;
}
test("a verified collision creates only a session-bound case, never a merge or cross-user disclosure", async () => {
  const { a, b, id, next } = await pair("51", "52");
  assert.equal(
    (await db.query("select 1 from user_merge_records")).rowCount,
    0,
  );
  assert.deepEqual((await a.sdk.conflict(id)).data, { state: "unverified" });
  await assert.rejects(api.conflict(id), { status: 401 });
  await assert.rejects(b.sdk.conflict(id), { status: 404 });
  await assert.rejects(a.sdk.startConflict(randomUUID(), randomUUID()), {
    status: 404,
  });
  await assert.rejects(a.sdk.startConflict(id, randomUUID()), {
    code: "RATE_LIMITED",
  });
  await assert.rejects(a.sdk.verifyConflict(id, next, randomUUID()), {
    status: 404,
  });
  await assert.rejects(a.sdk.requestMerge(id, randomUUID(), randomUUID()), {
    code: "PREVIEW_REQUIRED",
  });
  assert.equal(
    await raw(a, "", { conflict_request_id: id, user_id: b.user.id }),
    400,
  );
  await advance();
  const otherDevice = await login("51", "android");
  await assert.rejects(otherDevice.sdk.conflict(id), { status: 404 });
  const code = await reserve(a.sdk, id);
  await assert.rejects(otherDevice.sdk.verifyConflict(id, code, randomUUID()), {
    status: 404,
  });
  const wrong = code.otp === "000000" ? "000001" : "000000";
  for (let i = 0; i < 5; i++)
    await assert.rejects(
      a.sdk.verifyConflict(id, { ...code, otp: wrong }, randomUUID()),
      { code: "OTP_INVALID" },
    );
  await assert.rejects(a.sdk.verifyConflict(id, code, randomUUID()), {
    code: "RATE_LIMITED",
  });
  assert.deepEqual((await a.sdk.conflict(id)).data, { state: "unverified" });
});
test("independent OTP reveals only counts, explicit review is unique under races and preserves assets", async () => {
  const { a, b, id } = await pair("53", "54");
  const owners = [a.user.id, b.user.id];
  await db.query(
    "INSERT INTO clients(user_id,name) VALUES($1,'client a'),($2,'client b')",
    owners,
  );
  await db.query(
    "INSERT INTO schedules(user_id,title,category,status,start_at,end_at,source,currency) VALUES($1,'work','sample','confirmed',now(),now()+interval '1 hour','manual','USD')",
    [b.user.id],
  );
  await db.query(
    "INSERT INTO transactions(user_id,kind,category,title,amount,currency,occurred_at,occurred_on,method,idempotency_key) VALUES($1,'expense','test','test',99.42,'CNY',now(),current_date,'bank',gen_random_uuid())",
    [b.user.id],
  );
  async function snapshot() {
    const data = [];
    for (const table of [
      "users",
      "user_identity_credentials",
      "transactions",
      "clients",
      "schedules",
      "user_channel_accounts",
    ]) {
      data.push(
        (await db.query("SELECT * FROM " + table + " ORDER BY 1,2")).rows,
      );
    }
    return data;
  }
  const before = await snapshot();
  const code = await reserve(a.sdk, id);
  const result = await a.sdk.verifyConflict(id, code, randomUUID());
  const preview_id = result.data.preview_id;
  assert.deepEqual(result.data, {
    state: "verified",
    preview_id,
    preview: { clients: 2, schedules: 1, ledger_entries: 1 },
  });
  assert.deepEqual((await a.sdk.conflict(id)).data, result.data);
  await assert.rejects(a.sdk.verifyConflict(id, code, randomUUID()), {
    status: 404,
  });
  assert.equal(
    await raw(a, "/" + id + "/merge", { preview_id, confirmed: false }),
    400,
  );
  await assert.rejects(a.sdk.requestMerge(id, randomUUID(), randomUUID()), {
    code: "PREVIEW_REQUIRED",
  });
  await assert.rejects(b.sdk.requestMerge(id, preview_id, randomUUID()), {
    status: 404,
  });
  assert.equal(
    (await db.query("select 1 from user_merge_records")).rowCount,
    0,
  );
  const key = randomUUID();
  const results = await Promise.all([
    a.sdk.requestMerge(id, preview_id, key),
    a.sdk.requestMerge(id, preview_id, randomUUID()),
  ]);
  assert(results.every((r) => r.data.state === "pending"));
  await assert.rejects(a.sdk.requestMerge(id, preview_id, key), {
    code: "IDEMPOTENCY_REPLAY",
  });
  assert.deepEqual((await a.sdk.conflict(id)).data, { state: "pending" });
  const { rows } = await db.query(
    "SELECT user_id,target_user_id,status FROM user_merge_records",
  );
  assert.deepEqual(rows, [
    { user_id: b.user.id, target_user_id: a.user.id, status: "pending" },
  ]);
  assert.equal(
    (
      await db.query(
        "SELECT * FROM user_identity_events WHERE event_type='merge_requested' AND user_id=ANY($1::uuid[])",
        [owners],
      )
    ).rowCount,
    2,
  );
  assert.deepEqual(await snapshot(), before);
  await assert.rejects(
    db.query(
      readFileSync("database/migrations/022-mobile-conflict.down.sql", "utf8"),
    ),
    /Cannot discard submitted merge evidence/,
  );
  await db.query(
    "UPDATE user_merge_records SET status='rejected' WHERE target_user_id=$1",
    [a.user.id],
  );
  await assert.rejects(a.sdk.conflict(id), { status: 404 });
  await assert.rejects(a.sdk.requestMerge(id, preview_id, randomUUID()), {
    status: 404,
  });
});
test("a changed preview or revoked session requires renewed proof and never writes an application", async () => {
  const { a, b, id } = await pair("55", "56");
  const preview = await proof(a.sdk, id);
  await db.query("INSERT INTO clients(user_id,name) VALUES($1,'later')", [
    b.user.id,
  ]);
  await assert.rejects(
    a.sdk.requestMerge(id, preview.preview_id, randomUUID()),
    { code: "PREVIEW_CHANGED" },
  );
  assert.deepEqual((await a.sdk.conflict(id)).data, { state: "unverified" });
  await assert.rejects(
    a.sdk.requestMerge(id, preview.preview_id, randomUUID()),
    { code: "PREVIEW_REQUIRED" },
  );
  await a.sdk.logout(randomUUID());
  await assert.rejects(
    a.sdk.requestMerge(id, preview.preview_id, randomUUID()),
    { status: 401 },
  );
  assert.equal(
    (
      await db.query(
        "SELECT 1 FROM user_merge_records WHERE target_user_id=$1",
        [a.user.id],
      )
    ).rowCount,
    0,
  );
});
test("expired verification and disabled source cannot be used to submit", async () => {
  const { a, b, id } = await pair("57", "58");
  const preview = await proof(a.sdk, id);
  await db.query(
    "UPDATE mobile_identity_conflicts SET verified_at=now()-interval '6 min' WHERE id=$1",
    [id],
  );
  await assert.rejects(
    a.sdk.requestMerge(id, preview.preview_id, randomUUID()),
    { status: 404 },
  );
  await db.query(
    "UPDATE mobile_identity_conflicts SET verified_at=now() WHERE id=$1",
    [id],
  );
  await db.query("UPDATE users SET status='disabled' WHERE id=$1", [b.user.id]);
  await assert.rejects(a.sdk.conflict(id), { status: 404 });
  await assert.rejects(
    a.sdk.requestMerge(id, preview.preview_id, randomUUID()),
    { status: 404 },
  );
});
test("another case cannot produce an overlapping reverse-direction review", async () => {
  const { a, b, id } = await pair("61", "62");
  const first = await proof(a.sdk, id);
  const reverse = await collide(b.sdk, "61");
  const second = await proof(b.sdk, reverse.id);
  const results = await Promise.allSettled([
    a.sdk.requestMerge(id, first.preview_id, randomUUID()),
    b.sdk.requestMerge(reverse.id, second.preview_id, randomUUID()),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const rejected = results.find((r) => r.status === "rejected");
  assert(["MERGE_PENDING", "CONCURRENT_UPDATE"].includes(rejected.reason.code));
  assert.equal(
    (
      await db.query(
        "SELECT 1 FROM user_merge_records WHERE user_id=ANY($1::uuid[])",
        [[a.user.id, b.user.id]],
      )
    ).rowCount,
    1,
  );
});

test("identity case state and schedule collision details use disjoint SDK and OpenAPI responses", async () => {
  const spec = JSON.parse(readFileSync("docs/api/client-openapi.json", "utf8"));
  const schema = (path, method) =>
    spec.paths["/api/v1/client/" + path][method].responses["200"].content[
      "application/json"
    ].schema.$ref;
  assert.equal(
    schema("schedules/check-conflicts", "post"),
    "#/components/schemas/ConflictResult",
  );
  assert.equal(
    schema("account/identity-conflicts/{id}", "get"),
    "#/components/schemas/IdentityConflictResult",
  );
  const { sdk } = await login("64");
  const { data } = await sdk.checkConflicts(
    { start_at: "2026-12-12T01:00:00Z", end_at: "2026-12-12T02:00:00Z" },
    randomUUID(),
  );
  assert.deepEqual(data.overlaps, []);
  assert.deepEqual(data.relatedTodos, []);
  assert.equal("state" in data, false);
});
