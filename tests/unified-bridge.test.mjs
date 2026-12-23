import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import { createRequire } from "node:module";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const userApiRoot = resolve(root, "services/user-api");
const adminRoot = resolve(root, "services/admin");
const userApiRequire = createRequire(resolve(userApiRoot, "apps/api/package.json"));
const AdmZip = userApiRequire("adm-zip");

const adminRequire = createRequire(resolve(adminRoot, "package.json"));
const { DataSource } = adminRequire("typeorm");
const adminClusterMod = await import(
  pathToFileURL(resolve(adminRoot, "scripts/database.mjs")).href
);
const adminServerMod = adminRequire(
  resolve(adminRoot, "apps/api/dist/main.js"),
);
const adminSecurityMod = adminRequire(
  resolve(adminRoot, "apps/api/dist/security/index.js"),
);
const userDbMod = await import(
  pathToFileURL(resolve(userApiRoot, "scripts/database.mjs")).href
);
const userAppMod = await import(
  pathToFileURL(resolve(userApiRoot, "apps/api/dist/main.js")).href
);
const wechatMod = await import(
  pathToFileURL(resolve(userApiRoot, "apps/api/dist/wechat.js")).href
);
const smsMod = await import(
  pathToFileURL(resolve(userApiRoot, "apps/api/dist/sms-delivery.js")).href
);
const deletionMod = await import(
  pathToFileURL(resolve(userApiRoot, "apps/api/dist/deletion-anonymization.js"))
    .href
);

const hex32 = () => randomBytes(32).toString("hex");

test("Unified User API (mini + mobile + session_family) + Admin V2 bridge read & session revocation + strict credential isolation", async () => {
  const startCwd = process.cwd();
  let pg;
  try {
    process.chdir(adminRoot);
    pg = await adminClusterMod.cluster();
  } finally {
    process.chdir(startCwd);
  }
  const adminOrigin = "http://localhost:3000";
  const v3Url = new URL(pg.url);
  v3Url.pathname = "/cundangqi_v3";

  const adminDb = new DataSource({ type: "postgres", url: pg.url });
  const v3AdminConn = new DataSource({ type: "postgres", url: v3Url.href });
  let v3Reader, v3SessionWriter, v3FinanceWriter, userApp, adminApp;

  try {
    await adminDb.initialize();
    await adminDb.query("CREATE DATABASE cundangqi_v3");

    // 1. Apply full 001..027 migrations on cundangqi_v3 + verify idempotent repeat
    const prevCwd = process.cwd();
    try {
      process.chdir(userApiRoot);
      await userDbMod.migrate(v3Url.href);
      await userDbMod.migrate(v3Url.href);
    } finally {
      process.chdir(prevCwd);
    }

    await v3AdminConn.initialize();
    const migs = await v3AdminConn.query(
      "SELECT name FROM schema_versions ORDER BY name",
    );
    assert.equal(migs.length, 38);
    assert.equal(migs[0].name, "001-identity.up.sql");
    assert.equal(migs[25].name, "026-reconciliation-resolution.up.sql");
    assert.equal(migs[26].name, "027-web-phone-login.up.sql");
    assert.equal(migs[27].name, "028-wechat-qr-and-social-auth.up.sql");
    assert.equal(migs[28].name, "029-wechat-qr-created-at-index.up.sql");
    assert.equal(migs[29].name, "030-user-avatar-and-masked-phone.up.sql");
    assert.equal(migs[30].name, "031-weapp-background-fetch.up.sql");
    assert.equal(migs[31].name, "032-user-profile-avatar-source-and-names.up.sql");
    assert.equal(migs[32].name, "033-personal-export.up.sql");
    assert.equal(migs[33].name, "034-deletion-anonymization.up.sql");
    assert.equal(migs[34].name, "035-qq-unionid.up.sql");
    assert.equal(migs[35].name, "036-qq-profile-full-fields.up.sql");
    assert.equal(migs[36].name, "037-wechat-profile-full-fields.up.sql");
    assert.equal(migs[37].name, "039-wechat-phone-login.up.sql");

    // 2. Apply Admin V2 least-privilege V3 bridge roles & SQL grants
    const readerPw = hex32();
    const sessionPw = hex32();
    const financePw = hex32();
    await v3AdminConn.query(
      `CREATE ROLE cdq_v3_admin_reader LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${readerPw}'`,
    );
    await v3AdminConn.query(
      readFileSync(
        resolve(adminRoot, "infra/postgres/v3-admin-read-grants.sql"),
        "utf8",
      ),
    );
    await v3AdminConn.query(
      "CREATE ROLE cdq_v3_session_executor NOLOGIN NOINHERIT",
    );
    await v3AdminConn.query(
      `CREATE ROLE cdq_v3_session_operator LOGIN NOINHERIT PASSWORD '${sessionPw}'`,
    );
    await v3AdminConn.query(
      readFileSync(
        resolve(adminRoot, "infra/postgres/v3-session-bridge.sql"),
        "utf8",
      ),
    );
    await v3AdminConn.query(
      "CREATE ROLE cdq_v3_finance_executor NOLOGIN NOINHERIT",
    );
    await v3AdminConn.query(
      `CREATE ROLE cdq_v3_finance_operator LOGIN NOINHERIT PASSWORD '${financePw}'`,
    );
    for (const sqlFile of [
      "v3-finance-bridge.sql",
      "v3-monthly-bridge.sql",
      "v3-account-audit.sql",
      "v3-privacy-evidence.sql",
      "v3-reconciliation-differences.sql",
      "v3-difference-resolution.sql",
    ]) {
      await v3AdminConn.query(
        readFileSync(resolve(adminRoot, "infra/postgres", sqlFile), "utf8"),
      );
    }

    const readerUrl = new URL(v3Url);
    readerUrl.username = "cdq_v3_admin_reader";
    readerUrl.password = readerPw;
    const sessionUrl = new URL(v3Url);
    sessionUrl.username = "cdq_v3_session_operator";
    sessionUrl.password = sessionPw;
    const financeUrl = new URL(v3Url);
    financeUrl.username = "cdq_v3_finance_operator";
    financeUrl.password = financePw;

    v3Reader = await new DataSource({
      type: "postgres",
      url: readerUrl.href,
      extra: { options: "-c default_transaction_read_only=on" },
    }).initialize();
    v3SessionWriter = await new DataSource({
      type: "postgres",
      url: sessionUrl.href,
    }).initialize();
    v3FinanceWriter = await new DataSource({
      type: "postgres",
      url: financeUrl.href,
    }).initialize();

    // Create dedicated read-only Phase 12 release-config reader on cundangqi_admin
    const releasePw = hex32();
    await adminDb.query(
      `CREATE ROLE cdq_v3_client_release LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${releasePw}'`,
    );
    await adminDb.query(
      readFileSync(
        resolve(adminRoot, "infra/postgres/v3-client-release-grants.sql"),
        "utf8",
      ),
    );
    const releaseUrl = new URL(pg.url);
    releaseUrl.username = "cdq_v3_client_release";
    releaseUrl.password = releasePw;

    // 3. Seed effective legal documents in cundangqi_v3 and start unified User API
    const termsId = randomUUID();
    const privacyId = randomUUID();
    await v3AdminConn.query(
      `INSERT INTO legal_documents(id,kind,version,content,effective_at) VALUES
       ($1,'terms','1','unified terms',now()-interval '1 minute'),
       ($2,'privacy','1','unified privacy',now()-interval '1 minute')`,
      [termsId, privacyId],
    );

    Object.assign(process.env, {
      DATABASE_URL: v3Url.href,
      ADMIN_RELEASE_DATABASE_URL: releaseUrl.href,
      RELEASE_ENV: "DEV",
      IDENTITY_LOOKUP_KEY: hex32(),
      IDENTITY_ENCRYPTION_KEY: hex32(),
      MOBILE_OTP_KEY: hex32(),
      PROFILE_ENCRYPTION_KEY: hex32(),
      ADMIN_ORIGIN: adminOrigin,
      ADMIN_MFA_KEY: hex32(),
    });

    userApp = await userAppMod.createApp();
    const deliveries = new Map();
    userApp.get(smsMod.SmsDelivery).send = async ({ id, code }) => {
      deliveries.set(id, code);
    };
    userApp.get(wechatMod.WechatProvider).exchangeIdentity = async () => ({
      openid: "wx_openid_unified_001",
      unionid: null,
    });
    userApp.get(wechatMod.WechatProvider).phoneDetails = async () => ({
      phone: "+8613800138000",
      phoneNumber: "13800138000",
      purePhoneNumber: "13800138000",
      countryCode: "86",
      watermark: {
        appid: "wx-unified",
        timestamp: Math.floor(Date.now() / 1000),
      },
    });
    await userApp.listen(0, "127.0.0.1");
    const userBase = await userApp.getUrl();

    adminApp = await adminServerMod.createApp(
      adminDb,
      undefined,
      v3Reader,
      v3SessionWriter,
      v3FinanceWriter,
    );
    await adminApp.listen(0, "127.0.0.1");
    const adminBase = await adminApp.getUrl();
    process.env.SOCIAL_AUTH_INTERNAL_TOKEN = "unified-test-internal-token-" + randomBytes(16).toString("hex");
    process.env.ADMIN_SOCIAL_AUTH_INTERNAL_URL = adminBase;

    const consent = { terms: termsId, privacy: privacyId, agreed: true };
    const reqJson = async (base, path, { method = "GET", headers = {}, body } = {}) => {
      const res = await fetch(base + path, {
        method,
        headers: {
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
          ...headers,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, headers: res.headers, body: await res.json() };
    };

    // 4. Mini-program WeChat login -> bind verified phone -> write schedule, todo, amount-preview
    const wxLogin = await reqJson(userBase, "/api/v1/client/auth/wechat/login", {
      method: "POST",
      headers: { "idempotency-key": randomUUID() },
      body: { code: "wx_code_001", installation_id: randomUUID(), consent },
    });
    assert.equal(wxLogin.status, 200);
    const wxToken = wxLogin.body.data.access_token;
    const wxRefresh = wxLogin.body.data.refresh_token;
    const wxMe = await reqJson(userBase, "/api/v1/client/auth/me", {
      headers: { authorization: `Bearer ${wxToken}` },
    });
    assert.equal(wxMe.status, 200);
    const sharedUserId = wxMe.body.data.id;

    const bindPhone = await reqJson(userBase, "/api/v1/client/auth/phone/bind", {
      method: "POST",
      headers: {
        authorization: `Bearer ${wxToken}`,
        "idempotency-key": randomUUID(),
      },
      body: { code: "wx_phone_code_001" },
    });
    assert.equal(bindPhone.status, 200);

    const preview = await reqJson(
      userBase,
      "/api/v1/client/accounting/amount-preview",
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${wxToken}`,
          "idempotency-key": randomUUID(),
        },
        body: { currency: "CNY", total: "5000.00", percent: 30 },
      },
    );
    assert.equal(preview.status, 200);
    assert.equal(preview.body.data.deposit, "1500.00");
    assert.equal(preview.body.data.balance, "3500.00");

    const createdSchedule = await reqJson(userBase, "/api/v1/client/schedules", {
      method: "POST",
      headers: {
        authorization: `Bearer ${wxToken}`,
        "idempotency-key": randomUUID(),
      },
      body: {
        title: "四端互通验收档期",
        category: "shoot",
        status: "confirmed",
        start_at: "2026-12-22T02:00:00.000Z",
        end_at: "2026-12-22T05:00:00.000Z",
        pricing: { mode: "per_event", quantity: "1", unit_price: "200.00" },
      },
    });
    assert.equal(createdSchedule.status, 200);

    const createdTodo = await reqJson(userBase, "/api/v1/client/todos", {
      method: "POST",
      headers: {
        authorization: `Bearer ${wxToken}`,
        "idempotency-key": randomUUID(),
      },
      body: { title: "四端互通验收待办", priority: "high" },
    });
    assert.equal(createdTodo.status, 200);

    // 5. Mobile App iOS logs in with the SAME verified phone -> same users.id -> reads same schedule & todo
    const iosInstall = randomUUID();
    const smsReq = await reqJson(userBase, "/api/v1/client/auth/phone/send-code", {
      method: "POST",
      headers: { "idempotency-key": randomUUID() },
      body: {
        phone: "+8613800138000",
        installation_id: iosInstall,
        channel: "ios",
        consent,
      },
    });
    assert.equal(smsReq.status, 200);
    const otp = deliveries.get(smsReq.body.data.challenge_id);
    assert.match(otp, /^\d{6}$/);

    const iosLogin = await reqJson(userBase, "/api/v1/client/auth/phone/verify", {
      method: "POST",
      headers: { "idempotency-key": randomUUID() },
      body: {
        phone: "+8613800138000",
        installation_id: iosInstall,
        channel: "ios",
        consent,
        challenge_id: smsReq.body.data.challenge_id,
        otp,
      },
    });
    assert.equal(iosLogin.status, 200);
    const iosToken = iosLogin.body.data.access_token;
    const iosMe = await reqJson(userBase, "/api/v1/client/auth/me", {
      headers: { authorization: `Bearer ${iosToken}` },
    });
    assert.equal(iosMe.status, 200);
    assert.equal(iosMe.body.data.id, sharedUserId);
    assert.equal(iosMe.body.data.channel, "ios");

    const identities = await reqJson(
      userBase,
      "/api/v1/client/account/identities",
      { headers: { authorization: `Bearer ${iosToken}` } },
    );
    assert.equal(identities.status, 200);
    const providers = identities.body.data.map((r) => r.provider).sort();
    assert.deepEqual(providers, ["phone", "wechat"]);

    const iosSchedules = await reqJson(
      userBase,
      "/api/v1/client/schedules?from=2026-12-01T00:00:00.000Z&to=2026-12-31T23:59:59.000Z",
      { headers: { authorization: `Bearer ${iosToken}` } },
    );
    assert.equal(iosSchedules.status, 200);
    assert.ok(
      iosSchedules.body.data.items.some(
        (s) => s.id === createdSchedule.body.data.id && s.title === "四端互通验收档期",
      ),
    );

    const iosTodos = await reqJson(userBase, "/api/v1/client/todos", {
      headers: { authorization: `Bearer ${iosToken}` },
    });
    assert.equal(iosTodos.status, 200);
    assert.ok(
      iosTodos.body.data.items.some(
        (t) => t.id === createdTodo.body.data.id && t.title === "四端互通验收待办",
      ),
    );

    // 6. A super admin signs in with a password and reads the same user, schedule, and todo via the V3 bridge.
    const adminEmail = `qa-${randomUUID()}@example.invalid`;
    const adminPassword = randomBytes(16).toString("hex") + "@A9";
    await adminSecurityMod.provisionAdmin(adminDb, {
      email: adminEmail,
      password: adminPassword,
      role: "role_super_admin",
      name: "Unified QA Admin",
    }, true);
    await assert.rejects(
      adminSecurityMod.provisionAdmin(adminDb, {
        email: `other-${adminEmail}`, password: adminPassword,
        role: "role_super_admin", name: "Duplicate bootstrap",
      }, true),
      /仅允许初始化空库的首位超级管理员/,
    );
    const adminLogin = await reqJson(adminBase, "/api/v1/admin/auth/login", {
      method: "POST",
      headers: { origin: adminOrigin },
      body: { email: adminEmail, password: adminPassword },
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.body.data.mfaRequired, false);
    const adminCookie = adminLogin.headers
      .getSetCookie()
      .find((c) => c.startsWith("__Host-cdq-admin="))
      .split(";", 1)[0];

    // Credential isolation checks
    const clientOnAdmin = await reqJson(adminBase, "/api/v1/admin/auth/me", {
      headers: { authorization: `Bearer ${wxToken}` },
    });
    assert.ok([401, 403].includes(clientOnAdmin.status));
    const adminOnClient = await reqJson(userBase, "/api/v1/client/auth/me", {
      headers: { cookie: adminCookie },
    });
    assert.equal(adminOnClient.status, 401);
    const legacyAdminOnUserApi = await reqJson(
      userBase,
      "/api/v1/admin/auth/me",
      { headers: { cookie: adminCookie } },
    );
    assert.equal(legacyAdminOnUserApi.status, 404);

    // Update user profile (full_name, stage_name, uploaded avatar) and verify Admin V2 reads them
    const testAvatar =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZXLoAAAAASUVORK5CYII=";
    const profilePatch = await reqJson(
      userBase,
      "/api/v1/client/profile/professional",
      {
        method: "PATCH",
        headers: {
          authorization: `Bearer ${wxToken}`,
          "idempotency-key": randomUUID(),
        },
        body: {
          full_name: "张栋和",
          stage_name: "冰冰",
          avatar_url: testAvatar,
        },
      },
    );
    assert.equal(profilePatch.status, 200);
    assert.equal(profilePatch.body.data.full_name, "张栋和");
    assert.equal(profilePatch.body.data.stage_name, "冰冰");
    assert.equal(profilePatch.body.data.avatar_source, "user_upload");

    // Admin V2 reads V3 users, schedules, and todos through cdq_v3_admin_reader
    const adminUsers = await reqJson(adminBase, "/api/v1/admin/users", {
      headers: { cookie: adminCookie },
    });
    assert.equal(adminUsers.status, 200);
    const targetUserRow = adminUsers.body.data.rows.find((u) => u.id === sharedUserId);
    assert.ok(targetUserRow);
    assert.equal(targetUserRow["头像"], testAvatar);
    assert.equal(targetUserRow["头像来源"], "用户主动更换");
    assert.equal(targetUserRow["姓名"], "张栋和");
    assert.equal(targetUserRow["艺名/昵称"], "冰冰");

    // Ensure base64 avatar bytes do not trigger false text search hits
    const avatarBase64Search = await reqJson(
      adminBase,
      "/api/v1/admin/users?q=iVBORw0KGgo",
      { headers: { cookie: adminCookie } },
    );
    assert.equal(avatarBase64Search.status, 200);
    assert.equal(avatarBase64Search.body.data.total, 0);

    const qqProfileSample = {
      ret: 0,
      msg: "",
      is_lost: 0,
      nickname: "QQ 用户",
      figureurl: "http://qzapp.qlogo.cn/qzapp/123/avatar/30",
      figureurl_1: "http://qzapp.qlogo.cn/qzapp/123/avatar/50",
      figureurl_2: "http://qzapp.qlogo.cn/qzapp/123/avatar/100",
      figureurl_qq_1: "http://q.qlogo.cn/qqapp/123/avatar/40",
      figureurl_qq_2: "http://q.qlogo.cn/qqapp/123/avatar/100",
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
    const wechatProfileSample = {
      openid_bound: true,
      unionid_bound: false,
      auth_channel: "wechat_miniprogram",
      nickname: "微信用户",
      full_name: "微信用户",
      avatar_source: "third_party_wechat",
      avatar_media_type: "data_url",
      gender: 1,
      country: "中国",
      province: "上海",
      city: "上海",
      language: "zh_CN",
      phone_masked: "+86 138****8000",
      phone_country_code: "86",
      phone_watermark_appid: "wx-unified",
      phone_watermark_timestamp: 1765000000,
      phone_verified: true,
    };
    await v3AdminConn.query(
      "UPDATE public.user_profiles SET qq_profile=$2::jsonb, qq_profile_updated_at=now(), wechat_profile=$3::jsonb, wechat_profile_updated_at=now() WHERE user_id=$1",
      [
        sharedUserId,
        JSON.stringify(qqProfileSample),
        JSON.stringify(wechatProfileSample),
      ],
    );
    const adminUserDetail = await reqJson(
      adminBase,
      `/api/v1/admin/users/${sharedUserId}?tab=1`,
      { headers: { cookie: adminCookie } },
    );
    assert.equal(adminUserDetail.status, 200);
    assert.equal(adminUserDetail.body.data.rows[0]["头像"], testAvatar);
    assert.equal(adminUserDetail.body.data.rows[0]["头像来源"], "用户主动更换");
    assert.equal(adminUserDetail.body.data.rows[0]["姓名"], "张栋和");
    assert.equal(adminUserDetail.body.data.rows[0]["艺名/昵称"], "冰冰");
    assert.deepEqual(adminUserDetail.body.data.rows[0]["QQ资料"], qqProfileSample);
    assert.ok(adminUserDetail.body.data.rows[0]["QQ资料更新时间"]);
    assert.deepEqual(
      adminUserDetail.body.data.rows[0]["微信资料"],
      wechatProfileSample,
    );
    assert.ok(adminUserDetail.body.data.rows[0]["微信资料更新时间"]);
    const adminUsersList = await reqJson(adminBase, "/api/v1/admin/users", {
      headers: { cookie: adminCookie },
    });
    assert.equal(adminUsersList.status, 200);
    assert.ok(adminUsersList.body.data.metrics);
    assert.equal(adminUsersList.body.data.metrics["用户总数"], adminUsersList.body.data.total);
    assert.ok(Array.isArray(adminUsersList.body.data.facets?.professions));
    for (const tab of [10, 11, 12, 13, 14, 15, 16]) {
      const tabRes = await reqJson(
        adminBase,
        `/api/v1/admin/users/${sharedUserId}?tab=${tab}`,
        { headers: { cookie: adminCookie } },
      );
      assert.equal(tabRes.status, 200, `V3 user detail tab=${tab} expected 200, got ${tabRes.status}`);
      assert.ok(Array.isArray(tabRes.body.data.rows), `V3 user detail tab=${tab} rows should be array`);
    }

    const analytics = async (route, suffix = "") =>
      reqJson(adminBase, "/api/v1/admin/analytics/" + route + suffix, {
        headers: { cookie: adminCookie },
      });
    const retention = await analytics("retention");
    assert.equal(retention.status, 200);
    assert.equal(retention.body.data.rows[0]["注册用户"], 1);
    assert.equal(retention.body.data.rows[0]["D1 留存（%）"], null);
    assert.equal(retention.body.data.metrics["近 30 日 MAU"], 1);
    const platforms = await analytics("multi-platform");
    assert.equal(platforms.status, 200);
    assert.match(platforms.body.data.rows[0]["平台组合"], /wechat_miniprogram \+ ios/);
    assert.equal(platforms.body.data.metrics["双端及以上协同用户"], 1);
    const bookings = await analytics("schedules", "?q=no-matching-row");
    assert.equal(bookings.status, 200);
    assert.equal(bookings.body.data.total, 0);
    assert.equal(bookings.body.data.metrics["近 30 日新建档期总数"], 1);
    const finance = await analytics("finance");
    assert.equal(finance.status, 200);
    assert.equal(Number(finance.body.data.rows[0]["合作总报价"]), 200);
    assert.equal(Number(finance.body.data.rows[0]["实际到账"]), 0);
    const features = await analytics("features");
    assert.equal(features.status, 200);
    assert(features.body.data.rows.some((r) => r["功能"] === "档期日历"));
    for (const liveRoute of [
      "/api/v1/admin/business/career-assets",
      "/api/v1/admin/operations/agreements",
      "/api/v1/admin/operations/notifications",
      "/api/v1/admin/operations/tickets",
      "/api/v1/admin/agent-hub",
      "/api/v1/admin/agent-hub/connections",
      "/api/v1/admin/agent-hub/audit-logs",
      "/api/v1/admin/agent-hub/analytics",
      "/api/v1/admin/dashboard/health",
      "/api/v1/admin/system/monitoring",
    ]) {
      const res = await reqJson(adminBase, liveRoute, {
        headers: { cookie: adminCookie },
      });
      assert.equal(res.status, 200, `${liveRoute} expected 200, got ${res.status}`);
    }

    const mergeEmpty = await reqJson(
      adminBase,
      "/api/v1/admin/users/merge-approvals",
      { headers: { cookie: adminCookie } },
    );
    assert.equal(mergeEmpty.status, 200);
    assert.equal(mergeEmpty.body.data.total, 0);

    const adminSchedules = await reqJson(
      adminBase,
      "/api/v1/admin/business/schedules",
      { headers: { cookie: adminCookie } },
    );
    assert.equal(adminSchedules.status, 200);
    assert.ok(
      adminSchedules.body.data.rows.some(
        (s) =>
          s.id === createdSchedule.body.data.id &&
          JSON.stringify(s).includes("四端互通验收档期"),
      ),
    );

    const adminTodos = await reqJson(
      adminBase,
      "/api/v1/admin/business/todos",
      { headers: { cookie: adminCookie } },
    );
    assert.equal(adminTodos.status, 200);
    assert.ok(
      adminTodos.body.data.rows.some(
        (t) =>
          t.id === createdTodo.body.data.id &&
          JSON.stringify(t).includes("四端互通验收待办"),
      ),
    );

    // 7. Admin V2 revokes iOS session via V3 session bridge -> iOS loses access immediately, WeChat stays valid
    const adminSessions = await reqJson(
      adminBase,
      `/api/v1/admin/users/sessions?channel=ios`,
      { headers: { cookie: adminCookie } },
    );
    assert.equal(adminSessions.status, 200);
    const iosSessionRow = adminSessions.body.data.rows.find(
      (s) => s.状态 === "active",
    );
    assert.ok(iosSessionRow, "Expected active iOS session in Admin V2");

    const revokeRes = await reqJson(
      adminBase,
      `/api/v1/admin/actions/revoke`,
      {
        method: "POST",
        headers: {
          origin: adminOrigin,
          cookie: adminCookie,
          "idempotency-key": randomUUID(),
        },
        body: {
          id: iosSessionRow.id,
          reason: "Unified bridge QA revocation check",
        },
      },
    );
    assert.equal(revokeRes.status, 200);
    assert.equal(revokeRes.body.data.native, true);
    assert.equal(revokeRes.body.data.revoked, 1);

    const iosAfterRevoke = await reqJson(userBase, "/api/v1/client/auth/me", {
      headers: { authorization: `Bearer ${iosToken}` },
    });
    assert.equal(iosAfterRevoke.status, 401);

    const wxStillActive = await reqJson(userBase, "/api/v1/client/auth/me", {
      headers: { authorization: `Bearer ${wxToken}` },
    });
    assert.equal(wxStillActive.status, 200);
    assert.equal(wxStillActive.body.data.id, sharedUserId);

    // 7b. Client bug feedback -> Admin V2 support_tickets (OPS-006) -> claim & reply -> Client list
    const fbKey = randomUUID();
    const fbCreate = await reqJson(userBase, "/api/v1/client/feedback", {
      method: "POST",
      headers: {
        authorization: `Bearer ${wxToken}`,
        "idempotency-key": fbKey,
        "x-client-version": "1.0.0",
      },
      body: {
        category: "bug",
        title: "Mac端日历视角偶发卡顿",
        description: "切换到月度日历后再切回今日工作台偶发卡顿，联系邮箱 qa-secret@example.invalid",
        client_platform: "macos",
        client_version: "1.0.0",
        current_page: "月度日历",
      },
    });
    assert.equal(fbCreate.status, 200, JSON.stringify(fbCreate.body));
    const ticketId = fbCreate.body.data.id;
    assert.ok(ticketId);
    assert.equal(fbCreate.body.data.category, "bug");
    assert.equal(fbCreate.body.data.status, "open");

    // Idempotent replay returns same ticket id
    const fbReplay = await reqJson(userBase, "/api/v1/client/feedback", {
      method: "POST",
      headers: {
        authorization: `Bearer ${wxToken}`,
        "idempotency-key": fbKey,
        "x-client-version": "1.0.0",
      },
      body: {
        category: "bug",
        title: "Mac端日历视角偶发卡顿",
        description: "切换到月度日历后再切回今日工作台偶发卡顿，联系邮箱 qa-secret@example.invalid",
        client_platform: "macos",
        client_version: "1.0.0",
        current_page: "月度日历",
      },
    });
    assert.equal(fbReplay.status, 200);
    assert.equal(fbReplay.body.data.id, ticketId);

    // Admin OPS-006 lists ticket with masked contact info, and dashboard reflects open count
    const adminTickets = await reqJson(adminBase, "/api/v1/admin/operations/tickets", {
      headers: { cookie: adminCookie },
    });
    assert.equal(adminTickets.status, 200);
    const createdTicketRow = adminTickets.body.data.rows.find((r) => r.id === ticketId);
    assert.ok(createdTicketRow, "Expected user feedback ticket in Admin OPS-006");
    assert.equal(createdTicketRow["类型"], "Bug 反馈");
    assert.equal(createdTicketRow["标题"], "Mac端日历视角偶发卡顿");
    assert.equal(createdTicketRow["来源"], "macOS v1.0.0 · 月度日历");
    assert.equal(createdTicketRow["状态"], "open");
    assert.ok(!JSON.stringify(createdTicketRow).includes("qa-secret@example.invalid"));

    const adminDashWithTicket = await reqJson(adminBase, "/api/v1/admin/dashboard", {
      headers: { cookie: adminCookie },
    });
    assert.equal(adminDashWithTicket.status, 200);
    assert.equal(adminDashWithTicket.body.data.metrics["待处理工单"], 1);

    // Admin claims and replies + closes ticket
    const claimRes = await reqJson(adminBase, "/api/v1/admin/actions/claim", {
      method: "POST",
      headers: {
        origin: adminOrigin,
        cookie: adminCookie,
        "idempotency-key": randomUUID(),
      },
      body: { id: ticketId, reason: "认领 Mac 端 Bug 反馈" },
    });
    assert.equal(claimRes.status, 200);

    const replyRes = await reqJson(adminBase, "/api/v1/admin/actions/reply", {
      method: "POST",
      headers: {
        origin: adminOrigin,
        cookie: adminCookie,
        "idempotency-key": randomUUID(),
      },
      body: { id: ticketId, body: "已定位并在 1.0.1 修复", close: true, reason: "回复并关闭反馈工单" },
    });
    assert.equal(replyRes.status, 200);

    // Client fetches feedback list and sees closed status + admin reply
    const fbList = await reqJson(userBase, "/api/v1/client/feedback", {
      headers: { authorization: `Bearer ${wxToken}` },
    });
    assert.equal(fbList.status, 200);
    const userTicket = fbList.body.data.items.find((item) => item.id === ticketId);
    assert.ok(userTicket);
    assert.equal(userTicket.status, "closed");
    assert.equal(userTicket.replies.length, 1);
    assert.equal(userTicket.replies[0].body, "已定位并在 1.0.1 修复");

    // 7c. Admin configures macOS client quick links & uploads QR asset -> User API serves public config & asset
    const initialMacCfg = await reqJson(userBase, "/api/v1/client/mac-client-config");
    assert.equal(initialMacCfg.status, 200, JSON.stringify(initialMacCfg.body));
    assert.equal(initialMacCfg.body.data.website_url, "https://todo.supdance.com");
    assert.equal(initialMacCfg.body.data.ios_download_url, null);
    assert.equal(initialMacCfg.body.data.android_download_url, null);

    const tinyPngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const uploadAssetRes = await reqJson(adminBase, "/api/v1/admin/mac-client-config/assets", {
      method: "POST",
      headers: { origin: adminOrigin, cookie: adminCookie },
      body: { contentType: "image/png", dataBase64: tinyPngBase64 },
    });
    assert.equal(uploadAssetRes.status, 200, JSON.stringify(uploadAssetRes.body));
    const uploadedAssetUrl = uploadAssetRes.body.data.url;
    const uploadedAdminUrl = uploadAssetRes.body.data.adminUrl;
    assert.match(uploadedAssetUrl, /^\/api\/v1\/client\/mac-client-config\/assets\/[a-f0-9]+\.png$/);

    const adminReadMacCfg = await reqJson(adminBase, "/api/v1/admin/mac-client-config", {
      headers: { cookie: adminCookie },
    });
    assert.equal(adminReadMacCfg.status, 200);
    const macRev = adminReadMacCfg.body.data.revision;

    const adminSaveMacCfg = await reqJson(adminBase, "/api/v1/admin/mac-client-config", {
      method: "PUT",
      headers: { origin: adminOrigin, cookie: adminCookie },
      body: {
        websiteUrl: "https://todo.supdance.com/download",
        iosDownloadUrl: "https://a.app.qq.com/o/simple.jsp?pkgname=com.supdance.cundangqi.ios",
        androidDownloadUrl: "https://a.app.qq.com/o/simple.jsp?pkgname=com.supdance.cundangqi",
        wechatQrImageUrl: uploadedAssetUrl,
        wechatQrCaption: "微信扫码立即打开小程序",
        websiteIconUrl: uploadedAssetUrl,
        wechatIconUrl: null,
        iosIconUrl: null,
        androidIconUrl: null,
        revision: macRev,
        reason: "联调更新 macOS 客户端链接与应用宝下载地址",
      },
    });
    assert.equal(adminSaveMacCfg.status, 200, JSON.stringify(adminSaveMacCfg.body));
    assert.equal(adminSaveMacCfg.body.data.revision, macRev + 1);

    const publicMacCfg = await reqJson(userBase, "/api/v1/client/mac-client-config");
    assert.equal(publicMacCfg.status, 200);
    assert.equal(publicMacCfg.body.data.website_url, "https://todo.supdance.com/download");
    assert.equal(
      publicMacCfg.body.data.ios_download_url,
      "https://a.app.qq.com/o/simple.jsp?pkgname=com.supdance.cundangqi.ios",
    );
    assert.equal(
      publicMacCfg.body.data.android_download_url,
      "https://a.app.qq.com/o/simple.jsp?pkgname=com.supdance.cundangqi",
    );
    assert.equal(publicMacCfg.body.data.wechat_qr_image_url, uploadedAssetUrl);
    assert.equal(publicMacCfg.body.data.wechat_qr_caption, "微信扫码立即打开小程序");
    assert.equal(publicMacCfg.body.data.website_icon_url, uploadedAssetUrl);

    const publicAssetRes = await fetch(userBase + uploadedAssetUrl);
    assert.equal(publicAssetRes.status, 200);
    assert.equal(publicAssetRes.headers.get("content-type"), "image/png");
    const publicAssetBuf = Buffer.from(await publicAssetRes.arrayBuffer());
    assert.equal(publicAssetBuf.toString("base64"), tinyPngBase64);

    const adminAssetRes = await fetch(adminBase + uploadedAdminUrl, {
      headers: { cookie: adminCookie },
    });
    assert.equal(adminAssetRes.status, 200);
    assert.equal(adminAssetRes.headers.get("content-type"), "image/png");

    // 8. Phase 12 end-to-end: Admin dual-approves minimum version, V3-scoped feature flag & maintenance -> User API reads via cdq_v3_client_release
    const reviewerEmail = `reviewer-${randomUUID()}@example.invalid`;
    const reviewerPassword = randomBytes(16).toString("hex") + "@B8";
    await adminSecurityMod.provisionAdmin(adminDb, {
      email: reviewerEmail,
      password: reviewerPassword,
      role: "role_super_admin",
      name: "Unified QA Reviewer",
    });
    const reviewerLogin = await reqJson(adminBase, "/api/v1/admin/auth/login", {
      method: "POST",
      headers: { origin: adminOrigin },
      body: { email: reviewerEmail, password: reviewerPassword },
    });
    assert.equal(reviewerLogin.status, 200);
    assert.equal(reviewerLogin.body.data.mfaRequired, false);
    const reviewerCookie = reviewerLogin.headers
      .getSetCookie()
      .find((c) => c.startsWith("__Host-cdq-admin="))
      .split(";", 1)[0];

    const unauthRelease = await reqJson(
      userBase,
      "/api/v1/client/release-config?version=1.0.0",
    );
    assert.equal(unauthRelease.status, 401);
    const extraParamRelease = await reqJson(
      userBase,
      "/api/v1/client/release-config?version=1.0.0&app=ios",
      { headers: { authorization: `Bearer ${wxToken}` } },
    );
    assert.equal(extraParamRelease.status, 400);

    async function dualApprove(action, body) {
      const proposed = await reqJson(
        adminBase,
        `/api/v1/admin/actions/${action}`,
        {
          method: "POST",
          headers: {
            origin: adminOrigin,
            cookie: adminCookie,
            "idempotency-key": randomUUID(),
          },
          body,
        },
      );
      assert.equal(proposed.status, 200);
      const approvalId = proposed.body.data.approvalId ?? proposed.body.data.id;
      const decided = await reqJson(adminBase, "/api/v1/admin/actions/decide", {
        method: "POST",
        headers: {
          origin: adminOrigin,
          cookie: reviewerCookie,
          "idempotency-key": randomUUID(),
        },
        body: {
          id: approvalId,
          decision: "approved",
          reason: "Phase 12 unified reviewer approval",
        },
      });
      assert.equal(decided.status, 200);
    }

    const createdVersion = await reqJson(adminBase, "/api/v1/admin/actions/version", {
      method: "POST",
      headers: {
        origin: adminOrigin,
        cookie: adminCookie,
        "idempotency-key": randomUUID(),
      },
      body: {
        app: "mini_program",
        version: "1.2.0",
        notes: "Phase 12 unified release",
        reason: "Phase 12 unified version registration",
      },
    });
    assert.equal(createdVersion.status, 200);
    await dualApprove("release", {
      id: createdVersion.body.data.id,
      reason: "Phase 12 unified release approval",
    });
    await dualApprove("minimum", {
      app: "mini_program",
      version: "1.2.0",
      reason: "Phase 12 unified minimum version check",
    });
    await dualApprove("flag", {
      app: "mini_program",
      key: "phase12.unified",
      env: "DEV",
      percentage: 0,
      whitelist: [sharedUserId],
      reason: "Phase 12 unified whitelist rollout check",
    });
    await dualApprove("maintenance", {
      app: "mini_program",
      env: "DEV",
      active: true,
      notice: "联合验收维护",
      reason: "Phase 12 unified maintenance check",
    });

    const oldRelease = await reqJson(
      userBase,
      "/api/v1/client/release-config?version=1.0.0",
      { headers: { authorization: `Bearer ${wxToken}` } },
    );
    assert.equal(oldRelease.status, 200);
    assert.equal(
      oldRelease.headers.get("cache-control"),
      "private, no-store",
    );
    assert.equal(oldRelease.body.data.app, "mini_program");
    assert.equal(oldRelease.body.data.minimumVersion, "1.2.0");
    assert.equal(oldRelease.body.data.upgradeRequired, true);
    assert.equal(oldRelease.body.data.features["phase12.unified"], true);
    assert.equal(oldRelease.body.data.maintenance.active, true);
    assert.equal(oldRelease.body.data.maintenance.notice, "联合验收维护");

    const newRelease = await reqJson(
      userBase,
      "/api/v1/client/release-config?version=1.2.0",
      { headers: { authorization: `Bearer ${wxToken}` } },
    );
    assert.equal(newRelease.status, 200);
    assert.equal(newRelease.body.data.upgradeRequired, false);

    // Default mode (RELEASE_ENFORCE_BUSINESS_REQUESTS unset) keeps business routes compatible without X-Client-Version
    const compatTodos = await reqJson(userBase, "/api/v1/client/todos", {
      headers: { authorization: `Bearer ${wxToken}` },
    });
    assert.equal(compatTodos.status, 200);

    // Opt-in enforcement mode (RELEASE_ENFORCE_BUSINESS_REQUESTS=1) enforces 400/426/503 and session_family boundaries
    process.env.RELEASE_ENFORCE_BUSINESS_REQUESTS = "1";

    // Lifecycle/public routes bypass the business guard
    const legalDuringMaint = await reqJson(
      userBase,
      "/api/v1/client/legal/current",
    );
    assert.equal(legalDuringMaint.status, 200);

    // Missing X-Client-Version returns 400 VALIDATION_ERROR even when ?version= query param is supplied
    const missingVersionHeader = await reqJson(
      userBase,
      "/api/v1/client/todos?version=1.2.0",
      { headers: { authorization: `Bearer ${wxToken}` } },
    );
    assert.equal(missingVersionHeader.status, 400);
    assert.equal(missingVersionHeader.body.error.code, "VALIDATION_ERROR");

    // Below minimum version returns 426 UPGRADE_REQUIRED
    const outdatedBiz = await reqJson(userBase, "/api/v1/client/todos", {
      headers: {
        authorization: `Bearer ${wxToken}`,
        "x-client-version": "1.0.0",
      },
    });
    assert.equal(outdatedBiz.status, 426);
    assert.equal(outdatedBiz.body.error.code, "UPGRADE_REQUIRED");

    // Active maintenance with default (unspecified) allowExistingSessions blocks writes with 503 MAINTENANCE and 0 DB mutations
    const todoCountBefore = Number(
      (await v3AdminConn.query("SELECT count(*)::int AS c FROM todos"))[0].c,
    );
    const blockedWrite = await reqJson(userBase, "/api/v1/client/todos", {
      method: "POST",
      headers: {
        authorization: `Bearer ${wxToken}`,
        "x-client-version": "1.2.0",
        "idempotency-key": randomUUID(),
      },
      body: { title: "维护期禁止写入", priority: "high" },
    });
    assert.equal(blockedWrite.status, 503);
    assert.equal(blockedWrite.body.error.code, "MAINTENANCE");
    assert.equal(
      Number((await v3AdminConn.query("SELECT count(*)::int AS c FROM todos"))[0].c),
      todoCountBefore,
    );

    // Create a post-maintenance session on the same user account
    const postMaintLogin = await reqJson(
      userBase,
      "/api/v1/client/auth/wechat/login",
      {
        method: "POST",
        headers: { "idempotency-key": randomUUID() },
        body: { code: "wx_code_post_maint", installation_id: randomUUID(), consent },
      },
    );
    assert.equal(postMaintLogin.status, 200);
    const postMaintToken = postMaintLogin.body.data.access_token;

    // Switch active maintenance to allowExistingSessions=true; original window start time is preserved
    await dualApprove("maintenance", {
      app: "mini_program",
      env: "DEV",
      active: true,
      notice: "联合验收维护-放行已有会话",
      allowExistingSessions: true,
      reason: "Phase 12 allow existing sessions while keeping start boundary",
    });

    // Pre-maintenance session family is allowed
    const allowedExisting = await reqJson(userBase, "/api/v1/client/todos", {
      headers: {
        authorization: `Bearer ${wxToken}`,
        "x-client-version": "1.2.0",
      },
    });
    assert.equal(allowedExisting.status, 200);

    // Pre-maintenance session family remains allowed after POST /auth/refresh; old token becomes 401
    const refreshed = await reqJson(userBase, "/api/v1/client/auth/refresh", {
      method: "POST",
      headers: { "idempotency-key": randomUUID() },
      body: { refresh_token: wxRefresh },
    });
    assert.equal(refreshed.status, 200);
    const wxTokenRefreshed = refreshed.body.data.access_token;
    const staleAfterRefresh = await reqJson(userBase, "/api/v1/client/todos", {
      headers: {
        authorization: `Bearer ${wxToken}`,
        "x-client-version": "1.2.0",
      },
    });
    assert.equal(staleAfterRefresh.status, 401);
    const allowedRefreshed = await reqJson(userBase, "/api/v1/client/todos", {
      headers: {
        authorization: `Bearer ${wxTokenRefreshed}`,
        "x-client-version": "1.2.0",
      },
    });
    assert.equal(allowedRefreshed.status, 200);

    // Post-maintenance session is still blocked despite notice/policy update
    const blockedPostMaint = await reqJson(userBase, "/api/v1/client/todos", {
      headers: {
        authorization: `Bearer ${postMaintToken}`,
        "x-client-version": "1.2.0",
      },
    });
    assert.equal(blockedPostMaint.status, 503);
    assert.equal(blockedPostMaint.body.error.code, "MAINTENANCE");

    // Close maintenance and reopen later: new start boundary now allows postMaintToken
    await dualApprove("maintenance", {
      app: "mini_program",
      env: "DEV",
      active: false,
      notice: "维护结束",
      reason: "Phase 12 close maintenance window",
    });
    await dualApprove("maintenance", {
      app: "mini_program",
      env: "DEV",
      active: true,
      notice: "二次维护",
      allowExistingSessions: true,
      reason: "Phase 12 reopen maintenance window",
    });
    const allowedAfterReopen = await reqJson(userBase, "/api/v1/client/todos", {
      headers: {
        authorization: `Bearer ${postMaintToken}`,
        "x-client-version": "1.2.0",
      },
    });
    assert.equal(allowedAfterReopen.status, 200);

    // Personal data export single-use owner delivery (migration 033)
    const exportReq = await reqJson(userBase, "/api/v1/client/privacy/requests", {
      method: "POST",
      headers: {
        authorization: `Bearer ${wxTokenRefreshed}`,
        "x-client-version": "1.2.0",
        "idempotency-key": randomUUID(),
      },
      body: { kind: "export" },
    });
    assert.equal(exportReq.status, 200);
    const exportReqId = exportReq.body.data.id;

    // Unapproved export request cannot issue grant
    const unapprovedGrant = await reqJson(
      userBase,
      `/api/v1/client/privacy/exports/${exportReqId}/grant`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${wxTokenRefreshed}`,
          "x-client-version": "1.2.0",
        },
      },
    );
    assert.equal(unapprovedGrant.status, 409);
    assert.equal(unapprovedGrant.body.error.code, "EXPORT_NOT_READY");

    // Record dual-person approval in V3 DB and mark privacy_requests approved
    await v3AdminConn.query(
      "INSERT INTO admin_permissions(permission) VALUES('privacy:export'),('privacy:export:approve') ON CONFLICT DO NOTHING",
    );
    const v3ReqAdmin = (
      await v3AdminConn.query(
        "INSERT INTO admin_users(name,email) VALUES('V3导出申请人',$1) RETURNING id",
        [randomUUID() + "@example.invalid"],
      )
    )[0].id;
    const v3RevAdmin = (
      await v3AdminConn.query(
        "INSERT INTO admin_users(name,email) VALUES('V3导出复核人',$1) RETURNING id",
        [randomUUID() + "@example.invalid"],
      )
    )[0].id;
    const v3AppId = (
      await v3AdminConn.query(
        `INSERT INTO admin_approval_requests(module,action,resource_id,requester_id,reason,permission,approve_permission,status,idempotency_key)
         VALUES('privacy','export',$1,$2,'unified personal export approval','privacy:export','privacy:export:approve','approved',$3) RETURNING id`,
        [exportReqId, v3ReqAdmin, randomUUID()],
      )
    )[0].id;
    await v3AdminConn.query(
      `INSERT INTO admin_approval_decisions(approval_id,requester_id,reviewer_id,decision,reason)
       VALUES($1,$2,$3,'approved','unified personal export review')`,
      [v3AppId, v3ReqAdmin, v3RevAdmin],
    );
    await v3AdminConn.query(
      "UPDATE privacy_requests SET status='approved' WHERE id=$1",
      [exportReqId],
    );

    const issuedGrant = await reqJson(
      userBase,
      `/api/v1/client/privacy/exports/${exportReqId}/grant`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${wxTokenRefreshed}`,
          "x-client-version": "1.2.0",
        },
      },
    );
    assert.equal(issuedGrant.status, 200);
    const exportToken = issuedGrant.body.data.token;
    assert.match(exportToken, /^[A-Za-z0-9_-]{43}$/);

    const zipRes = await fetch(
      `${userBase}/api/v1/client/privacy/exports/${exportReqId}/file`,
      {
        headers: {
          authorization: `Bearer ${wxTokenRefreshed}`,
          "x-client-version": "1.2.0",
          "x-export-token": exportToken,
        },
      },
    );
    assert.equal(zipRes.status, 200);
    assert.equal(zipRes.headers.get("content-type"), "application/zip");
    assert.equal(zipRes.headers.get("cache-control"), "no-store");
    const zipBytes = Buffer.from(await zipRes.arrayBuffer());
    assert.equal(zipBytes.subarray(0, 2).toString("utf8"), "PK");
    const personalData = JSON.parse(
      new AdmZip(zipBytes).readAsText("personal-data.json"),
    );
    assert.deepEqual(personalData.profile.qq_profile, qqProfileSample);
    assert.ok(personalData.profile.qq_profile_updated_at);
    assert.deepEqual(personalData.profile.wechat_profile, wechatProfileSample);
    assert.ok(personalData.profile.wechat_profile_updated_at);

    // Replaying consumed token must fail closed
    const replayZip = await reqJson(
      userBase,
      `/api/v1/client/privacy/exports/${exportReqId}/file`,
      {
        headers: {
          authorization: `Bearer ${wxTokenRefreshed}`,
          "x-client-version": "1.2.0",
          "x-export-token": exportToken,
        },
      },
    );
    assert.equal(replayZip.status, 409);

    // Deletion cooling-off withdrawal: active cooling window cancels cleanly, expired window rejects 409
    const createdDel = await reqJson(userBase, "/api/v1/client/privacy/requests", {
      method: "POST",
      headers: {
        authorization: `Bearer ${wxTokenRefreshed}`,
        "x-client-version": "1.2.0",
        "idempotency-key": randomUUID(),
      },
      body: { kind: "deletion" },
    });
    assert.equal(createdDel.status, 200);
    const delReqId = createdDel.body.data.id;
    await v3AdminConn.query(
      "UPDATE privacy_requests SET status='approved', cooling_until=clock_timestamp() + interval '15 days' WHERE id=$1",
      [delReqId],
    );
    const cancelledDel = await reqJson(
      userBase,
      `/api/v1/client/privacy/requests/${delReqId}/cancel`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${wxTokenRefreshed}`,
          "x-client-version": "1.2.0",
        },
      },
    );
    assert.equal(cancelledDel.status, 200);
    assert.equal(cancelledDel.body.data.status, "cancelled");
    const afterCancelRow = (
      await v3AdminConn.query(
        "SELECT status, cooling_until FROM privacy_requests WHERE id=$1",
        [delReqId],
      )
    )[0];
    assert.equal(afterCancelRow.status, "cancelled");
    assert.equal(afterCancelRow.cooling_until, null);
    const auditCancelCount = Number(
      (
        await v3AdminConn.query(
          "SELECT count(*)::int AS c FROM profile_audit_events WHERE user_id=$1 AND action='privacy.deletion.cancelled'",
          [sharedUserId],
        )
      )[0].c,
    );
    assert.ok(auditCancelCount >= 1);

    // Re-cancelling an already cancelled request must fail with 409 REQUEST_NOT_CANCELLABLE
    const recancel = await reqJson(
      userBase,
      `/api/v1/client/privacy/requests/${delReqId}/cancel`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${wxTokenRefreshed}`,
          "x-client-version": "1.2.0",
        },
      },
    );
    assert.equal(recancel.status, 409);
    assert.equal(recancel.body.error.code, "REQUEST_NOT_CANCELLABLE");

    // Expired cooling-off window must fail with 409 COOLING_EXPIRED
    const createdDel2 = await reqJson(userBase, "/api/v1/client/privacy/requests", {
      method: "POST",
      headers: {
        authorization: `Bearer ${wxTokenRefreshed}`,
        "x-client-version": "1.2.0",
        "idempotency-key": randomUUID(),
      },
      body: { kind: "deletion" },
    });
    assert.equal(createdDel2.status, 200);
    const delReq2Id = createdDel2.body.data.id;
    await v3AdminConn.query(
      "UPDATE privacy_requests SET status='approved', cooling_until=clock_timestamp() - interval '1 minute' WHERE id=$1",
      [delReq2Id],
    );
    const expiredCancel = await reqJson(
      userBase,
      `/api/v1/client/privacy/requests/${delReq2Id}/cancel`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${wxTokenRefreshed}`,
          "x-client-version": "1.2.0",
        },
      },
    );
    assert.equal(expiredCancel.status, 409);
    assert.equal(expiredCancel.body.error.code, "COOLING_EXPIRED");

    // Revoking read privilege must fail closed with 503 RELEASE_CONFIG_UNAVAILABLE
    await adminDb.query(
      "REVOKE SELECT ON public.platform_apps FROM cdq_v3_client_release",
    );
    const failedClosed = await reqJson(
      userBase,
      "/api/v1/client/release-config?version=1.2.0",
      { headers: { authorization: `Bearer ${wxTokenRefreshed}` } },
    );
    assert.equal(failedClosed.status, 503);
    assert.equal(failedClosed.body.error.code, "RELEASE_CONFIG_UNAVAILABLE");
    const failedClosedBiz = await reqJson(userBase, "/api/v1/client/todos", {
      headers: {
        authorization: `Bearer ${wxTokenRefreshed}`,
        "x-client-version": "1.2.0",
      },
    });
    assert.equal(failedClosedBiz.status, 503);
    assert.equal(failedClosedBiz.body.error.code, "RELEASE_CONFIG_UNAVAILABLE");

    // Restore release reader grant before testing 15-day cooling-off auto-anonymization
    await adminDb.query(
      "GRANT SELECT ON public.platform_apps TO cdq_v3_client_release",
    );
    const recordedIncome = await reqJson(
      userBase,
      "/api/v1/client/accounting/income",
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${wxTokenRefreshed}`,
          "x-client-version": "1.2.0",
          "idempotency-key": randomUUID(),
        },
        body: {
          amount: "88.00",
          currency: "CNY",
          title: "合规留存收入流水",
          category: "通告全款",
          occurred_on: "2026-12-15",
          method: "bank",
        },
      },
    );
    assert.equal(recordedIncome.status, 200);

    // 1. Trigger must still block deleting credentials on active accounts
    await assert.rejects(
      v3AdminConn.query(
        "DELETE FROM public.user_identity_credentials WHERE user_id=$1",
        [sharedUserId],
      ),
      /immutable credential/,
    );

    const deletionWorker = userApp.get(deletionMod.DeletionAnonymizationWorker);

    // 2. Unapproved expired deletion request must NOT be anonymized
    assert.deepEqual(await deletionWorker.processDueDeletions(), []);

    // 3. Seed PII profile extras + transient tokens + valid dual-approval (approved 16 days ago)
    const userBeforeAnon = (
      await v3AdminConn.query(
        "SELECT root_code FROM public.users WHERE id=$1",
        [sharedUserId],
      )
    )[0];
    const txCountBefore = Number(
      (
        await v3AdminConn.query(
          "SELECT count(*)::int AS c FROM public.transactions WHERE user_id=$1",
          [sharedUserId],
        )
      )[0].c,
    );
    const finAuditCountBefore = Number(
      (
        await v3AdminConn.query(
          "SELECT count(*)::int AS c FROM public.financial_audit_events WHERE user_id=$1",
          [sharedUserId],
        )
      )[0].c,
    );
    const consentCountBefore = Number(
      (
        await v3AdminConn.query(
          "SELECT count(*)::int AS c FROM public.user_legal_consents WHERE user_id=$1",
          [sharedUserId],
        )
      )[0].c,
    );
    await v3AdminConn.query(
      `INSERT INTO public.user_professional_profiles(user_id,roles,encrypted_contact)
       VALUES($1,ARRAY['actor']::text[],$2)
       ON CONFLICT(user_id) DO UPDATE SET roles=EXCLUDED.roles,encrypted_contact=EXCLUDED.encrypted_contact`,
      [sharedUserId, randomBytes(32)],
    );
    await v3AdminConn.query(
      `INSERT INTO public.user_body_profiles(user_id,encrypted_body)
       VALUES($1,$2)
       ON CONFLICT(user_id) DO UPDATE SET encrypted_body=EXCLUDED.encrypted_body`,
      [sharedUserId, randomBytes(32)],
    );
    await v3AdminConn.query(
      `INSERT INTO public.user_phone_verifications(user_id,phone_hash,code_hash,expires_at)
       VALUES($1,$2,$3,clock_timestamp()+interval '5 minutes')`,
      [sharedUserId, randomBytes(32), randomBytes(32)],
    );
    await v3AdminConn.query(
      `INSERT INTO public.admin_permissions(permission)
       VALUES('privacy:approve') ON CONFLICT DO NOTHING`,
    );
    const delAppId = (
      await v3AdminConn.query(
        `INSERT INTO public.admin_approval_requests(module,action,resource_id,requester_id,reason,permission,approve_permission,status,idempotency_key,created_at)
         VALUES('privacy','deletion',$1,$2,'15-day cooling-off deletion','privacy:approve','privacy:approve','approved',$3,clock_timestamp() - interval '16 days') RETURNING id`,
        [delReq2Id, v3ReqAdmin, randomUUID()],
      )
    )[0].id;
    await v3AdminConn.query(
      `INSERT INTO public.admin_approval_decisions(approval_id,requester_id,reviewer_id,decision,reason,created_at)
       VALUES($1,$2,$3,'approved','dual reviewed deletion',clock_timestamp() - interval '16 days')`,
      [delAppId, v3ReqAdmin, v3RevAdmin],
    );
    await v3AdminConn.query(
      "UPDATE public.users SET status='deleting' WHERE id=$1",
      [sharedUserId],
    );

    // Active cooling-off window (not yet due) must NOT be anonymized
    await v3AdminConn.query(
      "UPDATE public.privacy_requests SET status='approved', cooling_until=clock_timestamp() + interval '1 day' WHERE id=$1",
      [delReq2Id],
    );
    assert.deepEqual(await deletionWorker.processDueDeletions(), []);

    // 4. Advance cooling_until past 15-day (360h) mark and run automatic anonymization
    await v3AdminConn.query(
      "UPDATE public.privacy_requests SET cooling_until=clock_timestamp() - interval '1 minute' WHERE id=$1",
      [delReq2Id],
    );
    const anonymized = await deletionWorker.processDueDeletions();
    assert.equal(anonymized.length, 1);
    assert.equal(anonymized[0].requestId, delReq2Id);
    assert.equal(anonymized[0].userId, sharedUserId);
    assert.equal(anonymized[0].rootCode, userBeforeAnon.root_code);

    // Idempotent re-run processes nothing
    assert.deepEqual(await deletionWorker.processDueDeletions(), []);

    // Verify Root ID retained, status='deleted', code stays reserved
    const userAfterAnon = (
      await v3AdminConn.query(
        "SELECT root_code, status FROM public.users WHERE id=$1",
        [sharedUserId],
      )
    )[0];
    assert.equal(userAfterAnon.root_code, userBeforeAnon.root_code);
    assert.equal(userAfterAnon.status, "deleted");
    const reservedHit = await v3AdminConn.query(
      "SELECT code FROM public.reserved_codes WHERE code=$1",
      [userBeforeAnon.root_code],
    );
    assert.equal(reservedHit.length, 1);

    // Verify personal profile PII erased while non-PII shell row stays intact for financial views
    const profileAfterAnon = (
      await v3AdminConn.query(
        `SELECT nickname, full_name, stage_name, profession, avatar_url, avatar_source, avatar_updated_at, qq_profile, qq_profile_updated_at, wechat_profile, wechat_profile_updated_at, onboarding_completed_at, timezone, currency
         FROM public.user_profiles WHERE user_id=$1`,
        [sharedUserId],
      )
    )[0];
    assert.equal(profileAfterAnon.nickname, null);
    assert.equal(profileAfterAnon.full_name, null);
    assert.equal(profileAfterAnon.stage_name, null);
    assert.equal(profileAfterAnon.profession, null);
    assert.equal(profileAfterAnon.avatar_url, null);
    assert.equal(profileAfterAnon.avatar_source, null);
    assert.equal(profileAfterAnon.avatar_updated_at, null);
    assert.equal(profileAfterAnon.qq_profile, null);
    assert.equal(profileAfterAnon.qq_profile_updated_at, null);
    assert.equal(profileAfterAnon.wechat_profile, null);
    assert.equal(profileAfterAnon.wechat_profile_updated_at, null);
    assert.equal(profileAfterAnon.onboarding_completed_at, null);
    assert.equal(profileAfterAnon.timezone, "Asia/Shanghai");
    assert.equal(profileAfterAnon.currency, "CNY");

    for (const erasedTable of [
      "user_professional_profiles",
      "user_body_profiles",
      "user_privacy_preferences",
      "notification_preferences",
      "reminders",
      "user_identity_credentials",
      "user_sessions",
      "user_installations",
      "weapp_fetch_tokens",
      "wechat_qr_login_sessions",
      "social_oauth_tickets",
      "user_phone_verifications",
      "personal_export_grants",
    ]) {
      const remaining = Number(
        (
          await v3AdminConn.query(
            `SELECT count(*)::int AS c FROM public.${erasedTable} WHERE user_id=$1`,
            [sharedUserId],
          )
        )[0].c,
      );
      assert.equal(remaining, 0, `${erasedTable} should be erased for anonymized user`);
    }

    // Verify privacy request completed and cooling_until cleared
    const delReqAfter = (
      await v3AdminConn.query(
        "SELECT status, cooling_until FROM public.privacy_requests WHERE id=$1",
        [delReq2Id],
      )
    )[0];
    assert.equal(delReqAfter.status, "completed");
    assert.equal(delReqAfter.cooling_until, null);

    // Verify financial records and immutable audit logs are fully retained
    const txCountAfter = Number(
      (
        await v3AdminConn.query(
          "SELECT count(*)::int AS c FROM public.transactions WHERE user_id=$1",
          [sharedUserId],
        )
      )[0].c,
    );
    assert.equal(txCountAfter, txCountBefore);
    assert.ok(txCountAfter >= 1);
    const finAuditCountAfter = Number(
      (
        await v3AdminConn.query(
          "SELECT count(*)::int AS c FROM public.financial_audit_events WHERE user_id=$1",
          [sharedUserId],
        )
      )[0].c,
    );
    assert.equal(finAuditCountAfter, finAuditCountBefore);
    assert.ok(finAuditCountAfter >= 1);
    const consentCountAfter = Number(
      (
        await v3AdminConn.query(
          "SELECT count(*)::int AS c FROM public.user_legal_consents WHERE user_id=$1",
          [sharedUserId],
        )
      )[0].c,
    );
    assert.equal(consentCountAfter, consentCountBefore);
    const identityAnonEvents = Number(
      (
        await v3AdminConn.query(
          "SELECT count(*)::int AS c FROM public.user_identity_events WHERE user_id=$1 AND event_type='account_anonymized'",
          [sharedUserId],
        )
      )[0].c,
    );
    assert.equal(identityAnonEvents, 1);
    const profileAnonEvents = Number(
      (
        await v3AdminConn.query(
          "SELECT count(*)::int AS c FROM public.profile_audit_events WHERE user_id=$1 AND action='privacy.deletion.anonymized'",
          [sharedUserId],
        )
      )[0].c,
    );
    assert.equal(profileAnonEvents, 1);

    // Verify old bearer token is rejected
    const revokedMe = await reqJson(userBase, "/api/v1/client/auth/me", {
      headers: {
        authorization: `Bearer ${wxTokenRefreshed}`,
        "x-client-version": "1.2.0",
      },
    });
    assert.equal(revokedMe.status, 401);

    // Verify Admin V2 reads anonymized user cleanly with retained Root ID & audit trail
    const adminUserAfter = await reqJson(
      adminBase,
      `/api/v1/admin/users/${sharedUserId}`,
      { headers: { cookie: adminCookie } },
    );
    assert.equal(adminUserAfter.status, 200);
    assert.equal(adminUserAfter.body.data.rows[0]["Root ID"], userBeforeAnon.root_code);
    assert.equal(adminUserAfter.body.data.rows[0]["状态"], "deleted");
    assert.equal(adminUserAfter.body.data.rows[0]["姓名"], null);
    assert.equal(adminUserAfter.body.data.rows[0]["手机号"], null);
    assert.equal(adminUserAfter.body.data.rows[0]["已验证身份数"], 0);

    const adminAuditAfter = await reqJson(
      adminBase,
      `/api/v1/admin/users/${sharedUserId}?tab=9`,
      { headers: { cookie: adminCookie } },
    );
    assert.equal(adminAuditAfter.status, 200);
    const auditActions = adminAuditAfter.body.data.rows.map((r) => r["操作内容"]);
    assert.ok(auditActions.includes("account_anonymized"));
    assert.ok(auditActions.includes("privacy.deletion.anonymized"));

    const adminDelQueueAfter = await reqJson(
      adminBase,
      "/api/v1/admin/users/deletion-approvals",
      { headers: { cookie: adminCookie } },
    );
    assert.equal(adminDelQueueAfter.status, 200);
    const completedDelRow = adminDelQueueAfter.body.data.rows.find(
      (r) => r.id === delReq2Id,
    );
    assert.ok(completedDelRow);
    assert.equal(completedDelRow["状态"], "completed");
    assert.equal(completedDelRow["账户状态"], "deleted");

    const adminTxAfter = await reqJson(
      adminBase,
      "/api/v1/admin/finance/transactions",
      { headers: { cookie: adminCookie } },
    );
    assert.equal(adminTxAfter.status, 200);
    assert.ok(
      adminTxAfter.body.data.rows.some(
        (r) => r["用户"] === userBeforeAnon.root_code,
      ),
    );
  } finally {
    delete process.env.RELEASE_ENFORCE_BUSINESS_REQUESTS;
    delete process.env.SOCIAL_AUTH_INTERNAL_TOKEN;
    delete process.env.ADMIN_SOCIAL_AUTH_INTERNAL_URL;
    await userApp?.close();
    await adminApp?.close();
    if (v3FinanceWriter?.isInitialized) await v3FinanceWriter.destroy();
    if (v3SessionWriter?.isInitialized) await v3SessionWriter.destroy();
    if (v3Reader?.isInitialized) await v3Reader.destroy();
    if (v3AdminConn.isInitialized) await v3AdminConn.destroy();
    if (adminDb.isInitialized) await adminDb.destroy();
    await pg.stop();
  }
});
