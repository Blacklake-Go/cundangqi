import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { before, after, test } from "node:test";
import pg from "pg";
import { cluster } from "../../scripts/database.mjs";

const monthly = "/accounting/monthly-report";
const category = "/accounting/category-stats";
const token = () => randomBytes(32).toString("base64url");
const suffix = () => randomBytes(4).toString("hex").toUpperCase();
let db, server, app, base, owner, other;
async function identity(nickname) {
  const bearer = token();
  const {
    rows: [{ id }],
  } = await db.query("INSERT INTO users(root_code) VALUES($1) RETURNING id", [suffix()]);
  await db.query(
    "INSERT INTO user_profiles(user_id,nickname,onboarding_completed_at) VALUES($1,$2,now())",
    [id, nickname],
  );
  await db.query(
    "INSERT INTO user_channel_accounts(user_id,channel,channel_account_code) VALUES ($1,'wechat',$2)",
    [id, "wx_" + suffix()],
  );
  await db.query(
    `WITH device AS (INSERT INTO user_installations(user_id,channel,device_hash) VALUES($1,'wechat',$2) RETURNING id)
  INSERT INTO user_sessions(user_id,installation_id,token_hash,expires_at) SELECT $1,id,$3,now()+interval '10 minutes' FROM device`,
    [id, randomBytes(32), createHash("sha256").update(bearer).digest()],
  );
  return { id, bearer };
}
async function send(path, body, actor = owner, expected = 200) {
  const response = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: {
      ...(actor && { Authorization: "Bearer " + actor.bearer }),
      ...(body && { "content-type": "application/json", "Idempotency-Key": randomUUID() }),
    },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  const result = await response.json();
  assert.equal(response.status, expected, path + " " + result.error?.code);
  assert.equal(response.headers.get("x-request-id"), result.request_id);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(Object.keys(result).sort(), [response.ok ? "data" : "error", "request_id"]);
  if (!response.ok) return result.error.code;
  if (path.startsWith(monthly) || path.startsWith(category)) {
    const events = await db.query(
      "SELECT action,user_id,entity_id FROM financial_audit_events WHERE request_id=$1",
      [result.request_id],
    );
    assert.deepEqual(events.rows, [{ user_id: actor.id, entity_id: actor.id, action: "finance.read" }]);
    const content = JSON.stringify(result.data);
    assert.ok(
      ![owner.id, other.id, "now 秘密备注", "root_code"].some((value) => content.includes(value)),
    );
  }
  return result.data;
}
const query = (endpoint, month, currency, actor = owner) =>
  send(endpoint + "?" + new URLSearchParams({ month, ...(currency && { currency }) }), undefined, actor);
const log = (
  kind,
  occurred_on,
  amount,
  currency = "CNY",
  part = kind === "income" ? "肖像/版权费" : "交通差旅",
) =>
  send("/accounting/" + kind, {
    title: "now 月报",
    category: part,
    amount,
    currency,
    occurred_on,
    method: "bank",
    notes: "now 秘密备注",
  });
before(async () => {
  server = await cluster();
  process.env.DATABASE_URL = server.url;
  db = new pg.Client({ connectionString: server.url });
  await db.connect();
  owner = await identity("now");
  other = await identity(null);
  const { createApp } = await import("../../apps/api/dist/main.js");
  app = await createApp();
  await app.listen(0, "127.0.0.1");
  base = (await app.getUrl()) + "/api/v1/client";
  for (const [day, amount] of [
    ["2024-08-31", "8888.88"],
    ["2024-09-01", "1000.00"],
    ["2024-10-31", "2000.00"],
    ["2024-12-31", "0.01"],
    ["2025-01-01", "4000.00"],
    ["2025-02-01", "700.00"],
    ["2025-02-28", "200.00"],
    ["2025-03-01", "9999.99"],
  ])
    await log("income", day, amount);
  await log("expense", "2024-11-15", "500.00");
  await log("income", "2025-02-15", "100.00", "CNY", "直播坑位/佣金");
  await log("income", "2024-12-31", "80.00", "USD");
  await log("income", "2025-02-18", "9.00", "USD");
  await log("expense", "2025-02-19", "10.00", "USD");
  await log("expense", "2025-02-09", "7.00", "HKD");
  await log("expense", "2025-02-01", "10.00");
  await log("expense", "2025-02-16", "20.00");
  await log("expense", "2025-02-28", "10.00", "CNY", "设备器材");
});
after(async () => {
  try {
    if (other)
      for (const table of [
        "transactions",
        "payment_records",
        "transaction_reversals",
        "client_commands",
        "schedules",
      ]) {
        assert.equal(
          (await db.query("SELECT 1 FROM " + table + " WHERE user_id<>$1", [owner.id])).rowCount,
          0,
        );
      }
  } finally {
    try {
      await Promise.all([app?.close(), db?.end()]);
    } finally {
      await server?.stop();
    }
  }
});

test("reports: reject malformed or ambiguous selectors, require a session, audit empty owner's reads", async () => {
  for (const endpoint of [monthly, category]) {
    assert.equal(await send(endpoint + "?month=2025-02", undefined, null, 401), "AUTH_REQUIRED");
    for (const suffix of [
      "",
      "?month=0000-01",
      "?month=2025-13",
      "?month=2025-2",
      "?month=2025-02-01",
      "?month=2025-02&currency=EUR",
      "?month=2025-02&month=2025-01",
      "?month=2025-02&user_id=" + owner.id,
      "?month=2025-02&timezone=UTC",
    ]) {
      assert.equal(await send(endpoint + suffix, undefined, owner, 400), "VALIDATION_ERROR");
    }
    const empty = await query(endpoint, "2025-02", undefined, other);
    assert.equal(empty.items.length, 0);
    assert.ok(
      empty.totals.every(
        (row) => row.amount === "0.00" || (row.income === "0.00" && row.expense === "0.00"),
      ),
    );
    assert.ok((empty.trend ?? []).every((row) => row.amount === "0.00"));
  }
});

test("monthly: six months in order across New Year, no expense or out-of-window month in cash trend", async () => {
  const report = await query(monthly, "2025-02", "CNY");
  assert.equal(report.month, "2025-02");
  assert.ok(report.trend.every((row) => row.currency === "CNY"));
  assert.deepEqual(
    report.trend.map((row) => row.month),
    ["2024-09", "2024-10", "2024-11", "2024-12", "2025-01", "2025-02"],
  );
  assert.deepEqual(
    report.trend.map((row) => row.amount),
    ["1000.00", "2000.00", "0.00", "0.01", "4000.00", "1000.00"],
  );
  assert.equal(report.totals.length, 1);
  const current = report.totals[0];
  assert.deepEqual(
    [
      current.currency,
      current.income,
      current.expense,
      current.net,
      current.income_count,
      current.expense_count,
    ],
    ["CNY", "1000.00", "40.00", "960.00", 3, 3],
  );
  const prior = await query(monthly, "2025-01", "CNY");
  assert.equal(prior.trend[0].month, "2024-08");
  assert.equal(prior.trend[0].amount, "8888.88");
  assert.equal(prior.trend.at(-1).month, "2025-01");
  assert.equal(prior.trend.at(-1).amount, "4000.00");
});

test("monthly: explicit empty currency receives six zero points; first supported year and final month remain bounded", async () => {
  assert.equal(
    await send(monthly + "?month=0001-05&currency=CNY", undefined, owner, 400),
    "INVALID_TIME_RANGE",
  );
  for (const [end, start] of [
    ["0001-06", "0001-01"],
    ["2023-11", "2023-06"],
    ["9999-12", "9999-07"],
  ]) {
    const { trend, items } = await query(monthly, end, "HKD");
    assert.equal(items.length, 0);
    assert.equal(trend.length, 6);
    assert.equal(trend[0].month, start);
    assert.equal(trend.at(-1).month, end);
    assert.ok(
      trend.every(
        (row) =>
          row.currency === "HKD" &&
          row.amount === "0.00" &&
          Number(row.percent) === 0 &&
          Number(row.thousands) === 0,
      ),
    );
  }
  const categories = await query(category, "2023-11", "HKD");
  assert.deepEqual(categories.items, []);
  assert.deepEqual(categories.totals, []);
});

test("monthly: independently normalized currencies, no currency conversion, full-month statement agreement", async () => {
  const report = await query(monthly, "2025-02");
  const totals = await send("/accounting/summary?from=2025-02-01&to=2025-02-28");
  assert.deepEqual(report.totals, totals.totals);
  const values = Object.fromEntries(
    report.totals.map((row) => [row.currency, [row.income, row.expense, row.net]]),
  );
  assert.deepEqual(values, {
    CNY: ["1000.00", "40.00", "960.00"],
    USD: ["9.00", "10.00", "-1.00"],
    HKD: ["0.00", "7.00", "-7.00"],
  });
  assert.equal(report.trend.length, 18);
  const points = (code) => report.trend.filter((item) => item.currency === code);
  assert.deepEqual(
    points("CNY").map((item) => Number(item.percent)),
    [25, 50, 0, 0, 100, 25],
  );
  assert.deepEqual(
    points("CNY").map((item) => item.thousands),
    ["1.0", "2.0", "0.0", "0.0", "4.0", "1.0"],
  );
  assert.deepEqual(
    points("USD").map((item) => Number(item.percent)),
    [0, 0, 0, 100, 0, 11.25],
  );
  assert.ok(points("HKD").every((row) => row.amount === "0.00" && Number(row.percent) === 0));
  const usd = await query(monthly, "2025-02", "USD");
  assert.deepEqual(usd.trend, points("USD"));
  assert.ok(
    usd.totals.every((row) => row.currency === "USD") &&
      usd.items.every((row) => row.currency === "USD"),
  );
});

test("categories: count rows and distinct categories separately, calculate percentages within currency and cash direction", async () => {
  const data = await query(category, "2025-02");
  const ledger = await send("/accounting/transactions?from=2025-02-01&to=2025-02-28");
  assert.equal(
    data.items.reduce((n, row) => n + row.count, 0),
    ledger.total,
  );
  assert.deepEqual(data.items, (await query(monthly, "2025-02")).items);
  const breakdown = Object.fromEntries(
    data.items.map((row) => [
      [row.currency, row.kind, row.category].join("/"),
      [row.amount, row.count, Number(row.percent)],
    ]),
  );
  assert.deepEqual(breakdown, {
    "CNY/income/肖像/版权费": ["900.00", 2, 90],
    "CNY/income/直播坑位/佣金": ["100.00", 1, 10],
    "CNY/expense/交通差旅": ["30.00", 2, 75],
    "CNY/expense/设备器材": ["10.00", 1, 25],
    "USD/income/肖像/版权费": ["9.00", 1, 100],
    "USD/expense/交通差旅": ["10.00", 1, 100],
    "HKD/expense/交通差旅": ["7.00", 1, 100],
  });
  const filtered = await query(category, "2025-02", "CNY");
  assert.deepEqual(
    filtered.items,
    data.items.filter((row) => row.currency === "CNY"),
  );
  assert.deepEqual(filtered.totals, [
    { currency: "CNY", kind: "expense", amount: "40.00", categories: 2 },
    { currency: "CNY", kind: "income", amount: "1000.00", categories: 2 },
  ]);
});

test("reports: original leap-day receipt appears once, reversal removes it from ledger totals and future six-month points", async () => {
  const { id } = await send("/schedules", {
    title: "now 原账期",
    category: "直播",
    status: "confirmed",
    currency: "USD",
    pricing: { mode: "per_event", unit_price: "100.00", quantity: "1" },
    start_at: "2024-02-29T16:30:00+08:00",
    end_at: "2024-02-29T18:00:00+08:00",
  });
  const { id: payment } = await send("/schedules/" + id + "/payments", {
    stage: "deposit",
    amount: "13.25",
    paid_on: "2024-02-29",
    currency: "USD",
    method: "wechat",
  });
  const feb = () => query(monthly, "2024-02", "USD");
  const may = () => query(monthly, "2024-05", "USD");
  const parts = () => query(category, "2024-02", "USD");
  const initial = await feb();
  const [a] = initial.totals;
  assert.deepEqual(
    [a.income, a.received, a.outstanding, a.quote],
    ["13.25", "13.25", "86.75", "100.00"],
  );
  assert.equal(initial.trend.at(-1).amount, "13.25");
  assert.equal((await may()).trend.find((row) => row.month === "2024-02").amount, "13.25");
  assert.deepEqual(
    (await parts()).items.map((row) => [row.amount, row.category, row.count]),
    [["13.25", "合作定金", 1]],
  );
  await send("/payments/" + payment + "/reverse", { reason: "now 误录" });
  const [b] = (await feb()).totals;
  assert.deepEqual([b.income, b.received, b.outstanding, b.quote], ["0.00", "0.00", "100.00", "100.00"]);
  assert.ok((await may()).trend.every((row) => row.amount === "0.00"));
  assert.deepEqual((await parts()).items, []);
});

test("monthly: local booking month follows account zone, income follows chosen civil day", async () => {
  const { id } = await send("/schedules", {
    title: "now 月界",
    category: "拍摄",
    status: "confirmed",
    currency: "HKD",
    pricing: { mode: "per_event", unit_price: "300.01", quantity: "1" },
    start_at: "2024-06-30T15:30:00Z",
    end_at: "2024-06-30T15:45:00Z",
  });
  await send("/schedules/" + id + "/payments", {
    stage: "other",
    amount: "50.01",
    paid_on: "2024-07-01",
    currency: "HKD",
    method: "alipay",
  });
  const read = async (month) => (await query(monthly, month, "HKD")).totals[0];
  const setZone = (zone) =>
    db.query("UPDATE user_profiles SET timezone=$1 WHERE user_id=$2", [zone, owner.id]);
  try {
    const june = await read("2024-06");
    assert.deepEqual([june.quote, june.income, june.outstanding], ["300.01", "0.00", "250.00"]);
    assert.equal((await read("2024-07")).income, "50.01");
    await setZone("Asia/Tokyo");
    const july = await read("2024-07");
    assert.deepEqual([july.quote, july.income, july.outstanding], ["300.01", "50.01", "250.00"]);
    assert.equal((await read("2024-06"))?.quote ?? "0.00", "0.00");
  } finally {
    await setZone("Asia/Shanghai");
  }
});

test("reports: compiled SDK path and query match OpenAPI and return actual owner HTTP data", async () => {
  const paths = JSON.parse(readFileSync("docs/api/client-openapi.json", "utf8")).paths;
  const { client, ApiError } = await import("../../packages/api-client/dist/client.js");
  const calls = [];
  const sdk = client(
    async ({ method, path, headers, body }) => {
      assert.equal(method, "GET");
      assert.equal(body, undefined);
      assert.ok(headers.Authorization === "Bearer " + owner.bearer);
      const route = path.split("?")[0];
      assert.ok(paths[route]?.get, "missing GET operation");
      calls.push(path);
      const response = await fetch(base + path.slice("/api/v1/client".length), {
        method,
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      });
      return { status: response.status, body: await response.json() };
    },
    () => owner.bearer,
  );
  const values = { month: "2025-02", currency: "USD" };
  assert.deepEqual(
    (await sdk.monthlyReport(values)).data,
    await query(monthly, values.month, values.currency),
  );
  assert.deepEqual(
    (await sdk.categoryStats(values)).data,
    await query(category, values.month, values.currency),
  );
  assert.deepEqual(calls, [
    "/api/v1/client/accounting/monthly-report?month=2025-02&currency=USD",
    "/api/v1/client/accounting/category-stats?month=2025-02&currency=USD",
  ]);
  await assert.rejects(
    sdk.categoryStats({ month: "2025-13" }),
    (error) => error instanceof ApiError && error.status === 400 && error.code === "VALIDATION_ERROR",
  );
});

test("reports: cancellation drops the planned quote but not the uncorrected cash receipt", async () => {
  const day = "2023-03-11";
  const { id } = await send("/schedules", {
    title: "now 取消后回款",
    category: "主持",
    status: "confirmed",
    currency: "CNY",
    pricing: { mode: "per_event", unit_price: "500.00", quantity: "1" },
    start_at: day + "T09:30:00+08:00",
    end_at: day + "T11:00:00+08:00",
  });
  const receipt = await send("/schedules/" + id + "/payments", {
    stage: "installment",
    amount: "15.60",
    paid_on: day,
    currency: "CNY",
    method: "bank",
  });
  await send("/schedules/" + id + "/cancel", {});
  const month = await query(monthly, "2023-03", "CNY");
  assert.deepEqual(
    [month.totals[0].quote, month.totals[0].income, month.totals[0].received, month.trend.at(-1).amount],
    ["0.00", "15.60", "15.60", "15.60"],
  );
  assert.equal((await query(category, "2023-03", "CNY")).items[0].amount, "15.60");
  await send("/payments/" + receipt.id + "/reverse", { reason: "now 取消后核销" });
  assert.deepEqual((await query(category, "2023-03", "CNY")).items, []);
  assert.equal((await query(monthly, "2023-03", "CNY")).trend.at(-1).amount, "0.00");
});

test("reports: multiple maximum cash entries retain all digits in the trend, category and net totals", async () => {
  const amount = "9999999999999999.99";
  const combined = "19999999999999999.98";
  for (const day of ["2023-01-01", "2023-01-31"]) await log("income", day, amount);
  const report = await query(monthly, "2023-01", "CNY");
  const groups = await query(category, "2023-01", "CNY");
  assert.equal(report.totals[0].income, combined);
  assert.equal(report.totals[0].net, combined);
  assert.equal(report.trend.at(-1).amount, combined);
  assert.equal(groups.items[0].count, 2);
  assert.equal(groups.items[0].amount, combined);
  assert.equal(groups.totals[0].amount, combined);
  assert.equal(Number(groups.items[0].percent), 100);
});

test("monthly: historical expense-only currency gets six zero-income months without a currency filter", async () => {
  await log("expense", "2020-12-31", "25.55", "HKD");
  await log("income", "2021-02-01", "3.00", "CNY");
  const series = (await query(monthly, "2021-02")).trend;
  const hkd = series.filter((point) => point.currency === "HKD");
  assert.equal(hkd.length, 6);
  assert.deepEqual(
    hkd.map((row) => row.month),
    ["2020-09", "2020-10", "2020-11", "2020-12", "2021-01", "2021-02"],
  );
  assert.ok(hkd.every((row) => row.amount === "0.00" && Number(row.percent) === 0));
  const expired = (await query(monthly, "2021-06")).trend;
  assert.equal(expired.filter((row) => row.currency === "HKD").length, 0);
});
