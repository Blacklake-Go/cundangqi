import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { cluster } from "../scripts/database.mjs";
import { createApp } from "../apps/api/dist/main.js";
import { WechatProvider } from "../apps/api/dist/wechat.js";
import { client } from "../packages/api-client/dist/client.js";

test("SDK submits initial profile only once, supports skip and protects earlier data", async () => {
  const server = await cluster();
  process.env.DATABASE_URL = server.url;
  process.env.IDENTITY_LOOKUP_KEY = randomBytes(32).toString("hex");
  process.env.IDENTITY_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  const db = new pg.Pool({ connectionString: server.url });
  let app;
  try {
    await db.query(`INSERT INTO legal_documents(kind,version,content,effective_at) VALUES
   ('terms','v1','test terms',now()),('privacy','v1','test privacy',now())`);
    app = await createApp();
    app.get(WechatProvider).exchange = async () => randomUUID();
    await app.listen(0, "127.0.0.1");
    const base = await app.getUrl();
    let session;
    const sdk = client(
      async ({ path, headers, body, method }) => {
        const res = await fetch(base + path, {
          headers: { ...headers, "Content-Type": "application/json" },
          method,
          body: JSON.stringify(body),
        });
        return { status: res.status, body: await res.json() };
      },
      () => session?.access_token ?? null,
    );
    const docs = (await sdk.currentLegal()).data;
    async function signin() {
      const consent = {
        terms: docs.terms.id,
        privacy: docs.privacy.id,
        agreed: true,
      };
      session = (
        await sdk.login(
          { installation_id: randomUUID(), code: randomUUID(), consent },
          randomUUID(),
        )
      ).data;
      assert.equal(session.user.onboarding_completed, false);
    }
    await signin();
    assert.equal((await sdk.profile()).data.timezone, "Asia/Shanghai");
    const profile = {
      nickname: "测试",
      stage_name: null,
      profession: "actor",
      currency: "HKD",
      timezone: "Asia/Tokyo",
    };
    const key = randomUUID();
    await assert.rejects(
      sdk.onboard({ ...profile, user_id: randomUUID() }, key),
      { code: "VALIDATION_ERROR" },
    );
    await assert.rejects(
      sdk.onboard({ ...profile, timezone: "invalid" }, key),
      { code: "VALIDATION_ERROR" },
    );
    await sdk.onboard(profile, key);
    const retry = await fetch(base + "/api/v1/client/profile", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": key,
        Authorization: "Bearer " + session.access_token,
      },
      body: JSON.stringify(profile),
    });
    assert.equal(retry.status, 409);
    assert.equal((await retry.json()).error.code, "IDEMPOTENCY_REPLAY");
    await assert.rejects(sdk.onboard(profile, key), {
      code: "IDEMPOTENCY_REPLAY",
    });
    await assert.rejects(
      sdk.onboard({ ...profile, nickname: "changed" }, randomUUID()),
      { code: "ONBOARDING_COMPLETED" },
    );
    assert.deepEqual(
      (
        await db.query(
          "SELECT nickname,stage_name,profession,currency,timezone FROM user_profiles WHERE user_id=$1",
          [session.user.id],
        )
      ).rows,
      [profile],
    );
    assert.deepEqual((await sdk.profile()).data, {
      ...profile,
      onboarding_completed: true,
    });
    session = (await sdk.refresh(session.refresh_token, randomUUID())).data;
    assert.equal(session.user.onboarding_completed, true);
    await sdk.logout(randomUUID());
    await assert.rejects(sdk.me(), { code: "AUTH_REQUIRED" });
    await signin();
    await sdk.onboard({ skip: true }, randomUUID());
    assert.equal((await sdk.me()).data.onboarding_completed, true);
    assert.equal(
      (
        await db.query("SELECT nickname FROM user_profiles WHERE user_id=$1", [
          session.user.id,
        ])
      ).rows[0].nickname,
      null,
    );
  } finally {
    await app?.close();
    await db.end();
    await server.stop();
  }
});
