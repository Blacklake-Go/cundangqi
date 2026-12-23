import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import test from "node:test";
import { cluster } from "../scripts/database.mjs";
import { createApp } from "../apps/api/dist/main.js";
import { ReleaseConfigController } from "../apps/api/dist/release-config.js";

test("public app share cover endpoint projects configured URLs without requiring a session", async () => {
  const requestId = randomUUID();
  const calls = [];
  const releaseDb = {
    async query(sql, params) {
      calls.push({ sql, params });
      return [{
        friend_image_url: "https://cdn.example.com/friend.jpg",
        timeline_image_url: "https://cdn.example.com/moments.jpg",
        updated_at: "2026-12-19T10:30:00.000000Z",
      }];
    },
  };
  const response = { set: (value) => value };
  const controller = new ReleaseConfigController({}, releaseDb);
  const result = await controller.shareCovers({ request_id: requestId }, response);

  assert.deepEqual(calls.map(({ params }) => params), [[]]);
  assert.equal(calls[0].sql.includes("public.admin_app_share_covers"), true);
  assert.deepEqual(result, {
    request_id: requestId,
    data: {
      friend_image_url: "https://cdn.example.com/friend.jpg",
      timeline_image_url: "https://cdn.example.com/moments.jpg",
      updated_at: "2026-12-19T10:30:00.000000Z",
    },
  });
});

test("public app share cover endpoint returns nulls before configuration exists", async () => {
  const controller = new ReleaseConfigController({}, { query: async () => [] });
  const result = await controller.shareCovers({ request_id: randomUUID() }, { set: () => {} });
  assert.deepEqual(result.data, {
    friend_image_url: null,
    timeline_image_url: null,
    updated_at: null,
  });
});

test("share cover route is public but fails closed when the read-only Admin bridge is not configured", async () => {
  const db = await cluster();
  const previousDatabaseUrl = process.env.DATABASE_URL;
  const previousReleaseUrl = process.env.ADMIN_RELEASE_DATABASE_URL;
  process.env.DATABASE_URL = db.url;
  delete process.env.ADMIN_RELEASE_DATABASE_URL;
  let app;
  try {
    app = await createApp();
    await app.listen(0, "127.0.0.1");
    const response = await fetch((await app.getUrl()) + "/api/v1/client/app-share-covers");
    const body = await response.json();
    assert.equal(response.status, 503);
    assert.equal(body.error.code, "RELEASE_CONFIG_UNAVAILABLE");
  } finally {
    await app?.close();
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
    if (previousReleaseUrl === undefined) delete process.env.ADMIN_RELEASE_DATABASE_URL;
    else process.env.ADMIN_RELEASE_DATABASE_URL = previousReleaseUrl;
    await db.stop();
  }
});

test("mini program reads cover settings through the public route and the Admin read-only bridge", async () => {
  const userDb = await cluster();
  const adminDb = await cluster();
  const bridge = new pg.Pool({ connectionString: adminDb.url });
  const readerPassword = randomBytes(24).toString("hex");
  const readerUrl = new URL(adminDb.url);
  readerUrl.username = "cdq_v3_client_release";
  readerUrl.password = readerPassword;
  const previousDatabaseUrl = process.env.DATABASE_URL;
  const previousReleaseUrl = process.env.ADMIN_RELEASE_DATABASE_URL;
  process.env.DATABASE_URL = userDb.url;
  process.env.ADMIN_RELEASE_DATABASE_URL = readerUrl.toString();
  const reader = new pg.Pool({ connectionString: readerUrl.toString() });
  let app;
  try {
    await bridge.query(`CREATE TABLE public.admin_app_share_covers (
      id smallint PRIMARY KEY,friend_image_url text,timeline_image_url text,updated_at timestamptz
    )`);
    await bridge.query(
      `INSERT INTO public.admin_app_share_covers VALUES
       (1,'https://cdn.example.com/friend.jpg','https://cdn.example.com/moments.jpg','2026-12-19T10:30:00Z')`,
    );
    await bridge.query(`CREATE ROLE cdq_v3_client_release LOGIN PASSWORD '${readerPassword}'`);
    await bridge.query('GRANT CONNECT ON DATABASE postgres TO cdq_v3_client_release');
    await bridge.query('GRANT USAGE ON SCHEMA public TO cdq_v3_client_release');
    await bridge.query(`GRANT SELECT (id,friend_image_url,timeline_image_url,updated_at)
      ON public.admin_app_share_covers TO cdq_v3_client_release`);
    const [scope] = (await bridge.query(`SELECT
      has_table_privilege('cdq_v3_client_release','public.admin_app_share_covers','INSERT')
      OR has_table_privilege('cdq_v3_client_release','public.admin_app_share_covers','UPDATE')
      OR has_table_privilege('cdq_v3_client_release','public.admin_app_share_covers','DELETE') AS can_write`)).rows;
    assert.equal(scope.can_write, false);
    const direct = await reader.query(
      `SELECT friend_image_url,timeline_image_url,updated_at
       FROM public.admin_app_share_covers WHERE id=1`,
    );
    assert.equal(direct.rowCount, 1);
    app = await createApp();
    await app.listen(0, "127.0.0.1");
    const response = await fetch((await app.getUrl()) + "/api/v1/client/app-share-covers");
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.request_id, response.headers.get("x-request-id"));
    assert.deepEqual(body.data, {
      friend_image_url: "https://cdn.example.com/friend.jpg",
      timeline_image_url: "https://cdn.example.com/moments.jpg",
      updated_at: "2026-12-19T10:30:00.000000Z",
    });
  } finally {
    await app?.close();
    await reader.end();
    await bridge.end();
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
    if (previousReleaseUrl === undefined) delete process.env.ADMIN_RELEASE_DATABASE_URL;
    else process.env.ADMIN_RELEASE_DATABASE_URL = previousReleaseUrl;
    await userDb.stop();
    await adminDb.stop();
  }
});
