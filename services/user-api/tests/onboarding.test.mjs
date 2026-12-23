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
  process.env.PROFILE_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  const db = new pg.Pool({ connectionString: server.url });
  let app;
  try {
    await db.query(`INSERT INTO legal_documents(kind,version,content,effective_at) VALUES
   ('terms','v1','test terms',now()),('privacy','v1','test privacy',now())`);
    app = await createApp();
    app.get(WechatProvider).exchangeIdentity = async () => ({
      openid: randomUUID(),
      unionid: null,
    });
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
    const sync = async (body) => {
      const response = await fetch(base + "/api/v1/client/profile/wechat-sync", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": randomUUID(),
          Authorization: "Bearer " + session.access_token,
        },
        body: JSON.stringify(body),
      });
      assert.equal(response.status, 200);
      return (await response.json()).data;
    };
    await signin();
    app.get(WechatProvider).phoneDetails = async () => ({
      phone: "+8613800001234",
      phoneNumber: "13800001234",
      purePhoneNumber: "13800001234",
      countryCode: "86",
      watermark: { appid: "wx-test", timestamp: Math.floor(Date.now() / 1000) },
    });
    const avatar = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZXLoAAAAASUVORK5CYII=";
    const saved = await sync({ nickname: "微信昵称", avatar_url: avatar, phone_code: randomUUID() });
    assert.equal("full_name" in saved, false);
    assert.equal("avatar_source" in saved, false);
    assert.equal(saved.avatar_url, avatar);
    assert.equal(saved.phone_masked, "+86 138****1234");
    assert.equal(saved.onboarding_completed, true);
    const wechatProfile = (
      await db.query(
        "SELECT wechat_profile, wechat_profile_updated_at FROM user_profiles WHERE user_id=$1",
        [session.user.id],
      )
    ).rows[0];
    assert.equal(wechatProfile.wechat_profile.nickname, "微信昵称");
    assert.equal(wechatProfile.wechat_profile.avatar_source, "third_party_wechat");
    assert.equal(wechatProfile.wechat_profile.avatar_media_type, "data_url");
    assert.equal(wechatProfile.wechat_profile.phone_masked, "+86 138****1234");
    assert.equal(wechatProfile.wechat_profile.phone_country_code, "86");
    assert.equal(wechatProfile.wechat_profile.phone_watermark_appid, "wx-test");
    assert.equal(wechatProfile.wechat_profile.phone_verified, true);
    assert.ok(wechatProfile.wechat_profile_updated_at);
    assert.equal(
      JSON.stringify(wechatProfile.wechat_profile).includes("13800001234"),
      false,
    );
    assert.equal((await sdk.me()).data.onboarding_completed, true);
    assert.equal((await sdk.profile()).data.avatar_url, undefined);
    const legacyAccountRes = await fetch(base + "/api/v1/client/profile?account=1", {
      headers: { Authorization: "Bearer " + session.access_token },
    });
    const legacyAccountProfile = (await legacyAccountRes.json()).data;
    assert.equal(legacyAccountProfile.avatar_url, avatar);
    assert.equal("full_name" in legacyAccountProfile, false);
    assert.equal("avatar_source" in legacyAccountProfile, false);
    const response = await fetch(base + "/api/v1/client/profile?account=2", {
      headers: { Authorization: "Bearer " + session.access_token },
    });
    const accountProfile = (await response.json()).data;
    assert.equal(accountProfile.full_name, "微信昵称");
    assert.equal(accountProfile.avatar_url, avatar);
    assert.equal(accountProfile.avatar_source, "third_party_wechat");
    const legacyProfRes = await fetch(base + "/api/v1/client/profile/professional", {
      headers: { Authorization: "Bearer " + session.access_token },
    });
    const legacyProf = (await legacyProfRes.json()).data;
    assert.equal(legacyProf.nickname, "微信昵称");
    assert.equal("full_name" in legacyProf, false);
    assert.equal("avatar_url" in legacyProf, false);
    const extProfRes = await fetch(base + "/api/v1/client/profile/professional?extended=1", {
      headers: { Authorization: "Bearer " + session.access_token },
    });
    const extProf = (await extProfRes.json()).data;
    assert.equal(extProf.full_name, "微信昵称");
    assert.equal(extProf.avatar_url, avatar);
    assert.equal(extProf.avatar_source, "third_party_wechat");
    const editRes = await fetch(base + "/api/v1/client/profile/professional", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": randomUUID(),
        Authorization: "Bearer " + session.access_token,
      },
      body: JSON.stringify({
        full_name: "张栋和",
        stage_name: "冰冰",
        avatar_url: avatar,
      }),
    });
    assert.equal(editRes.status, 200);
    const edited = (await editRes.json()).data;
    assert.equal(edited.full_name, "张栋和");
    assert.equal(edited.nickname, "张栋和");
    assert.equal(edited.stage_name, "冰冰");
    assert.equal(edited.avatar_url, avatar);
    assert.equal(edited.avatar_source, "user_upload");
    await signin();
    const conflict = await sync({ phone_code: randomUUID() });
    assert.equal(conflict.phone_bound, false);
    assert.equal(conflict.phone_conflict, true);
    assert.equal(conflict.onboarding_completed, false);
    const onboardWithAvatar = await fetch(base + "/api/v1/client/profile/onboarding", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": randomUUID(),
        Authorization: "Bearer " + session.access_token,
      },
      body: JSON.stringify({
        full_name: "测试艺人",
        stage_name: "小艺",
        avatar_url: avatar,
        avatar_source: "third_party_wechat",
        profession: "streamer",
        currency: "CNY",
        timezone: "Asia/Shanghai",
      }),
    });
    assert.equal(onboardWithAvatar.status, 200);
    const onboardProf = (
      await (
        await fetch(base + "/api/v1/client/profile?account=2", {
          headers: { Authorization: "Bearer " + session.access_token },
        })
      ).json()
    ).data;
    assert.equal(onboardProf.full_name, "测试艺人");
    assert.equal(onboardProf.stage_name, "小艺");
    assert.equal(onboardProf.avatar_url, avatar);
    assert.equal(onboardProf.avatar_source, "third_party_wechat");
  } finally {
    await app?.close();
    await db.end();
    await server.stop();
  }
});
