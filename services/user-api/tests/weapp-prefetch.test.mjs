import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { cluster } from "../scripts/database.mjs";
import { createApp } from "../apps/api/dist/main.js";
import { WechatProvider } from "../apps/api/dist/wechat.js";
import { client } from "../packages/api-client/dist/client.js";

test("WeChat background fetch (pre/periodic) and workspace bootstrap isolate read tokens and revoke on logout", async () => {
  const server = await cluster();
  process.env.DATABASE_URL = server.url;
  process.env.IDENTITY_LOOKUP_KEY = randomBytes(32).toString("hex");
  process.env.IDENTITY_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  process.env.CONTACT_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  process.env.WECHAT_MINI_PROGRAM_APP_ID = "wx1234567890abcdef";
  process.env.WECHAT_MINI_PROGRAM_APP_SECRET = randomBytes(16).toString("hex");

  const db = new pg.Pool({ connectionString: server.url });
  let app;
  try {
    await db.query(
      `INSERT INTO legal_documents(kind,version,content,effective_at) VALUES
       ('terms','v1','test terms content',now()),('privacy','v1','test privacy content',now())`,
    );
    app = await createApp();
    app.get(WechatProvider).exchangeIdentity = async () => ({
      openid: "openid_weapp_prefetch_1",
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
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        return { status: res.status, body: await res.json() };
      },
      () => session?.access_token ?? null,
    );

    const docs = (await sdk.currentLegal()).data;
    const anonPreRes = await fetch(
      base + "/api/v1/client/weapp/prefetch?appid=wx1234567890abcdef",
    );
    assert.equal(anonPreRes.status, 200);
    const anonPre = await anonPreRes.json();
    assert.equal(anonPre.ok, true);
    assert.equal(anonPre.kind, "pre");
    assert.equal(anonPre.mode, "anonymous");
    assert.equal(anonPre.legal.terms.id, docs.terms.id);
    assert.equal(anonPre.workspace, null);

    const mismatchRes = await fetch(
      base + "/api/v1/client/weapp/periodic?appid=wx0000000000000000",
    );
    assert.equal(mismatchRes.status, 403);

    const installationId = randomUUID();
    session = (
      await sdk.login(
        {
          installation_id: installationId,
          code: randomUUID(),
          consent: { terms: docs.terms.id, privacy: docs.privacy.id, agreed: true },
        },
        randomUUID(),
      )
    ).data;

    await sdk.onboard(
      {
        nickname: "林测试",
        stage_name: "Lina",
        profession: "actor",
        currency: "CNY",
        timezone: "Asia/Shanghai",
      },
      randomUUID(),
    );

    await sdk.createTodo(
      {
        title: "冷启动预拉取待办",
        due_at: new Date().toISOString(),
      },
      randomUUID(),
    );

    const tokenRes = await fetch(base + "/api/v1/client/weapp/fetch-token", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + session.access_token,
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    assert.equal(tokenRes.status, 200);
    const fetchToken = (await tokenRes.json()).data.token;
    assert.match(fetchToken, /^[A-Za-z0-9_-]{32,128}$/);

    // Fetch token cannot authorize regular API endpoints.
    const unauthorizedMe = await fetch(base + "/api/v1/client/auth/me", {
      headers: { Authorization: "Bearer " + fetchToken },
    });
    assert.equal(unauthorizedMe.status, 401);

    const bootRes = await fetch(base + "/api/v1/client/workspace/bootstrap", {
      headers: { Authorization: "Bearer " + session.access_token },
    });
    assert.equal(bootRes.status, 200);
    const boot = (await bootRes.json()).data;
    assert.equal(boot.user.id, session.user.id);
    assert.equal(boot.profile.nickname, "林测试");
    assert.equal(boot.workspace.dates.length, 5);
    const todayTodos = boot.workspace.todos_by_date[boot.workspace.today] ?? [];
    assert.equal(todayTodos.some((item) => item.title === "冷启动预拉取待办"), true);

    for (const [kind, endpoint] of [
      ["pre", "/api/v1/client/weapp/prefetch"],
      ["periodic", "/api/v1/client/weapp/periodic"],
    ]) {
      const bgRes = await fetch(
        `${base}${endpoint}?appid=wx1234567890abcdef&token=${encodeURIComponent(fetchToken)}&timestamp=${Date.now()}`,
      );
      assert.equal(bgRes.status, 200);
      const text = await bgRes.text();
      assert.ok(Buffer.byteLength(text, "utf8") < 256 * 1024);
      const snap = JSON.parse(text);
      assert.equal(snap.ok, true);
      assert.equal(snap.kind, kind);
      assert.equal(snap.mode, "user");
      assert.equal(snap.user.id, session.user.id);
      assert.equal(snap.profile.nickname, "林测试");
      const preTodos = snap.workspace.todos_by_date[snap.workspace.today] ?? [];
      assert.equal(preTodos.some((item) => item.title === "冷启动预拉取待办"), true);
    }

    await sdk.logout(randomUUID());
    const afterLogoutRes = await fetch(
      `${base}/api/v1/client/weapp/prefetch?appid=wx1234567890abcdef&token=${encodeURIComponent(fetchToken)}`,
    );
    assert.equal(afterLogoutRes.status, 200);
    const afterLogout = await afterLogoutRes.json();
    assert.equal(afterLogout.mode, "anonymous");
    assert.equal(afterLogout.workspace, null);
  } finally {
    delete process.env.WECHAT_MINI_PROGRAM_APP_ID;
    delete process.env.WECHAT_MINI_PROGRAM_APP_SECRET;
    await app?.close();
    await db.end();
    await server.stop();
  }
});
