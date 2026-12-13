import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { before, beforeEach, afterEach, after, test } from "node:test";
import pg from "pg";
import { readFileSync } from "node:fs";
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
        "reconciliation_items",
        "reconciliation_statements",
        "reconciliation_differences",
        "clients",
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
const endpoint = "/accounting/reconciliation";
const query = (month, currency) => new URLSearchParams({ month, ...(currency && { currency }) });
const preview = async (month, currency, options) =>
  (await send(endpoint + "?" + query(month, currency), undefined, options)).groups;
const history = async (month, options) =>
  (await send(endpoint + "/history?" + query(month), undefined, options)).items;
const confirm = (body, options) => send(endpoint + "/confirm", body, options);
const difference = (body, options) => send(endpoint + "/differences", body, options);
const command = (month, { currency, payer_id, version }) => ({ month, currency, payer_id, version });
const client = () => send("/clients", { name: "now 发款方" });
const settlement = (id) => send("/schedules/" + id + "/settlement");
const collect = (s, amount) =>
  send("/schedules/" + s.id + "/payments", {
    stage: "deposit",
    currency: s.currency,
    amount,
    paid_on: s.start_at.slice(0, 10),
    method: "bank",
    notes: "now 对账",
  });
const reverse = (id) => send("/payments/" + id + "/reverse", { reason: "now 原登记错误" });
const amounts = (group) => [
  group.receivable,
  group.received,
  group.approved_adjustment,
  group.outstanding,
];
async function one(month, price = "100.00", currency = "CNY") {
  const payer = await client();
  const row = await booking(month + "-12", price, currency, { client_id: payer.id });
  const groups = await preview(month, currency);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].items[0].schedule_id, row.id);
  return { payer, row, group: groups[0], payload: command(month, groups[0]) };
}

test("preview: group by exact payer, currency, month and owner without matching clients by name", async () => {
  const month = "2024-02";
  const first = await client(),
    second = await client();
  const cny = await booking("2024-02-01", "55.15", "CNY", { client_id: first.id });
  const also = await booking("2024-02-29", "5.01", "CNY", { client_id: first.id });
  const usd = await booking("2024-02-27", "10.01", "USD", { client_id: first.id });
  const distinct = await booking("2024-02-28", "22.02", "CNY", { client_id: second.id });
  const excluded = await booking("2024-02-08", "100.01", "CNY", { client_id: first.id });
  await send("/schedules/" + excluded.id + "/cancel", {});
  await booking("2024-01-31", "900.00", "CNY", { client_id: first.id });
  await booking("2024-03-01", "901.00", "CNY", { client_id: first.id });
  await collect(cny, "50.05");
  await collect(usd, "10.01");
  const groups = await preview(month);
  assert.equal(groups.length, 3);
  const main = groups.find((group) => group.items.some((item) => item.schedule_id === cny.id));
  assert.equal(main.currency, "CNY");
  assert.match(main.version, /^[a-f0-9]{64}$/);
  assert.deepEqual(main.items.map((item) => item.schedule_id).sort(), [cny.id, also.id].sort());
  assert.deepEqual(amounts(main), ["60.16", "50.05", "0.00", "10.11"]);
  const separate = groups.find((group) => group.items.some((item) => item.schedule_id === distinct.id));
  assert.notEqual(separate.payer_id, main.payer_id);
  assert.deepEqual(amounts(separate), ["22.02", "0.00", "0.00", "22.02"]);
  const dollars = await preview(month, "USD");
  assert.equal(dollars.length, 1);
  assert.equal(dollars[0].payer_id, main.payer_id);
  assert.deepEqual(amounts(dollars[0]), ["10.01", "10.01", "0.00", "0.00"]);
  assert.deepEqual(await preview(month), groups);
  assert.deepEqual(await preview(month, undefined, { actor: other }), []);
});

test("preview: reject invalid query fields, unsigned reads and forged confirmation values", async () => {
  const month = "2024-04";
  const { payload } = await one(month);
  for (const url of [endpoint, endpoint + "/history"]) {
    await send(url + "?month=" + month, undefined, { actor: null, status: 401 });
    for (const q of [
      "month=0000-01",
      "month=2024-13",
      "month=2024-1",
      "month=2024-02&month=2024-03",
      "month=2024-04&user_id=" + now.id,
    ]) {
      await send(url + "?" + q, undefined, { status: 400 });
    }
  }
  await confirm(payload, { actor: null, status: 401 });
  await confirm(payload, { key: null, status: 400 });
  for (const key of ["month", "currency", "payer_id", "version"]) {
    await confirm({ ...payload, [key]: undefined }, { status: 400 });
  }
  for (const patch of [
    { version: "bad" },
    { outstanding: "0.00" },
    { user_id: other.id },
    { items: [] },
  ]) {
    await confirm({ ...payload, ...patch }, { status: 400 });
  }
  await confirm(payload, { actor: other, status: 404 });
  await difference({ ...payload, actual: "80.00", reason: "tax" }, { actor: other, status: 404 });
  assert.deepEqual(await history(month), []);
});

test("confirmation: same-key replay persists one partial snapshot; later reversal and live changes cannot rewrite history", async () => {
  const month = "2024-05";
  const { row } = await one(month);
  const receipt = await collect(row, "34.12");
  const [current] = await preview(month);
  assert.deepEqual(amounts(current), ["100.00", "34.12", "0.00", "65.88"]);
  const body = command(month, current);
  const key = randomUUID();
  const concurrent = await Promise.all([0, 1, 2].map(() => confirm(body, { key })));
  const [saved] = concurrent;
  assert.ok(saved.id);
  assert.deepEqual(saved.statement, current);
  for (const result of concurrent) assert.deepEqual(result, saved);
  const snapshots = await history(month);
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].id, saved.id);
  assert.deepEqual(snapshots[0].statement, current);
  assert.deepEqual(await history(month, { actor: other }), []);
  await confirm(body, { key, actor: other, status: 404 });
  const before = await settlement(row.id);
  assert.equal(before.status, "partial");
  assert.equal(before.outstanding, "65.88");
  await reverse(receipt.id);
  await send("/schedules/" + row.id + "/update", { title: "now 修改后的档期" });
  const [refreshed] = await preview(month);
  assert.notEqual(refreshed.version, body.version);
  assert.deepEqual(amounts(refreshed), ["100.00", "0.00", "0.00", "100.00"]);
  assert.deepEqual(await history(month), snapshots);
  assert.deepEqual(await confirm(body, { key }), saved);
  assert.deepEqual(await history(month), snapshots);
  assert.equal((await settlement(row.id)).status, "unpaid");
});

test("stale preview: changed cash invalidates both confirmation and reported difference", async () => {
  const month = "2024-06";
  const { row, payload } = await one(month);
  await collect(row, "1.50");
  await confirm(payload, { status: 409 });
  await difference({ ...payload, actual: "85.00", reason: "commission" }, { status: 409 });
  assert.deepEqual(await history(month), []);
  const [live] = await preview(month);
  assert.equal(live.received, "1.50");
  assert.equal(live.approved_adjustment, "0.00");
  const saved = await confirm(command(month, live));
  assert.deepEqual(saved.statement, live);
});

test("unpriced work cannot be confirmed and no zero-value receivable is invented", async () => {
  const month = "2024-07";
  const { group, payload } = await one(month, null);
  assert.equal(group.receivable, null);
  assert.equal(group.outstanding, null);
  await confirm(payload, { status: 409 });
  assert.deepEqual(await history(month), []);
});

test("confirmation: independent command keys confirming the same live version reuse one stored snapshot", async () => {
  const month = "2024-08";
  const { group, payload, row } = await one(month);
  const attempts = await Promise.all(Array.from({ length: 4 }, () => confirm(payload)));
  assert.equal(new Set(attempts.map((item) => item.id)).size, 1);
  for (const item of attempts) assert.deepEqual(item.statement, group);
  assert.equal((await history(month)).length, 1);
  assert.equal((await settlement(row.id)).status, "unpaid");
  await collect(row, "35.00");
  await confirm(payload, { status: 409 });
  assert.equal((await history(month)).length, 1);
});

test("difference: independent reported amount cannot update verified receipts or settle pending adjustments", async () => {
  const month = "2024-09";
  const { row } = await one(month);
  await collect(row, "25.00");
  const [live] = await preview(month);
  const details = { ...command(month, live), actual: "95.00", reason: "tax" };
  for (const patch of [
    { actual: "-1.00" },
    { actual: "95.001" },
    { actual: 95 },
    { reason: "other" },
    { approved: true },
    { user_id: now.id },
  ]) {
    await difference({ ...details, ...patch }, { status: 400 });
  }
  const key = randomUUID();
  const attempts = await Promise.all([0, 1, 2].map(() => difference(details, { key })));
  for (const item of attempts) assert.deepEqual(item, attempts[0]);
  await difference({ ...details, actual: "90.00" }, { key, status: 409 });
  const [pending] = await preview(month);
  assert.deepEqual(amounts(pending), amounts(live));
  await confirm(command(month, pending), { status: 409 });
  assert.deepEqual(await history(month), []);
  const actual = await settlement(row.id);
  assert.equal(actual.received, "25.00");
  assert.equal(actual.approved_adjustment, "0.00");
  assert.equal(actual.outstanding, "75.00");
  assert.equal(
    (
      await db.query("SELECT id FROM payment_records WHERE user_id=$1 AND schedule_id=$2", [
        now.id,
        row.id,
      ])
    ).rowCount,
    1,
  );
});

test("unlinked schedules have independent payer IDs, including identical manually entered names", async () => {
  const month = "2024-10";
  const name = { client_name: "now 无绑定" };
  const left = await booking(month + "-01", "20.02", "CNY", name);
  const right = await booking(month + "-02", "30.01", "CNY", name);
  const groups = await preview(month);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map((row) => row.payer_id).sort(), [left.id, right.id].sort());
  const first = groups.find((g) => g.payer_id === left.id);
  const second = groups.find((g) => g.payer_id === right.id);
  assert.notEqual(first.version, second.version);
  await confirm({ ...command(month, first), payer_id: right.id }, { status: 409 });
  await difference({ ...command(month, first), reason: "commission", actual: "17.01" });
  const saved = await confirm(command(month, second));
  assert.deepEqual(saved.statement, second);
  assert.equal((await history(month)).length, 1);
});

test("difference: pending state cannot spill across month and currency on a shared payer", async () => {
  const month = "2024-11";
  const { payer, group } = await one(month);
  const options = { client_id: payer.id };
  await booking(month + "-15", "50.00", "USD", options);
  await booking("2024-12-15", "500.00", "CNY", options);
  const [usd] = await preview(month, "USD");
  const [later] = await preview("2024-12", "CNY");
  await difference({ ...command(month, group), reason: "instalment", actual: "60.00" });
  const [flagged] = await preview(month, "CNY");
  await confirm(command(month, flagged), { status: 409 });
  assert.deepEqual((await confirm(command(month, usd))).statement, usd);
  assert.deepEqual((await confirm(command("2024-12", later))).statement, later);
  assert.equal((await history(month)).length, 1);
  assert.equal((await history("2024-12")).length, 1);
});

test("concurrent confirmation and collection are serializable; no snapshot may combine old and new balances", async () => {
  const month = "2025-01";
  const { row, payload, group } = await one(month);
  const [result, payment] = await Promise.all([
    confirm(payload, { status: [200, 409] }),
    collect(row, "4.77"),
  ]);
  assert.ok(payment.id);
  const [updated] = await preview(month);
  assert.deepEqual(amounts(updated), ["100.00", "4.77", "0.00", "95.23"]);
  const snapshot = await history(month);
  if (typeof result === "string") assert.deepEqual(snapshot, []);
  else {
    assert.deepEqual(result.statement, group);
    assert.equal(snapshot.length, 1);
    assert.deepEqual(snapshot[0].statement, group);
  }
});

test("statement: aggregate money preserves cents above one row's NUMERIC precision", async () => {
  const month = "2025-02";
  const customer = await client();
  const max = "9999999999999999.99";
  for (const day of ["01", "03"])
    await booking(month + "-" + day, max, "HKD", { client_id: customer.id });
  const [group] = await preview(month, "HKD");
  assert.deepEqual(amounts(group), ["19999999999999999.98", "0.00", "0.00", "19999999999999999.98"]);
  const saved = await confirm(command(month, group));
  assert.deepEqual(saved.statement, group);
});

test("history: durable line snapshots, one confirmation event and no update or deletion of original records", async () => {
  const month = "2025-03";
  const { payer } = await one(month);
  await booking("2025-03-15", "9.50", "CNY", { client_id: payer.id });
  const [live] = await preview(month);
  const saved = await confirm(command(month, live));
  const same = await confirm(command(month, live));
  assert.equal(saved.id, same.id);
  const rows = (
    await db.query("SELECT snapshot FROM reconciliation_items WHERE statement_id=$1 AND user_id=$2", [
      saved.id,
      now.id,
    ])
  ).rows;
  assert.deepEqual(
    rows.map((row) => row.snapshot).sort((a, b) => a.start_at.localeCompare(b.start_at)),
    live.items,
  );
  const persisted = (
    await db.query(
      "SELECT snapshot,receivable,received,outstanding FROM reconciliation_statements WHERE id=$1 AND user_id=$2",
      [saved.id, now.id],
    )
  ).rows;
  assert.deepEqual(persisted, [
    { snapshot: live, receivable: "109.50", received: "0.00", outstanding: "109.50" },
  ]);
  const events = await db.query(
    "SELECT action FROM financial_audit_events WHERE entity_id=$1 AND user_id=$2",
    [saved.id, now.id],
  );
  assert.deepEqual(events.rows, [{ action: "reconciliation.confirmed" }]);
  for (const sql of [
    "UPDATE reconciliation_statements SET snapshot='{}'::jsonb WHERE id=$1",
    "DELETE FROM reconciliation_items WHERE statement_id=$1",
    "UPDATE reconciliation_items SET snapshot='{}'::jsonb WHERE statement_id=$1",
    "DELETE FROM reconciliation_statements WHERE id=$1",
  ]) {
    await db.query("BEGIN");
    try {
      await assert.rejects(db.query(sql, [saved.id]), { code: "23514" });
    } finally {
      await db.query("ROLLBACK");
    }
  }
  assert.deepEqual(await history(month), [saved]);
});

test("difference: only one declaration per version; positive delta and revised report never alter cash or drop the prior report", async () => {
  const month = "2025-04";
  const { row, payload } = await one(month);
  const body = { ...payload, actual: "125.10", reason: "overtime" };
  const replies = await Promise.all([0, 1].map(() => difference(body, { status: [200, 409] })));
  assert.equal(replies.filter((result) => result.status === "pending").length, 1);
  assert.ok(replies.includes("STALE_STATEMENT"));
  const [flagged] = await preview(month);
  assert.equal(flagged.status, "diff");
  assert.deepEqual(flagged.difference, { actual: "125.10", reason: "overtime", delta: "25.10" });
  assert.equal(await confirm(command(month, flagged), { status: 409 }), "ADJUSTMENT_NOT_APPROVED");
  const correction = await difference({
    ...command(month, flagged),
    actual: "80.00",
    reason: "commission",
  });
  const [revised] = await preview(month);
  assert.notEqual(revised.version, flagged.version);
  assert.deepEqual(revised.difference, { actual: "80.00", reason: "commission", delta: "-20.00" });
  assert.deepEqual(amounts(revised), ["100.00", "0.00", "0.00", "100.00"]);
  assert.deepEqual(amounts(await settlement(row.id)), amounts(revised));
  assert.equal(
    (
      await db.query("SELECT id FROM reconciliation_differences WHERE user_id=$1 AND payer_id=$2", [
        now.id,
        payload.payer_id,
      ])
    ).rowCount,
    2,
  );
  assert.equal(
    (
      await db.query(
        "SELECT id FROM financial_audit_events WHERE entity_id=$1 AND user_id=$2 AND action='reconciliation.difference'",
        [correction.id, now.id],
      )
    ).rowCount,
    1,
  );
  await db.query("BEGIN");
  try {
    await assert.rejects(
      db.query("UPDATE reconciliation_differences SET actual=0 WHERE id=$1", [correction.id]),
      { code: "23514" },
    );
  } finally {
    await db.query("ROLLBACK");
  }
});

test("difference: pending financial adjustment independently blocks confirmation without reducing outstanding", async () => {
  const month = "2025-05";
  const { row, payload } = await one(month);
  await db.query(
    "INSERT INTO financial_adjustments(user_id,schedule_id,reason,amount,currency) VALUES($1,$2,'tax',12.50,'CNY')",
    [now.id, row.id],
  );
  const [pending] = await preview(month);
  assert.equal(pending.status, "diff");
  assert.deepEqual(amounts(pending), ["100.00", "0.00", "0.00", "100.00"]);
  assert.equal(await confirm(payload, { status: 409 }), "STALE_STATEMENT");
  assert.equal(await confirm(command(month, pending), { status: 409 }), "ADJUSTMENT_NOT_APPROVED");
  assert.deepEqual(await history(month), []);
});

test("confirmation: concurrent difference cannot create an already-disputed snapshot", async () => {
  const month = "2025-06";
  const { payload, group } = await one(month);
  const [result, declaration] = await Promise.all([
    confirm(payload, { status: [200, 409] }),
    difference({ ...payload, reason: "tax", actual: "90.00" }),
  ]);
  assert.equal(declaration.status, "pending");
  const snapshots = await history(month);
  if (result === "STALE_STATEMENT") assert.equal(snapshots.length, 0);
  else assert.deepEqual(snapshots, [{ ...result, statement: group }]);
  const [current] = await preview(month);
  assert.equal(current.status, "diff");
  assert.equal(await confirm(command(month, current), { status: 409 }), "ADJUSTMENT_NOT_APPROVED");
  assert.deepEqual(await history(month), snapshots);
});

test("version: replacing a receipt with one of equal value invalidates a stale preview without altering its confirmed snapshot", async () => {
  const month = "2025-07";
  const { row } = await one(month);
  const receipt = await collect(row, "5.55");
  const [paid] = await preview(month);
  const previous = await confirm(command(month, paid));
  await reverse(receipt.id);
  await collect(row, "5.55");
  const [replaced] = await preview(month);
  assert.deepEqual(amounts(replaced), amounts(paid));
  assert.notEqual(replaced.version, paid.version);
  assert.equal(await confirm(command(month, paid), { status: 409 }), "STALE_STATEMENT");
  const next = await confirm(command(month, replaced));
  assert.notEqual(previous.id, next.id);
  const all = await history(month);
  assert.equal(all.length, 2);
  assert.deepEqual(
    all.find((entry) => entry.id === previous.id),
    previous,
  );
  assert.deepEqual(
    all.find((entry) => entry.id === next.id),
    next,
  );
});

test("preview: local month follows owner timezone; already confirmed statement remains in its original period", async () => {
  const row = await booking("2025-08-31", "17.25", "CNY", {
    start_at: "2025-08-31T15:30:00Z",
    end_at: "2025-08-31T15:45:00Z",
  });
  const [august] = await preview("2025-08");
  const saved = await confirm(command("2025-08", august));
  try {
    await db.query("UPDATE user_profiles SET timezone='Asia/Tokyo' WHERE user_id=$1", [now.id]);
    assert.deepEqual(await preview("2025-08"), []);
    const [september] = await preview("2025-09");
    assert.equal(september.items[0].schedule_id, row.id);
    assert.notEqual(september.version, august.version);
    assert.deepEqual(await history("2025-08"), [saved]);
    assert.deepEqual(await history("2025-09"), []);
  } finally {
    await db.query("UPDATE user_profiles SET timezone='Asia/Shanghai' WHERE user_id=$1", [now.id]);
  }
});

test("SDK: all four OpenAPI operations use the owner bearer, command keys and live HTTP contracts", async () => {
  const month = "2025-10";
  const { group } = await one(month);
  const { client: makeClient, ApiError } = await import("../../packages/api-client/dist/client.js");
  const spec = JSON.parse(readFileSync("docs/api/client-openapi.json", "utf8")).paths;
  const paths = new Set();
  const sdk = makeClient(
    async ({ method, path, headers, body }) => {
      const route = path.split("?")[0];
      assert.ok(
        route.startsWith("/api/v1/client/accounting/reconciliation") &&
          spec[route]?.[method.toLowerCase()],
      );
      assert.ok(headers.Authorization === "Bearer " + now.token);
      if (method === "POST") assert.match(headers["Idempotency-Key"], /^[a-f0-9-]{36}$/);
      paths.add(method + " " + route);
      const response = await fetch(origin + path.slice("/api/v1/client".length), {
        method,
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      });
      return { status: response.status, body: await response.json() };
    },
    () => now.token,
  );
  const filters = { month, currency: "CNY" };
  const snapshot = await sdk.reconcile(filters);
  assert.deepEqual(snapshot.data.groups, [group]);
  assert.deepEqual(snapshot.data.totals.map(amounts), [amounts(group)]);
  const body = command(month, group);
  const saved = await sdk.confirmStatement(body, randomUUID());
  assert.deepEqual(saved.data.statement, group);
  const reported = await sdk.declareDifference(
    { ...body, actual: "0.00", reason: "instalment" },
    randomUUID(),
  );
  assert.equal(reported.data.status, "pending");
  await assert.rejects(
    sdk.confirmStatement(body, randomUUID()),
    (error) => error instanceof ApiError && error.code === "STALE_STATEMENT",
  );
  assert.deepEqual((await sdk.statementHistory(filters)).data.items, [saved.data]);
  assert.equal(paths.size, 4);
});
