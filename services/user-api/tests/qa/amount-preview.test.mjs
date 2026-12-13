import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { before, after, test } from "node:test";
import pg from "pg";
import { cluster } from "../../scripts/database.mjs";

const route = "/api/v1/client/accounting/amount-preview";
const session = randomBytes(32).toString("base64url");
const suffix = () => randomBytes(4).toString("hex").toUpperCase();
let db, server, app, base, owner;
before(async () => {
  server = await cluster();
  process.env.DATABASE_URL = server.url;
  db = new pg.Client({ connectionString: server.url });
  await db.connect();
  owner = (await db.query("INSERT INTO users(root_code) VALUES($1) RETURNING id", [suffix()])).rows[0]
    .id;
  await db.query(
    "INSERT INTO user_profiles(user_id,nickname,onboarding_completed_at) VALUES($1,'now',now())",
    [owner],
  );
  await db.query(
    "INSERT INTO user_channel_accounts(user_id,channel,channel_account_code) VALUES($1,'wechat',$2)",
    [owner, "wx_" + suffix()],
  );
  await db.query(
    `WITH device AS (INSERT INTO user_installations(user_id,channel,device_hash) VALUES($1,'wechat',$2) RETURNING id)
 INSERT INTO user_sessions(user_id,installation_id,token_hash,expires_at) SELECT $1,id,$3,now()+interval '10 minutes' FROM device`,
    [owner, randomBytes(32), createHash("sha256").update(session).digest()],
  );
  const { createApp } = await import("../../apps/api/dist/main.js");
  app = await createApp();
  await app.listen(0, "127.0.0.1");
  base = await app.getUrl();
});
after(async () => {
  try {
    if (owner) {
      for (const table of [
        "transactions",
        "transaction_reversals",
        "payment_records",
        "financial_adjustments",
        "schedules",
        "schedule_pricing_items",
        "reconciliation_statements",
        "client_commands",
      ]) {
        assert.equal(
          (await db.query("SELECT FROM " + table + " LIMIT 1")).rowCount,
          0,
          "preview wrote to " + table,
        );
      }
    }
  } finally {
    try {
      await Promise.all([app?.close(), db?.end()]);
    } finally {
      await server?.stop();
    }
  }
});
async function preview(data, { status = 200, key = randomUUID(), auth = true, path = route } = {}) {
  const response = await fetch(base + path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(auth && { authorization: "Bearer " + session }),
      ...(key && { "idempotency-key": key }),
    },
    body: JSON.stringify(data),
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  const output = await response.json();
  assert.equal(response.status, status, path + " " + output.error?.code);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(output.request_id, response.headers.get("x-request-id"));
  assert.deepEqual(Object.keys(output).sort(), [response.ok ? "data" : "error", "request_id"]);
  return response.ok ? output.data : output.error.code;
}
const decimal = (cents) => String(cents / 100n) + "." + String(cents % 100n).padStart(2, "0");
async function exact(data, total, deposit) {
  const result = await preview(data);
  const whole = total !== 0n && (deposit * 100n) % total === 0n;
  assert.deepEqual(result, {
    currency: data.currency,
    total: decimal(total),
    deposit: decimal(deposit),
    balance: decimal(total - deposit),
    percent: whole ? String((deposit * 100n) / total) : null,
  });
}
test("access: owner session and UUID key are mandatory, response is not a payment record", async () => {
  const body = { currency: "CNY", total: "100.00", deposit: "25.00" };
  assert.equal(await preview(body, { auth: false, status: 401 }), "AUTH_REQUIRED");
  for (const key of [null, "not-a-uuid"])
    assert.equal(await preview(body, { key, status: 400 }), "VALIDATION_ERROR");
  const key = randomUUID();
  const attempts = await Promise.all([0, 1, 2].map(() => preview(body, { key })));
  for (const answer of attempts)
    assert.deepEqual(answer, {
      currency: "CNY",
      total: "100.00",
      deposit: "25.00",
      balance: "75.00",
      percent: "25",
    });
});

test("currency: no exchange or float rounding for integer, fractional and all four preview currencies", async () => {
  for (const currency of ["CNY", "USD", "HKD", "EUR"]) {
    await exact({ currency, total: "0" }, 0n, 0n);
    await exact({ currency, total: "5.2" }, 520n, 0n);
    await exact({ currency, total: "0.03", deposit: "0.01" }, 3n, 1n);
    await exact({ currency, total: "15", deposit: "15.00" }, 1500n, 1500n);
    await exact({ currency, total: "1.25", deposit: "0.05" }, 125n, 5n);
  }
});

test("percent: exact fractions work, fractions below a cent never silently round", async () => {
  await exact({ currency: "CNY", total: "0.10", percent: 30 }, 10n, 3n);
  await exact({ currency: "USD", total: "0.02", percent: 50 }, 2n, 1n);
  await exact({ currency: "HKD", total: "0.00", percent: 50 }, 0n, 0n);
  await exact(
    { currency: "EUR", total: "9999999999999999.90", percent: 30 },
    999999999999999990n,
    299999999999999997n,
  );
  for (const percent of [30, 50])
    await preview({ currency: "CNY", total: "0.01", percent }, { status: 400 });
});

test("increment: the three prototype amounts retain cents, apply once and respect the 16-digit whole-part bound", async () => {
  for (const increment of [1000, 5000, 10000]) {
    await exact(
      { currency: "CNY", total: "1.01", deposit: "0.10", increment },
      101n + BigInt(increment) * 100n,
      10n,
    );
    await exact(
      { currency: "EUR", total: "100.00", increment, percent: 50 },
      10000n + BigInt(increment) * 100n,
      5000n + BigInt(increment) * 50n,
    );
  }
  await exact(
    { currency: "CNY", total: "9999999999998999.99", increment: 1000 },
    999999999999999999n,
    0n,
  );
  await preview({ currency: "CNY", total: "9999999999999000.00", increment: 1000 }, { status: 400 });
  await exact(
    { currency: "USD", total: "9999999999999999.99", deposit: "9999999999999999.98" },
    999999999999999999n,
    999999999999999998n,
  );
});

test("validation: reject invalid decimal strings, forged results and mixed manual and percentage commands", async () => {
  const valid = { currency: "CNY", total: "100.00" };
  for (const patch of [
    { currency: "GBP" },
    { currency: "cny" },
    { total: "10000000000000000.00" },
    { total: "1.001" },
    { total: "-1.00" },
    { total: 100 },
    { total: "1e2" },
    { total: "NaN" },
    { total: "" },
    { deposit: 50 },
    { deposit: "-1.00" },
    { deposit: "100.01" },
    { deposit: "0.001" },
    { deposit: "1.00", percent: 30 },
    { deposit: "0.00", percent: 50 },
    { percent: 33 },
    { percent: "50" },
    { percent: 0 },
    { increment: 10 },
    { increment: "5000" },
    { balance: "0.00" },
    { user_id: owner },
  ])
    await preview({ ...valid, ...patch }, { status: 400 });
});

test("EUR preview never enables EUR income, expense or schedule creation", async () => {
  await exact({ currency: "EUR", total: "15.00", deposit: "4.50" }, 1500n, 450n);
  for (const kind of ["income", "expense"]) {
    await preview(
      {
        currency: "EUR",
        title: "now 仅试算",
        category: kind === "income" ? "肖像/版权费" : "交通差旅",
        method: "bank",
        amount: "15.00",
        occurred_on: "2025-03-01",
      },
      { path: "/api/v1/client/accounting/" + kind, status: 400 },
    );
  }
  await preview(
    {
      title: "now 仅试算",
      category: "直播",
      status: "confirmed",
      currency: "EUR",
      pricing: { mode: "hourly", unit_price: "15.00", quantity: "1" },
      start_at: "2025-03-01T10:00:00Z",
      end_at: "2025-03-01T11:00:00Z",
    },
    { path: "/api/v1/client/schedules", status: 400 },
  );
});

test("SDK: WeChat POST and OpenAPI path match, errors preserve their status and typed envelope", async () => {
  const { client, ApiError } = await import("../../packages/api-client/dist/client.js");
  const spec = JSON.parse(readFileSync("docs/api/client-openapi.json", "utf8")).paths;
  const sdk = client(
    async ({ method, path, headers, body }) => {
      assert.ok(spec[route]?.post);
      assert.equal(path, route);
      assert.equal(method, "POST");
      assert.ok(headers.Authorization === "Bearer " + session);
      assert.match(headers["Idempotency-Key"], /^[a-f\d-]{36}$/);
      const response = await fetch(base + path, {
        method,
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      });
      return { status: response.status, body: await response.json() };
    },
    () => session,
  );
  const data = await sdk.previewAmount({ currency: "EUR", total: "20", percent: 30 }, randomUUID());
  assert.deepEqual(data.data, {
    currency: "EUR",
    total: "20.00",
    deposit: "6.00",
    balance: "14.00",
    percent: "30",
  });
  await assert.rejects(
    sdk.previewAmount({ currency: "CNY", total: "0.01", percent: 30 }, randomUUID()),
    (error) => error instanceof ApiError && error.status === 400,
  );
});
