import { test } from "node:test";
import { randomBytes, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { cluster } from "../scripts/database.mjs";
import { Database } from "../apps/api/dist/db.js";
import { resolveVerifiedIdentity } from "../apps/api/dist/identity.js";
import { subjectVault } from "../packages/identity/dist/index.js";
test("verified identity reuse serializes first sign-in and creates independent channels", async () => {
  const server = await cluster();
  process.env.DATABASE_URL = server.url;
  const db = new Database();
  try {
    const vault = subjectVault(randomBytes(32), randomBytes(32));
    const resolve = (provider, subject, channel) =>
      db.transaction((tx) =>
        resolveVerifiedIdentity(
          tx,
          vault,
          provider,
          subject,
          channel,
          randomUUID(),
        ),
      );
    const subject = randomUUID();
    const owners = await Promise.all(
      Array.from({ length: 5 }, () =>
        resolve("wechat_openid", subject, "wechat"),
      ),
    );
    assert.equal(new Set(owners).size, 1);
    const user = owners[0];
    const phone = "+12025550123";
    const { hash, encrypted } = vault.seal("phone", phone);
    // The test inserts an already verified credential. No SMS service runs here.
    await db.query(
      "INSERT INTO user_identity_credentials(user_id,provider,subject_hash,encrypted_subject,verified_at) VALUES ($1,'phone',$2,$3,now())",
      [user, hash, encrypted],
    );
    assert.equal(await resolve("phone", phone, "ios"), user);
    assert.equal(await resolve("phone", phone, "android"), user);
    assert.equal((await db.query("SELECT FROM users")).rowCount, 1);
    assert.equal(
      (
        await db.query("SELECT FROM user_channel_accounts WHERE user_id=$1", [
          user,
        ])
      ).rowCount,
      3,
    );
    assert.equal((await db.query("SELECT FROM reserved_codes")).rowCount, 4);
    assert.equal(
      (await db.query("SELECT FROM user_identity_events")).rowCount,
      3,
    );
    await db.query("UPDATE users SET status='disabled' WHERE id=$1", [user]);
    await assert.rejects(resolve("phone", phone, "web"), { code: "FORBIDDEN" });
    assert.equal(
      (await db.query("SELECT FROM user_channel_accounts WHERE channel='web'"))
        .rowCount,
      0,
    );
  } finally {
    await db.end();
    await server.stop();
  }
});
