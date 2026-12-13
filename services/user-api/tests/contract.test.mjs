import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import pg from "pg";
import { cluster, migrate } from "../scripts/database.mjs";
import { createApp } from "../apps/api/dist/main.js";
import { client } from "../packages/api-client/dist/client.js";

test("SDK uses live Nest + PostgreSQL, rereads credentials, protects migration history", async () => {
  const db = await cluster();
  process.env.DATABASE_URL = db.url;
  const pool = new pg.Pool({ connectionString: db.url });
  let app;
  try {
    app = await createApp();
    await app.listen(0, "127.0.0.1");
    const base = await app.getUrl();
    async function send({ path, headers, method }) {
      const res = await fetch(base + path, { headers, method });
      const body = await res.json();
      assert.equal(body.request_id, res.headers.get("x-request-id"));
      return { status: res.status, body };
    }
    let token = null;
    const sdk = client(send, () => token);
    await assert.rejects(sdk.me(), { code: "AUTH_REQUIRED" });
    const adminRes = await fetch(base + "/api/v1/admin/auth/me");
    assert.equal(adminRes.status, 404);
    await assert.rejects(sdk.currentLegal(), { code: "LEGAL_NOT_READY" });
    const { id } = (
      await pool.query(
        "INSERT INTO users(root_code) VALUES ('SAMPLE01') RETURNING id",
      )
    ).rows[0];
    const device = randomBytes(32);
    const install = (
      await pool.query(
        "INSERT INTO user_installations(user_id,channel,device_hash) VALUES($1,'wechat',$2) RETURNING id",
        [id, device],
      )
    ).rows[0];
    await pool.query(
      "INSERT INTO user_channel_accounts VALUES($1,'wechat','wx_SAMPLE02')",
      [id],
    );
    token = randomBytes(32).toString("base64url");
    await pool.query(
      "INSERT INTO user_sessions(user_id,installation_id,token_hash,expires_at) VALUES($1,$2,$3,now()+interval '1 minute')",
      [id, install.id, createHash("sha256").update(token).digest()],
    );
    assert.deepEqual((await sdk.me()).data, {
      id,
      channel: "wechat",
      channel_account_code: "wx_SAMPLE02",
      onboarding_completed: false,
    });
    token = null;
    await assert.rejects(sdk.me(), { code: "AUTH_REQUIRED" });
    await pool.query(
      "UPDATE schema_versions SET digest='mismatch' WHERE name='001-identity.up.sql'",
    );
    await assert.rejects(migrate(db.url), /checksum mismatch/);
  } finally {
    await app?.close();
    await pool.end();
    await db.stop();
  }
});
