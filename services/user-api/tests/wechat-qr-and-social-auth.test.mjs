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
    wechat.exchangeIdentity = async (code) => {
      assert.ok(code.length > 0);
      return { openid: sharedOpenId, unionid: null };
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
    const miniProfile = (
      await db.query(
        "SELECT wechat_profile FROM user_profiles WHERE user_id = $1",
        [miniUserId],
      )
    ).rows[0];
    assert.equal(miniProfile.wechat_profile.openid_bound, true);
    assert.equal(miniProfile.wechat_profile.unionid_bound, false);
    assert.equal(miniProfile.wechat_profile.auth_channel, "wechat_miniprogram");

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
    wechat.exchangeIdentity = async () => ({
      openid: "brand_new_openid_" + randomUUID(),
      unionid: null,
    });
    const blockedConfirm = await call("/auth/wechat-qr/confirm", {
      method: "POST",
      idem: randomUUID(),
      body: { scene: createRegBlock.json.data.scene, code: "new_user_code" },
    });
    assert.equal(blockedConfirm.status, 403);
    assert.equal(blockedConfirm.json.error.code, "REGISTRATION_DISABLED");

    // Existing user still succeeds even when autoDirectRegistration=false
    wechat.exchangeIdentity = async () => ({
      openid: sharedOpenId,
      unionid: null,
    });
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

test("QQ OAuth uses need_openid and unifies apps with optional unionid", async (t) => {
  const server = await cluster();
  process.env.DATABASE_URL = server.url;
  process.env.IDENTITY_LOOKUP_KEY = randomBytes(32).toString("hex");
  process.env.IDENTITY_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  delete process.env.ADMIN_SOCIAL_AUTH_INTERNAL_URL;
  delete process.env.SOCIAL_AUTH_INTERNAL_TOKEN;

  const db = new pg.Pool({ connectionString: server.url });
  const networkFetch = globalThis.fetch;
  let app;
  try {
    await db.query(
      `INSERT INTO legal_documents(kind,version,content,effective_at) VALUES
       ('terms','v1','terms content',now()),
       ('privacy','v1','privacy content',now())`,
    );
    app = await createApp();
    await app.listen(0, "127.0.0.1");
    const base = await app.getUrl();

    let requestUnionId = false;
    let qqProfile = {
      openid: "qq-openid-fallback",
      unionid: null,
      includeOpenidInToken: true,
    };
    const qqInfo = {
      ret: 0,
      msg: "",
      is_lost: 0,
      nickname: "QQ 测试用户",
      figureurl: "http://qzapp.qlogo.cn/qzapp/123456789/avatar/30",
      figureurl_1: "http://qzapp.qlogo.cn/qzapp/123456789/avatar/50",
      figureurl_2: "http://qzapp.qlogo.cn/qzapp/123456789/avatar/100",
      figureurl_qq_1: "http://q.qlogo.cn/qqapp/123456789/abc/40",
      figureurl_qq_2: "http://q.qlogo.cn/qqapp/123456789/abc/100",
      gender: "男",
      gender_type: 2,
      province: "北京",
      city: "海淀",
      year: "2000",
      constellation: "水瓶座",
      is_yellow_vip: 1,
      yellow_vip_level: 5,
      is_yellow_year_vip: 1,
    };
    const runtime = app.get(SocialAuthRuntimeService);
    runtime.getRuntime = async () => ({
      revision: "qq-test",
      platformAvailable: true,
      defaultFallbackRegion: "cn",
      providers: {
        qq: {
          id: "qq",
          name: "QQ 登录",
          platform: "QQ Connect 网页授权",
          region: "cn",
          icon: "qq",
          enabled: true,
          clientId: "123456789",
          clientSecret: "mock",
          callbackUrl: `${base}/api/v1/client/auth/social/qq/callback`,
          scopes: ["get_user_info"],
          requestUnionId,
          iconLightUrl: "",
          iconDarkUrl: "",
          authorizationNonce: "test",
        },
      },
    });

    const graphRequests = [];
    t.mock.method(globalThis, "fetch", async (input, init) => {
      const raw =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const url = new URL(raw);
      if (url.hostname !== "graph.qq.com") {
        return networkFetch(input, init);
      }
      graphRequests.push(url);
      if (url.pathname === "/oauth2.0/token") {
        return new Response(
          JSON.stringify({
            access_token: "mock",
            expires_in: "7776000",
            ...(qqProfile.includeOpenidInToken
              ? { openid: qqProfile.openid }
              : {}),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.pathname === "/oauth2.0/me") {
        if (url.searchParams.get("unionid") === "1") {
          return new Response(
            JSON.stringify(
              qqProfile.unionid
                ? {
                    client_id: "123456789",
                    openid: qqProfile.openid,
                    unionid: qqProfile.unionid,
                  }
                : {
                    error: 100048,
                    error_description: "companyid not set",
                  },
            ),
            {
              status: 200,
              headers: { "content-type": "application/json" },
            },
          );
        }
        return new Response(
          `callback( {"client_id":"123456789","openid":"${qqProfile.openid}"} );`,
          { status: 200, headers: { "content-type": "text/plain" } },
        );
      }
      if (url.pathname === "/user/get_user_info") {
        return new Response(
          JSON.stringify(qqInfo),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Unexpected QQ request: ${url}`);
    });

    const legalRes = await fetch(base + "/api/v1/client/legal/current");
    const legal = (await legalRes.json()).data;

    async function completeFlow(installationId, { sdk = false, code = "qq-code" } = {}) {
      let state;
      let bindingCookie;
      if (sdk) {
        const sessionRes = await fetch(
          base + "/api/v1/client/auth/social/qq/sdk-session",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Idempotency-Key": randomUUID(),
            },
            body: JSON.stringify({
              installation_id: installationId,
              terms: legal.terms.id,
              privacy: legal.privacy.id,
              next: "/workspace/",
            }),
          },
        );
        assert.equal(sessionRes.status, 200);
        const session = (await sessionRes.json()).data;
        assert.equal(session.provider, "qq");
        assert.equal(session.appid, "123456789");
        assert.equal(
          session.redirect_uri,
          `${base}/api/v1/client/auth/social/qq/callback`,
        );
        assert.match(session.state, /^[A-Za-z0-9_-]{43}$/);
        assert.deepEqual(session.scope, ["get_user_info"]);
        state = session.state;
        bindingCookie = sessionRes.headers.get("set-cookie").split(";")[0];
        assert.match(bindingCookie, /^cdq_social_bind=/);
      } else {
        const startRes = await fetch(
          base +
            "/api/v1/client/auth/social/qq/start?" +
            new URLSearchParams({
              installation_id: installationId,
              terms: legal.terms.id,
              privacy: legal.privacy.id,
              next: "/workspace/",
            }),
          { redirect: "manual" },
        );
        assert.equal(startRes.status, 302);
        const authorizeUrl = new URL(startRes.headers.get("location"));
        assert.equal(authorizeUrl.origin, "https://graph.qq.com");
        state = authorizeUrl.searchParams.get("state");
        assert.ok(state);
        bindingCookie = startRes.headers.get("set-cookie").split(";")[0];
      }

      const callbackRes = await fetch(
        base +
          "/api/v1/client/auth/social/qq/callback?" +
          new URLSearchParams({ code, state }),
        { headers: { Cookie: bindingCookie }, redirect: "manual" },
      );
      assert.equal(callbackRes.status, 302);
      const callbackLocation = new URL(
        "http://localhost" + callbackRes.headers.get("location"),
      );
      assert.equal(callbackLocation.pathname, "/login");
      const ticket = callbackLocation.searchParams.get("social_ticket");
      assert.ok(ticket);

      const exchangeRes = await fetch(
        base + "/api/v1/client/auth/social/exchange",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": randomUUID(),
          },
          body: JSON.stringify({ ticket, installation_id: installationId }),
        },
      );
      assert.equal(exchangeRes.status, 200);
      return (await exchangeRes.json()).data;
    }

    const first = await completeFlow(randomUUID(), { code: "qq-code" });
    assert.equal(first.user.channel, "web");
    const firstProfile = await db.query(
      "SELECT avatar_url, avatar_source, nickname, qq_profile, qq_profile_updated_at FROM user_profiles WHERE user_id = $1",
      [first.user.id],
    );
    assert.equal(
      firstProfile.rows[0].avatar_url,
      "https://q.qlogo.cn/qqapp/123456789/abc/100",
    );
    assert.equal(firstProfile.rows[0].avatar_source, "third_party_qq");
    assert.equal(firstProfile.rows[0].nickname, "QQ 测试用户");
    assert.deepEqual(firstProfile.rows[0].qq_profile, qqInfo);
    assert.ok(firstProfile.rows[0].qq_profile_updated_at);
    const firstToken = graphRequests.find(
      (url) => url.pathname === "/oauth2.0/token",
    );
    assert.equal(firstToken.searchParams.get("need_openid"), "1");
    assert.equal(
      graphRequests.filter((url) => url.pathname === "/oauth2.0/me").length,
      0,
    );
    const firstIdentity = await db.query(
      "SELECT provider FROM user_identity_credentials WHERE user_id = $1 ORDER BY provider",
      [first.user.id],
    );
    assert.deepEqual(
      firstIdentity.rows.map((row) => row.provider),
      ["qq_subject"],
    );

    const sdk = await completeFlow(randomUUID(), {
      sdk: true,
      code: "qq-code-sdk",
    });
    assert.equal(sdk.user.id, first.user.id);

    qqProfile.includeOpenidInToken = false;
    const fallback = await completeFlow(randomUUID(), {
      code: "qq-code-fallback",
    });
    assert.equal(fallback.user.id, first.user.id);
    const fallbackMe = graphRequests.filter(
      (url) => url.pathname === "/oauth2.0/me",
    );
    assert.equal(fallbackMe.length, 1);
    assert.equal(fallbackMe[0].searchParams.get("unionid"), null);
    assert.equal(fallbackMe[0].searchParams.get("fmt"), "json");
    qqProfile.includeOpenidInToken = true;

    requestUnionId = true;
    qqProfile.openid = "qq-openid-a";
    qqProfile.unionid = "qq-union-a";
    const unionA = await completeFlow(randomUUID(), {
      code: "qq-code-union-a",
    });
    const unionIdentity = await db.query(
      "SELECT provider FROM user_identity_credentials WHERE user_id = $1 AND revoked_at IS NULL ORDER BY provider",
      [unionA.user.id],
    );
    assert.deepEqual(
      unionIdentity.rows.map((row) => row.provider),
      ["qq_subject", "qq_unionid"],
    );
    assert.ok(
      graphRequests.some(
        (url) =>
          url.pathname === "/oauth2.0/me" &&
          url.searchParams.get("unionid") === "1",
      ),
    );

    qqProfile.openid = "qq-openid-b";
    const unionB = await completeFlow(randomUUID(), {
      sdk: true,
      code: "qq-code-union-b",
    });
    assert.equal(unionB.user.id, unionA.user.id);
    const unionIdentityAfter = await db.query(
      "SELECT provider FROM user_identity_credentials WHERE user_id = $1 AND revoked_at IS NULL ORDER BY provider",
      [unionA.user.id],
    );
    assert.deepEqual(
      unionIdentityAfter.rows.map((row) => row.provider),
      ["qq_subject", "qq_unionid"],
    );
  } finally {
    if (app) await app.close();
    await db.end();
    await server.stop();
  }
});
