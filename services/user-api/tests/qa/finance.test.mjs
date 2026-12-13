import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { before, beforeEach, afterEach, after, test } from "node:test";
import pg from "pg";
import { cluster } from "../../scripts/database.mjs";

let db, server, app, origin, now, other;
const randomCode = () => randomBytes(4).toString("hex").toUpperCase();
async function account(nickname) {
  const {
    rows: [{ id }],
  } = await db.query("INSERT INTO users(root_code) VALUES($1) RETURNING id", [randomCode()]);
  await db.query(
    "INSERT INTO user_profiles(user_id,nickname,onboarding_completed_at,timezone) VALUES($1,$2,now(),'Asia/Shanghai')",
    [id, nickname],
  );
  await db.query(
    "INSERT INTO user_channel_accounts(user_id,channel,channel_account_code) VALUES($1,'wechat',$2)",
    [id, "wx_" + randomCode()],
  );
  const token = randomBytes(32).toString("base64url");
  await db.query(
    `WITH install AS (INSERT INTO user_installations(user_id,channel,device_hash) VALUES($1,'wechat',$2) RETURNING id)
 INSERT INTO user_sessions(user_id,installation_id,token_hash,expires_at)
 SELECT $1,id,$3,now()+interval '10 minutes' FROM install`,
    [id, randomBytes(32), createHash("sha256").update(token).digest()],
  );
  return { id, token };
}
before(async () => {
  server = await cluster();
  process.env.DATABASE_URL = server.url;
  db = new pg.Client({ connectionString: server.url });
  await db.connect();
  now = await account("now");
  other = await account(null);
});
beforeEach(async () => {
  const { createApp } = await import("../../apps/api/dist/main.js");
  app = await createApp();
  await app.listen(0, "127.0.0.1");
  origin = (await app.getUrl()) + "/api/v1/client";
});
afterEach(async () => {
  await app?.close();
});
after(async () => {
  try {
    if (other) {
      const leaked = await db.query(
        "SELECT FROM financial_audit_events WHERE user_id<>$1 AND (action<>'finance.read' OR entity_id<>user_id)",
        [now.id],
      );
      assert.equal(leaked.rowCount, 0, "unauthorized financial action for other identity");
      for (const table of [
        "schedules",
        "payment_records",
        "transactions",
        "transaction_reversals",
        "financial_adjustments",
        "accounting_categories",
        "client_commands",
      ]) {
        const rows = await db.query("SELECT FROM " + table + " WHERE user_id<>$1 LIMIT 1", [now.id]);
        assert.equal(rows.rowCount, 0, "unexpected non-now financial data in " + table);
      }
    }
  } finally {
    try {
      await db?.end();
    } finally {
      await server?.stop();
    }
  }
});

async function send(
  path,
  body,
  { actor = now, status = 200, key = randomUUID(), method = body ? "POST" : "GET" } = {},
) {
  const response = await fetch(origin + path, {
    method,
    headers: {
      ...(actor && { authorization: "Bearer " + actor.token }),
      ...(body && { "content-type": "application/json" }),
      ...(method !== "GET" && key && { "idempotency-key": key }),
    },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  const json = await response.json();
  assert.ok(
    [status].flat().includes(response.status),
    method + " " + path + " returned " + response.status + " " + json.error?.code,
  );
  assert.ok(json.request_id && response.headers.get("x-request-id") === json.request_id);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(Object.keys(json).sort(), [response.ok ? "data" : "error", "request_id"]);
  assert.ok(!JSON.stringify(json).includes(other.id) && !JSON.stringify(json).includes(now.id));
  if (!response.ok) {
    assert.deepEqual(Object.keys(json.error).sort(), ["code", "message"]);
    assert.ok(!/postgres|sqlstate|token_hash|stack/i.test(json.error.message));
    return json.error.code;
  }
  return json.data;
}
const perEvent = (unit_price) => ({ mode: "per_event", quantity: "1", unit_price });
const booking = (day, price = "100.00", currency = "CNY", extra = {}) =>
  send("/schedules", {
    title: "now 记账 " + day,
    category: "直播",
    status: "confirmed",
    currency,
    start_at: day + "T10:00:00+08:00",
    end_at: day + "T12:00:00+08:00",
    pricing: price === null ? null : perEvent(price),
    ...extra,
  });
const route = (id) => "/schedules/" + id + "/payments";
const settlement = (id, options) => send("/schedules/" + id + "/settlement", undefined, options);
const pay = (id, amount, options, extra = {}) =>
  send(
    route(id),
    {
      stage: "deposit",
      amount,
      currency: "CNY",
      paid_on: "2024-02-29",
      method: "bank",
      notes: "now 到账",
      ...extra,
    },
    options,
  );
const undo = (id, options, reason = "now 原记录有误") =>
  send("/payments/" + id + "/reverse", { reason }, options);
const summary = async (from, to = from, options) =>
  (await send("/accounting/summary?from=" + from + "&to=" + to, undefined, options)).totals;
const book = (kind, amount, date, extra = {}, options) =>
  send(
    "/accounting/" + kind,
    {
      title: "now " + kind,
      category: kind === "income" ? "肖像/版权费" : "妆造服装",
      amount,
      currency: "CNY",
      occurred_on: date,
      method: kind === "income" ? "agency" : "credit_card",
      ...extra,
    },
    options,
  );
async function balance(id, receivable, received, outstanding, adjustment = "0.00") {
  const state = await settlement(id);
  assert.deepEqual(
    [state.receivable, state.received, state.outstanding, state.approved_adjustment],
    [receivable, received, outstanding, adjustment],
  );
}

test("payment: planned instalments do not count as receipts; all four prototype stages and methods settle cent by cent", async () => {
  const { id } = await booking("2024-01-02", "123.46", "CNY", { deposit: "30.00", balance: "93.46" });
  await balance(id, "123.46", "0.00", "123.46");
  for (const [stage, method, amount, received, left] of [
    ["deposit", "bank", "30.00", "30.00", "93.46"],
    ["installment", "wechat", "25.05", "55.05", "68.41"],
    ["other", "platform", "0.01", "55.06", "68.40"],
    ["final", "alipay", "68.40", "123.46", "0.00"],
  ]) {
    const saved = await pay(id, amount, {}, { stage, method });
    assert.ok(saved.id);
    const receipt = await send("/payments/" + saved.id);
    assert.equal(receipt.id, saved.id);
    assert.equal(receipt.amount, amount);
    assert.equal(receipt.stage, stage);
    assert.equal(receipt.method, method);
    await balance(id, "123.46", received, left);
  }
  assert.equal(await pay(id, "0.01", { status: [400, 409] }), "PAYMENT_EXCEEDS_RECEIVABLE");
  await balance(id, "123.46", "123.46", "0.00");
});

test("payment: strict decimal inputs, missing write key, currency mismatch, forged IDs and unpriced bookings fail closed", async () => {
  const { id } = await booking("2024-01-03");
  await pay(id, "1.00", { actor: null, status: 401 });
  await pay(id, "1.00", { key: null, status: 400 });
  for (const amount of ["-1", "0.00", 0.01, "1e2", "NaN", "01.00", "1.001", "99999999999999999.00"]) {
    await pay(id, amount, { status: 400 });
  }
  for (const patch of [
    { paid_on: "0000-01-01" },
    { paid_on: "2023-02-29" },
    { user_id: other.id },
    { schedule_id: randomUUID() },
    { method: "unknown" },
    { received: "0.01" },
    { stage: "other", amount: "0" },
  ]) {
    await pay(id, "1.00", { status: 400 }, patch);
  }
  await pay(id, "1.00", { status: [400, 409] }, { currency: "USD" });
  await balance(id, "100.00", "0.00", "100.00");
  const unpriced = await booking("2024-01-04", null);
  await balance(unpriced.id, null, "0.00", null);
  await pay(unpriced.id, "1.00", { status: [400, 409] });
  await balance(unpriced.id, null, "0.00", null);
});

test("payment: owner-scoped idempotency and concurrent replays, no foreign record or audit disclosure", async () => {
  const { id } = await booking("2024-01-05");
  const key = randomUUID();
  const responses = await Promise.all(Array.from({ length: 5 }, () => pay(id, "50.00", { key })));
  const pid = responses[0].id;
  assert.ok(pid && responses.every((row) => row.id === pid));
  assert.equal(await pay(id, "49.99", { key, status: 409 }), "IDEMPOTENCY_REPLAY");
  const foreign = { actor: other, status: 404 };
  await send(route(id), undefined, foreign);
  await pay(id, "50.00", { ...foreign, key });
  await send("/payments/" + pid, undefined, foreign);
  await undo(pid, foreign);
  await settlement(id, foreign);
  await balance(id, "100.00", "50.00", "50.00");
});

test("payment: concurrent claims with different keys never exceed the receivable", async () => {
  const { id } = await booking("2024-01-06");
  const results = await Promise.all([0, 1, 2].map(() => pay(id, "60.01", { status: [200, 400, 409] })));
  assert.equal(results.filter((r) => r.id).length, 1);
  assert.equal(results.filter((r) => r === "PAYMENT_EXCEEDS_RECEIVABLE").length, 2);
  await balance(id, "100.00", "60.01", "39.99");
});

test("payment: quoted value cannot be reduced below receipts or moved to another currency while receipts exist", async () => {
  const { id } = await booking("2024-01-07");
  await pay(id, "80.00");
  for (const patch of [{ pricing: perEvent("79.99") }, { pricing: null }, { currency: "USD" }]) {
    await send("/schedules/" + id + "/update", patch, { status: [400, 409] });
  }
  await balance(id, "100.00", "80.00", "20.00");
});

test("payment: exact maximum NUMERIC amount, currency and one cent boundary survive round trip", async () => {
  const { id } = await booking("2024-01-08", "9999999999999999.99", "USD");
  await pay(id, "9999999999999999.98", {}, { currency: "USD" });
  await balance(id, "9999999999999999.99", "9999999999999999.98", "0.01");
  await pay(id, "0.01", {}, { currency: "USD", stage: "final" });
  await balance(id, "9999999999999999.99", "9999999999999999.99", "0.00");
});

test("reversal: require a reason, never deduct twice and preserve original receipt details", async () => {
  const { id } = await booking("2024-01-09");
  const receipt = await pay(id, "15.35");
  const detail = "/payments/" + receipt.id;
  await undo(receipt.id, { status: 400 }, " ");
  await balance(id, "100.00", "15.35", "84.65");
  const outcomes = await Promise.all([0, 1].map(() => undo(receipt.id, { status: [200, 409] })));
  assert.equal(outcomes.filter((item) => typeof item === "object").length, 1);
  const original = await send(detail);
  assert.equal(original.amount, "15.35");
  assert.equal(original.id, receipt.id);
  await balance(id, "100.00", "0.00", "100.00");
  await pay(id, "100.00", {}, { stage: "final" });
  await balance(id, "100.00", "100.00", "0.00");
});

test("ledger: associated income creates one payment, ties to original accounting day and cannot bypass over-receipt guard", async () => {
  const day = "2024-04-20";
  const { id } = await booking(day);
  const key = randomUUID();
  const body = { schedule_id: id, category: "合作定金", method: "wechat" };
  const income = await book("income", "33.33", day, body, { key });
  assert.ok(income.id && income.payment_id);
  assert.equal((await book("income", "33.33", day, body, { key })).id, income.id);
  const payment = await send("/payments/" + income.payment_id);
  assert.equal(payment.stage, "deposit");
  await balance(id, "100.00", "33.33", "66.67");
  await book("income", "66.68", day, { ...body, category: "尾款结算" }, { status: [400, 409] });
  const [row] = await summary(day);
  assert.deepEqual(
    [row.currency, row.income, row.expense, row.net, row.quote, row.received, row.outstanding],
    ["CNY", "33.33", "0.00", "33.33", "100.00", "33.33", "66.67"],
  );
  await undo(payment.id);
  const [after] = await summary(day);
  assert.deepEqual([after.income, after.received, after.outstanding], ["0.00", "0.00", "100.00"]);
});

test("ledger: standalone income and expense stay independent of schedule receipts, currencies and date boundaries remain separate", async () => {
  const from = "2024-05-31",
    to = "2024-06-01";
  await book("income", "88.00", "2024-05-30");
  await book("expense", "1.00", "2024-06-02");
  const income = await book("income", "10.10", from);
  assert.equal(income.payment_id, null);
  await book("expense", "0.01", from);
  await book("income", "1.00", to, { currency: "HKD", category: "直播坑位/佣金" });
  await book("expense", "4.55", to, { currency: "USD", category: "交通差旅", method: "alipay" });
  const totals = await summary(from, to);
  assert.equal(totals.length, 3);
  const map = Object.fromEntries(
    totals.map((row) => [row.currency, [row.income, row.expense, row.net, row.received]]),
  );
  assert.deepEqual(map, {
    CNY: ["10.10", "0.01", "10.09", "0.00"],
    HKD: ["1.00", "0.00", "1.00", "0.00"],
    USD: ["0.00", "4.55", "-4.55", "0.00"],
  });
  assert.ok(
    (await summary(from, to, { actor: other })).every(
      (row) => row.income === "0.00" && row.expense === "0.00" && row.received === "0.00",
    ),
  );
});

test("payment: racing a price reduction against collection admits no invalid serial outcome", async () => {
  const { id } = await booking("2024-01-10");
  const [payment, edit] = await Promise.all([
    pay(id, "80.00", { status: [200, 400, 409] }),
    send("/schedules/" + id + "/update", { pricing: perEvent("20.00") }, { status: [200, 400, 409] }),
  ]);
  assert.equal([payment, edit].filter((result) => typeof result === "object").length, 1);
  if (payment.id) await balance(id, "100.00", "80.00", "20.00");
  else await balance(id, "20.00", "0.00", "20.00");
});

test("payment: linked income and direct collection share the same remaining balance", async () => {
  const day = "2024-07-08";
  const { id } = await booking(day);
  const [direct, linked] = await Promise.all([
    pay(id, "70.00", { status: [200, 400, 409] }, { paid_on: day }),
    book(
      "income",
      "70.00",
      day,
      { schedule_id: id, method: "wechat", category: "合作定金" },
      { status: [200, 400, 409] },
    ),
  ]);
  assert.equal([direct, linked].filter((row) => row.id).length, 1);
  assert.ok([direct, linked].includes("PAYMENT_EXCEEDS_RECEIVABLE"));
  await balance(id, "100.00", "70.00", "30.00");
  const [row] = await summary(day);
  assert.equal(row.income, "70.00");
  assert.equal(row.net, "70.00");
});

test("ledger: valid category and method pairs, no unauthenticated or malformed writes, failed requests leave no cash movement", async () => {
  const day = "2024-08-08";
  for (const kind of ["income", "expense"]) {
    await book(kind, "1.00", day, {}, { actor: null, status: 401 });
    await book(kind, "1.00", day, {}, { status: 400, key: null });
    for (const amount of ["0", "-0.01", "1.001", 1.23, "1e3"]) {
      await book(kind, amount, day, {}, { status: 400 });
    }
    const wrong = kind === "income" ? "credit_card" : "agency";
    await book(kind, "1.00", day, { method: wrong }, { status: 400 });
    await book(kind, "1.00", day, { user_id: other.id }, { status: 400 });
    await book(kind, "1.00", "2023-02-29", {}, { status: 400 });
    await book(kind, "1.00", day, { schedule_id: randomUUID() }, { status: 404 });
  }
  const empty = await summary(day);
  assert.ok(empty.every((row) => row.income === "0.00" && row.expense === "0.00" && row.net === "0.00"));
  const key = randomUUID();
  const rows = await Promise.all(
    Array.from({ length: 3 }, () =>
      book("expense", "3.04", day, { category: "助理/团队分成" }, { key }),
    ),
  );
  assert.equal(new Set(rows.map((row) => row.id)).size, 1);
  assert.equal(await book("income", "3.04", day, {}, { key, status: 409 }), "IDEMPOTENCY_REPLAY");
  const [row] = await summary(day);
  assert.equal(row.expense, "3.04");
  assert.equal(row.net, "-3.04");
});

test("summary: account-local schedule day and civil receipt date never collapse adjacent periods", async () => {
  const start_at = "2024-09-30T15:20:00Z",
    end_at = "2024-09-30T15:40:00Z";
  const { id } = await booking("2024-09-30", "22.35", "CNY", { start_at, end_at });
  await pay(id, "1.23", {}, { paid_on: "2024-10-01" });
  const zone = (timezone) =>
    db.query("UPDATE user_profiles SET timezone=$1 WHERE user_id=$2", [timezone, now.id]);
  try {
    await zone("Asia/Shanghai");
    const [oldDay] = await summary("2024-09-30");
    assert.equal(oldDay.quote, "22.35");
    assert.equal(oldDay.income, "0.00");
    assert.equal((await summary("2024-10-01"))[0].income, "1.23");
    await zone("Asia/Tokyo");
    assert.ok(
      (await summary("2024-09-30")).every((row) => row.quote === "0.00" && row.income === "0.00"),
    );
    const [newDay] = await summary("2024-10-01");
    assert.equal(newDay.quote, "22.35");
    assert.equal(newDay.income, "1.23");
  } finally {
    await zone("Asia/Shanghai");
  }
});

test("cancellation: existing receipts remain traceable while both income entry points stop collection", async () => {
  const day = "2024-11-01";
  const { id } = await booking(day);
  const receipt = await pay(id, "40.00", {}, { paid_on: day });
  await send("/schedules/" + id + "/cancel", {});
  await pay(id, "1.00", { status: 409 }, { paid_on: day });
  await book("income", "1.00", day, { category: "合作定金", schedule_id: id }, { status: 409 });
  assert.equal((await send("/payments/" + receipt.id)).amount, "40.00");
  assert.equal((await summary(day))[0].income, "40.00");
});

test("ledger: linking an expense never counts as collection or changes outstanding", async () => {
  const day = "2024-11-02";
  const { id } = await booking(day);
  const entry = await book("expense", "8.05", day, {
    category: "交通差旅",
    schedule_id: id,
    method: "bank",
  });
  assert.equal(entry.payment_id, null);
  await balance(id, "100.00", "0.00", "100.00");
  const [row] = await summary(day);
  assert.deepEqual(
    [row.income, row.expense, row.net, row.outstanding],
    ["0.00", "8.05", "-8.05", "100.00"],
  );
});

test("reversal: same-key retry produces exactly one correction and reopens the original accounting period", async () => {
  const day = "2024-11-03";
  const { id } = await booking(day, "52.10");
  const receipt = await pay(id, "52.10", {}, { stage: "final", paid_on: day });
  const key = randomUUID();
  const [one, two] = await Promise.all([undo(receipt.id, { key }), undo(receipt.id, { key })]);
  assert.deepEqual(one, two);
  assert.equal(await undo(receipt.id, { key, status: 409 }, "now 修改理由"), "IDEMPOTENCY_REPLAY");
  await balance(id, "52.10", "0.00", "52.10");
  assert.equal((await summary(day))[0].income, "0.00");
});

const ledgerPath = (from, to = from, filters = {}) =>
  "/accounting/transactions?" + new URLSearchParams({ from, to, ...filters });
test("ledger: authenticated filtered pagination keeps the same all-page totals, reversal remains inspectable", async () => {
  const day = "2024-12-04";
  const { id } = await booking(day);
  const first = await pay(id, "20.00", {}, { paid_on: day });
  const second = await pay(id, "7.80", {}, { paid_on: day, stage: "installment" });
  const expense = await book("expense", "0.30", day, {
    category: "交通差旅",
    schedule_id: id,
    method: "wechat",
  });
  await book("income", "1.50", day, { category: "直播坑位/佣金" });
  const filter = async (filters) => send(ledgerPath(day, day, filters));
  const page = await filter({ page_size: 1 });
  const far = await filter({ page: 18, page_size: 1 });
  assert.equal(page.total, 4);
  assert.equal(page.items.length, 1);
  assert.equal(far.total, 4);
  assert.deepEqual(far.items, []);
  assert.deepEqual(far.totals, page.totals);
  assert.deepEqual(
    [page.totals[0].income, page.totals[0].expense, page.totals[0].net, page.totals[0].received],
    ["29.30", "0.30", "29.00", "27.80"],
  );
  const expenseOnly = await filter({
    category: "交通差旅",
    kind: "expense",
    currency: "CNY",
    schedule_id: id,
  });
  assert.deepEqual(
    expenseOnly.items.map((x) => x.id),
    [expense.id],
  );
  const selected = await filter({ kind: "income", schedule_id: id });
  assert.deepEqual(selected.items.map((row) => row.payment_id).sort(), [first.id, second.id].sort());
  assert.deepEqual((await send(route(id))).map((row) => row.id).sort(), [first.id, second.id].sort());
  await undo(first.id);
  const corrected = await filter({ schedule_id: id });
  assert.equal(corrected.total, 3);
  const original = corrected.items.find((row) => row.payment_id === first.id);
  assert.ok(original.reversed_at && original.reversal_reason);
  assert.equal(original.amount, "20.00");
  const [totals] = corrected.totals;
  assert.deepEqual(
    [totals.income_count, totals.income, totals.expense, totals.net],
    [1, "7.80", "0.30", "7.50"],
  );
  const hidden = await send(ledgerPath(day), undefined, { actor: other });
  assert.deepEqual([hidden.total, hidden.items, hidden.totals], [0, [], []]);
  const hiddenSummary = await send("/accounting/summary?from=" + day + "&to=" + day, undefined, {
    actor: other,
  });
  assert.deepEqual([hiddenSummary.total, hiddenSummary.items, hiddenSummary.totals], [0, [], []]);
  const readOnly = await db.query(
    "SELECT action,entity_id FROM financial_audit_events WHERE user_id=$1",
    [other.id],
  );
  assert.ok(
    readOnly.rowCount >= 2 &&
      readOnly.rows.every((x) => x.action === "finance.read" && x.entity_id === other.id),
  );
  for (const uri of [
    ledgerPath(day, "2024-12-03"),
    ledgerPath(day, day, { page_size: 101 }),
    ledgerPath(day, day, { user_id: now.id }),
    ledgerPath("2024-02-30"),
  ]) {
    await send(uri, undefined, { status: 400 });
  }
  await send(ledgerPath(day), undefined, { actor: null, status: 401 });
});

test("audit: receipt, entry, reason and audit rows survive reversal and reject destructive operations in a rollback-only transaction", async () => {
  const date = "2024-12-05";
  const { id } = await booking(date);
  const receipt = await pay(id, "18.23", {}, { paid_on: date });
  const list = async () =>
    (
      await db.query(
        `SELECT t.id,t.user_id,t.amount,t.currency,t.occurred_on::text,p.id AS payment_id,p.stage
    FROM transactions t JOIN payment_records p ON (t.id,t.user_id,t.schedule_id)=(p.transaction_id,p.user_id,p.schedule_id)
    WHERE p.id=$1`,
        [receipt.id],
      )
    ).rows;
  const initial = await list();
  assert.deepEqual(initial, [
    {
      id: receipt.transaction_id,
      user_id: now.id,
      amount: "18.23",
      currency: "CNY",
      occurred_on: date,
      payment_id: receipt.id,
      stage: "deposit",
    },
  ]);
  await undo(receipt.id);
  assert.deepEqual(await list(), initial);
  const events = await db.query(
    "SELECT action,request_id FROM financial_audit_events WHERE entity_id IN ($1,$2) AND user_id=$3 ORDER BY created_at",
    [receipt.id, receipt.transaction_id, now.id],
  );
  assert.deepEqual(
    events.rows.map((x) => x.action),
    ["income.recorded", "payment.recorded", "payment.reversed"],
  );
  assert.equal(events.rows[0].request_id, events.rows[1].request_id);
  assert.notEqual(events.rows[0].request_id, events.rows[2].request_id);
  for (const sql of [
    "UPDATE transactions SET amount=1 WHERE false",
    "DELETE FROM payment_records WHERE false",
    "UPDATE transaction_reversals SET reason='now 无效' WHERE false",
    "DELETE FROM financial_audit_events WHERE false",
    "TRUNCATE transactions,payment_records,transaction_reversals",
  ]) {
    await db.query("BEGIN");
    try {
      await assert.rejects(db.query(sql), { code: "23514" });
    } finally {
      await db.query("ROLLBACK");
    }
  }
  assert.deepEqual(await list(), initial);
  assert.equal(
    (
      await db.query("SELECT id FROM transaction_reversals WHERE user_id=$1 AND transaction_id=$2", [
        now.id,
        receipt.transaction_id,
      ])
    ).rowCount,
    1,
  );
});

test("adjustment: an unapproved deduction never reduces receivables; an unrelated approval identifier cannot authorize it", async () => {
  const { id } = await booking("2024-12-06");
  const adjustment = (
    await db.query(
      `INSERT INTO financial_adjustments(user_id,schedule_id,reason,amount,currency)
  VALUES($1,$2,'tax',15,'CNY') RETURNING id`,
      [now.id, id],
    )
  ).rows[0];
  await assert.rejects(
    db.query("INSERT INTO financial_adjustment_decisions(adjustment_id,approval_id) VALUES($1,$2)", [
      adjustment.id,
      randomUUID(),
    ]),
    { code: "23514" },
  );
  await balance(id, "100.00", "0.00", "100.00");
  assert.equal((await settlement(id)).pending_adjustments, 1);
  const cross = await book("expense", "10.00", "2024-12-06");
  await assert.rejects(
    db.query(
      `INSERT INTO payment_records(user_id,schedule_id,transaction_id,stage)
   VALUES ($1,$2,$3,'other')`,
      [now.id, id, cross.id],
    ),
    { code: "23503" },
  );
  await balance(id, "100.00", "0.00", "100.00");
});

test("ledger: server-side invalid periods roll back both command and bookkeeping rows", async () => {
  const before = (
    await db.query(
      "SELECT (SELECT count(*) FROM transactions) n,(SELECT count(*) FROM financial_audit_events) audits",
    )
  ).rows[0];
  const key = randomUUID();
  assert.equal(
    await book("income", "9.00", "0001-01-01", {}, { status: 400, key }),
    "INVALID_TIME_RANGE",
  );
  assert.equal(
    (
      await db.query("SELECT 1 FROM client_commands WHERE user_id=$1 AND idempotency_key=$2", [
        now.id,
        key,
      ])
    ).rowCount,
    0,
  );
  const after = (
    await db.query(
      "SELECT (SELECT count(*) FROM transactions) n,(SELECT count(*) FROM financial_audit_events) audits",
    )
  ).rows[0];
  assert.deepEqual(after, before);
  const saved = await book("income", "9.00", "2024-12-07", {}, { key });
  assert.ok(saved.id);
});

test("SDK: all nine accounting operations match the OpenAPI paths, use real client authentication and parse actual HTTP responses", async () => {
  const { client } = await import("../../packages/api-client/dist/client.js");
  const { readFileSync } = await import("node:fs");
  const paths = JSON.parse(readFileSync("docs/api/client-openapi.json", "utf8")).paths;
  const seen = new Set();
  const sdk = client(
    async ({ path, method, body, headers }) => {
      assert.ok(path.startsWith("/api/v1/client/"));
      const template = path.split("?")[0].replace(/[a-f0-9-]{36}/g, "{id}");
      assert.ok(paths[template]?.[method.toLowerCase()], method + " " + template);
      assert.ok(headers.Authorization === "Bearer " + now.token);
      if (method !== "GET") assert.match(headers["Idempotency-Key"], /^[a-f0-9-]{36}$/);
      seen.add(method + " " + template);
      const response = await fetch(origin + path.slice("/api/v1/client".length), {
        method,
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8000),
        redirect: "error",
      });
      return { status: response.status, body: await response.json() };
    },
    () => now.token,
  );
  const date = "2024-12-08";
  const { id } = await booking(date);
  const payment = (
    await sdk.collect(
      id,
      { amount: "11.20", method: "bank", paid_on: date, stage: "deposit", currency: "CNY" },
      randomUUID(),
    )
  ).data;
  assert.equal((await sdk.payment(payment.id)).data.id, payment.id);
  assert.equal((await sdk.payments(id)).data.length, 1);
  assert.equal((await sdk.settlement(id)).data.outstanding, "88.80");
  const common = { title: "now SDK", method: "bank", occurred_on: date, currency: "CNY" };
  await sdk.income({ ...common, category: "直播坑位/佣金", amount: "2.30" }, randomUUID());
  await sdk.expense({ ...common, category: "商务招待", amount: "3.00" }, randomUUID());
  const dates = { from: date, to: date };
  assert.equal((await sdk.summary(dates)).data.totals[0].net, "10.50");
  assert.equal((await sdk.transactions({ ...dates, category: "直播坑位/佣金" })).data.total, 1);
  const reversed = (await sdk.reverse(payment.id, "now 误录", randomUUID())).data;
  assert.ok(reversed.reversed_at);
  assert.equal((await sdk.summary(dates)).data.totals[0].net, "-0.70");
  assert.equal(seen.size, 9);
});

test("ledger: roll-up across two valid maximum transactions exceeds single-transaction precision without loss", async () => {
  const day = "2024-12-09";
  const amount = "9999999999999999.99";
  for (let index = 0; index < 2; index++) await book("income", amount, day);
  const [row] = await summary(day);
  assert.equal(row.income, "19999999999999999.98");
  assert.equal(row.net, "19999999999999999.98");
  assert.equal(row.income_count, 2);
  const page = await send(ledgerPath(day, day, { page_size: 1, page: 2 }));
  assert.equal(page.items[0].amount, amount);
  assert.deepEqual(page.totals, [row]);
});

test("client: quotes, actual receipts and outstanding remain separate by client and currency after collection and reversal", async () => {
  const customer = await send("/clients", { name: "now 独立核算" });
  const second = await send("/clients", { name: "now 另一客户" });
  const path = "/clients/" + customer.id;
  const quotes = async () =>
    Object.fromEntries(
      (await send(path)).quotes.map((row) => [
        row.currency,
        [row.quote_amount, row.received, row.outstanding],
      ]),
    );
  const link = { client_id: customer.id };
  const cny = await booking("2024-12-10", "100.01", "CNY", link);
  const usd = await booking("2024-12-11", "30.00", "USD", link);
  const another = await booking("2024-12-12", "20.00", "CNY", link);
  await booking("2024-12-13", "99.99", "CNY", { client_id: second.id });
  await send(path, undefined, { actor: other, status: 404 });
  assert.deepEqual(await quotes(), {
    CNY: ["120.01", "0.00", "120.01"],
    USD: ["30.00", "0.00", "30.00"],
  });
  const cnyPayment = await pay(cny.id, "19.99", {}, { paid_on: "2024-12-10" });
  const usdIncome = await book("income", "30.00", "2024-12-11", {
    currency: "USD",
    schedule_id: usd.id,
    category: "通告全款",
  });
  await pay(another.id, "0.02", {}, { paid_on: "2024-12-12" });
  assert.deepEqual(await quotes(), {
    CNY: ["120.01", "20.01", "100.00"],
    USD: ["30.00", "30.00", "0.00"],
  });
  await undo(cnyPayment.id);
  assert.deepEqual(await quotes(), {
    CNY: ["120.01", "0.02", "119.99"],
    USD: ["30.00", "30.00", "0.00"],
  });
  await undo(usdIncome.payment_id);
  assert.deepEqual(await quotes(), {
    CNY: ["120.01", "0.02", "119.99"],
    USD: ["30.00", "0.00", "30.00"],
  });
  await booking("2024-12-14", null, "CNY", link);
  assert.deepEqual(await quotes(), { CNY: [null, "0.02", null], USD: ["30.00", "0.00", "30.00"] });
  const foreign = await send("/clients/" + second.id);
  assert.deepEqual(foreign.quotes, [
    { currency: "CNY", quote_amount: "99.99", received: "0.00", outstanding: "99.99" },
  ]);
});

test("client: an uncancelled receipt survives schedule cancellation and leaves the currency's projected balance unresolved until corrected", async () => {
  const client = await send("/clients", { name: "now 取消后待核销" });
  const link = { client_id: client.id };
  const retained = await booking("2024-12-15", "40.00", "CNY", link);
  await booking("2024-12-16", "30.00", "CNY", link);
  await booking("2024-12-17", "50.00", "HKD", link);
  const receipt = await pay(retained.id, "20.00", {}, { paid_on: "2024-12-15" });
  const read = () => send("/clients/" + client.id);
  const normal = { currency: "HKD", quote_amount: "50.00", received: "0.00", outstanding: "50.00" };
  assert.deepEqual((await read()).quotes, [
    { currency: "CNY", quote_amount: "70.00", received: "20.00", outstanding: "50.00" },
    normal,
  ]);
  await send("/schedules/" + retained.id + "/cancel", {});
  const cancelled = await read();
  assert.deepEqual(cancelled.quotes, [
    { currency: "CNY", quote_amount: "30.00", received: "20.00", outstanding: null },
    normal,
  ]);
  assert.ok(
    cancelled.history.some((row) => row.schedule_id === retained.id && row.status === "cancelled"),
  );
  const detail = await send("/payments/" + receipt.id);
  assert.equal(detail.reversed_at, null);
  assert.equal((await summary("2024-12-15"))[0].income, "20.00");
  await undo(receipt.id);
  assert.deepEqual((await read()).quotes, [
    { currency: "CNY", quote_amount: "30.00", received: "0.00", outstanding: "30.00" },
    normal,
  ]);
});
