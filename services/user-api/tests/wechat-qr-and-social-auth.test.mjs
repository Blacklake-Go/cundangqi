import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { cluster } from "../scripts/database.mjs";
import { createApp } from "../apps/api/dist/main.js";
import { WechatProvider } from "../apps/api/dist/wechat.js";
import { SocialAuthRuntimeService } from "../apps/api/dist/social-auth.js";

const fakePng = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(96, 0x42),
]);

test("WeChat Mini Program QR login completes full scene->scan->confirm->poll flow and shares identity with mini-program login", async () => {
  const server = await cluster();
  process.env.DATABASE_URL = server.url;
  process.env.IDENTITY_LOOKUP_KEY = randomBytes(32).toString("hex");
  process.env.IDENTITY_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  process.env.WECHAT_MINI_PROGRAM_APP_ID = "app_" + randomBytes(6).toString("hex");
  process.env.WECHAT_MINI_PROGRAM_APP_SECRET = randomBytes(16).toString("hex");
  delete process.env.ADMIN_SOCIAL_AUTH_INTERNAL_URL;
  delete process.env.SOCIAL_AUTH_INTERNAL_TOKEN;

  const db = new pg.Pool({ connectionString: server.url });
  let app;
  try {
    await db.query(
      `INSERT INTO legal_documents(kind,version,content,effective_at) VALUES
       ('terms','v1','terms content',now()),
       ('privacy','v1','privacy content',now())`,
    );
    app = await createApp();
    const sharedOpenId = "openid_" + randomUUID();
    const wechat = app.get(WechatProvider);
    const qrCalls = [];
    wechat.getUnlimitedQRCode = async (scene, options) => {
      qrCalls.push({ scene, options });
      return { contentType: "image/png", image: fakePng };
    };
    wechat.exchange = async (code) => {
      assert.ok(code.length > 0);
      return sharedOpenId;
    };

    await app.listen(0, "127.0.0.1");
    const base = await app.getUrl();

    async function call(path, { method = "GET", body, token, idem } = {}) {
      const headers = { Accept: "application/json" };
      if (body !== undefined) headers["Content-Type"] = "application/json";
      if (token) headers.Authorization = "Bearer " + token;
      if (idem) headers["Idempotency-Key"] = idem;
      const res = await fetch(base + "/api/v1/client" + path, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, json: await res.json() };
    }

    const legalRes = await call("/legal/current");
    assert.equal(legalRes.status, 200);
    const consent = {
      terms: legalRes.json.data.terms.id,
      privacy: legalRes.json.data.privacy.id,
      agreed: true,
    };

    // 0. Check public providers lists WeChat QR as enabled via env fallback
    const providersRes = await call("/auth/social/providers");
    assert.equal(providersRes.status, 200);
    assert.equal(providersRes.json.data.wechatQrEnabled, true);

    // 1. Existing Mini Program user signs in first to establish unified users.id
    const miniRes = await call("/auth/wechat/login", {
      method: "POST",
      idem: randomUUID(),
      body: { code: "mini_code_1", installation_id: randomUUID(), consent },
    });
    assert.equal(miniRes.status, 200);
    const miniUserId = miniRes.json.data.user.id;
    assert.equal(miniRes.json.data.user.channel, "wechat");

    // 2. Web browser creates QR login session
    const webInstallId = randomUUID();
    const createRes = await call("/auth/wechat-qr/create", {
      method: "POST",
      idem: randomUUID(),
      body: { installation_id: webInstallId, consent },
    });
    assert.equal(createRes.status, 200);
    const created = createRes.json.data;
    assert.match(created.scene, /^ql_[A-Za-z0-9]{21}$/);
    assert.ok(created.scene.length <= 32);
    assert.ok(created.qr_image_data_url.startsWith("data:image/png;base64,"));
    assert.equal(qrCalls.length, 1);
    assert.equal(qrCalls[0].scene, created.scene);

    // 3. Initial poll is pending
    const poll1 = await call("/auth/wechat-qr/poll", {
      method: "POST",
      body: {
        session_id: created.session_id,
        poll_token: created.poll_token,
        installation_id: webInstallId,
      },
    });
    assert.equal(poll1.status, 200);
    assert.equal(poll1.json.data.status, "pending");

    // 4. Mini Program scans QR code -> poll reports scanned
    const scanRes = await call("/auth/wechat-qr/scan", {
      method: "POST",
      body: { scene: created.scene },
    });
    assert.equal(scanRes.status, 200);
    assert.equal(scanRes.json.data.status, "scanned");

    const poll2 = await call("/auth/wechat-qr/poll", {
      method: "POST",
      body: {
        session_id: created.session_id,
        poll_token: created.poll_token,
        installation_id: webInstallId,
      },
    });
    assert.equal(poll2.status, 200);
    assert.equal(poll2.json.data.status, "scanned");

    // 5. Mini Program confirms with wx.login code
    const confirmRes = await call("/auth/wechat-qr/confirm", {
      method: "POST",
      idem: randomUUID(),
      body: { scene: created.scene, code: "mini_qr_confirm_code" },
    });
    assert.equal(confirmRes.status, 200);
    assert.equal(confirmRes.json.data.confirmed, true);

    // 6. Wrong poll_token or wrong installation_id cannot steal the session
    const badPoll = await call("/auth/wechat-qr/poll", {
      method: "POST",
      body: {
        session_id: created.session_id,
        poll_token: created.poll_token,
        installation_id: randomUUID(),
      },
    });
    assert.equal(badPoll.status, 404);

    // 7. Legitimate browser polls -> authenticated with SAME unified user.id and channel=web
    const poll3 = await call("/auth/wechat-qr/poll", {
      method: "POST",
      body: {
        session_id: created.session_id,
        poll_token: created.poll_token,
        installation_id: webInstallId,
      },
    });
    assert.equal(poll3.status, 200);
    assert.equal(poll3.json.data.status, "authenticated");
    assert.equal(poll3.json.data.user.id, miniUserId);
    assert.equal(poll3.json.data.user.channel, "web");
    assert.match(poll3.json.data.user.channel_account_code, /^web_[A-Z0-9]{8}$/);

    // 8. Issued token works on /auth/me
    const meRes = await call("/auth/me", {
      token: poll3.json.data.access_token,
    });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.json.data.id, miniUserId);
    assert.equal(meRes.json.data.channel, "web");

    // 9. Replay protection: polling again returns expired, re-confirming returns 410
    const pollReplay = await call("/auth/wechat-qr/poll", {
      method: "POST",
      body: {
        session_id: created.session_id,
        poll_token: created.poll_token,
        installation_id: webInstallId,
      },
    });
    assert.equal(pollReplay.status, 200);
    assert.equal(pollReplay.json.data.status, "expired");

    const confirmReplay = await call("/auth/wechat-qr/confirm", {
      method: "POST",
      idem: randomUUID(),
      body: { scene: created.scene, code: "mini_qr_confirm_code_2" },
    });
    assert.equal(confirmReplay.status, 410);

    // 10. Cancel flow: create -> scan -> cancel -> poll returns cancelled
    const createCancel = await call("/auth/wechat-qr/create", {
      method: "POST",
      idem: randomUUID(),
      body: { installation_id: webInstallId, consent },
    });
    assert.equal(createCancel.status, 200);
    const cancelScene = createCancel.json.data.scene;
    const scan2 = await call("/auth/wechat-qr/scan", {
      method: "POST",
      body: { scene: cancelScene },
    });
    assert.equal(scan2.status, 200);
    const cancelRes = await call("/auth/wechat-qr/cancel", {
      method: "POST",
      body: { scene: cancelScene },
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.json.data.status, "cancelled");
    const pollCancelled = await call("/auth/wechat-qr/poll", {
      method: "POST",
      body: {
        session_id: createCancel.json.data.session_id,
        poll_token: createCancel.json.data.poll_token,
        installation_id: webInstallId,
      },
    });
    assert.equal(pollCancelled.status, 200);
    assert.equal(pollCancelled.json.data.status, "cancelled");

    // 11. autoDirectRegistration=false blocks brand-new OpenID but allows existing user
    const runtime = app.get(SocialAuthRuntimeService);
    const origGetMp = runtime.getMiniProgramConfig.bind(runtime);
    runtime.getMiniProgramConfig = async () => ({
      ...(await origGetMp()),
      autoDirectRegistration: false,
    });
    const createRegBlock = await call("/auth/wechat-qr/create", {
      method: "POST",
      idem: randomUUID(),
      body: { installation_id: webInstallId, consent },
    });
    assert.equal(createRegBlock.status, 200);
    wechat.exchange = async () => "brand_new_openid_" + randomUUID();
    const blockedConfirm = await call("/auth/wechat-qr/confirm", {
      method: "POST",
      idem: randomUUID(),
      body: { scene: createRegBlock.json.data.scene, code: "new_user_code" },
    });
    assert.equal(blockedConfirm.status, 403);
    assert.equal(blockedConfirm.json.error.code, "REGISTRATION_DISABLED");

    // Existing user still succeeds even when autoDirectRegistration=false
    wechat.exchange = async () => sharedOpenId;
    const existingConfirm = await call("/auth/wechat-qr/confirm", {
      method: "POST",
      idem: randomUUID(),
      body: { scene: createRegBlock.json.data.scene, code: "existing_user_code" },
    });
    assert.equal(existingConfirm.status, 200);

    // 12. Cleanup routine runs cleanly without error
    await runtime.cleanupExpiredRecords();
  } finally {
    if (app) await app.close();
    await db.end();
    await server.stop();
  }
});
