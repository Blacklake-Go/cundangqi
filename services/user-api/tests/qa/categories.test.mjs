import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { before, after, test } from "node:test";
import pg from "pg";
import { cluster } from "../../scripts/database.mjs";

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

const path = "/accounting/categories";
const original = {
  perform: "primary",
  live: "success",
  host: "warning",
  shoot: "danger",
  notice: "primary",
  work: "warning",
  life: "success",
  urgent: "danger",
};
const customized = {
  perform: "warning",
  live: "danger",
  host: "success",
  shoot: "primary",
  notice: "success",
  work: "danger",
  life: "primary",
  urgent: "warning",
};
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
});
after(async () => {
  try {
    if (other)
      for (const table of ["transactions", "payment_records", "client_commands", "schedules", "todos"]) {
        assert.equal(
          (await db.query("SELECT FROM " + table + " WHERE user_id<>$1 LIMIT 1", [owner.id])).rowCount,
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

async function call(endpoint = path, body, { actor = owner, status = 200, key = randomUUID() } = {}) {
  const reply = await fetch(base + endpoint, {
    method: body ? "POST" : "GET",
    headers: {
      ...(actor && { Authorization: "Bearer " + actor.bearer }),
      ...(body && { "content-type": "application/json" }),
      ...(body && key && { "idempotency-key": key }),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  const output = await reply.json();
  assert.ok(
    [status].flat().includes(reply.status),
    endpoint + " returned " + reply.status + " " + output.error?.code,
  );
  assert.equal(reply.headers.get("cache-control"), "no-store");
  assert.equal(output.request_id, reply.headers.get("x-request-id"));
  assert.deepEqual(Object.keys(output).sort(), [reply.ok ? "data" : "error", "request_id"]);
  const json = JSON.stringify(output);
  assert.ok(!json.includes(owner.id) && !json.includes(other.id) && !json.includes("root_code"));
  return reply.ok ? output.data : output.error.code;
}
const config = ({ revision, income, expense, color }) =>
  structuredClone({ revision, income, expense, color });
const save = (data, opts) => call(path, data, opts);
const draft = (name) => ({ id: null, name, enabled: true });
const record = (kind, category, opts, schedule_id) =>
  call(
    "/accounting/" + kind,
    {
      category,
      title: "now " + category,
      currency: "CNY",
      amount: "10.15",
      occurred_on: "2024-09-18",
      method: "bank",
      schedule_id,
    },
    opts,
  );
const schedule = (category, hour) =>
  call("/schedules", {
    title: "now 排期 " + category,
    category,
    status: "confirmed",
    start_at: "2024-09-18T" + hour + ":00:00+08:00",
    end_at: "2024-09-18T" + hour + ":30:00+08:00",
    pricing: { quantity: "1", mode: "per_event", unit_price: "200.00" },
  });

test("categories: initial swatches match 05-7; caller cannot add server history or omit required fields", async () => {
  const initial = await call();
  assert.deepEqual(initial.color, original);
  assert.equal(initial.revision, null);
  assert.deepEqual(initial.history, []);
  assert.deepEqual(
    initial.income.filter((row) => row.enabled).map((r) => r.name),
    ["尾款结算", "合作定金", "通告全款", "直播坑位/佣金", "肖像/版权费"],
  );
  assert.deepEqual(
    initial.expense.filter((row) => row.enabled).map((r) => r.name),
    ["交通差旅", "妆造服装", "设备器材", "助理/团队分成", "商务招待"],
  );
  assert.equal(initial.income.find((row) => row.name === "线下商演补贴")?.enabled, false);
  await record("income", "线下商演补贴", { status: 400 });
  assert.ok(initial.income.some((row) => row.name === "合作定金" && row.enabled));
  assert.ok(initial.expense.some((row) => row.name === "交通差旅" && row.enabled));
  const input = config(initial);
  await call(path, undefined, { actor: null, status: 401 });
  await save(input, { actor: null, status: 401 });
  await save(input, { key: null, status: 400 });
  const invalid = [
    { ...input, history: ["now 不可信"] },
    { ...input, user_id: other.id },
    { ...input, color: { ...original, host: "custom" } },
    { ...input, color: { ...original, urgent: undefined } },
    { ...input, income: [...input.income, draft("   ")] },
    { ...input, income: [...input.income, draft("合作定金")] },
    { ...input, expense: [...input.expense, draft("now 同名"), draft(" now 同名 ")] },
    { ...input, expense: input.expense.slice(1) },
    { ...input, expense: [...input.expense, input.expense[0]] },
    { ...input, income: input.income.map((row, i) => (i ? row : { ...row, enabled: "yes" })) },
    { ...input, expense: [...input.expense, draft("now\0禁用")] },
  ];
  for (const candidate of invalid) await save(candidate, { status: 400 });
  assert.deepEqual(await call(), initial);
});

test("categories: same-key parallel save creates one row per new category, preserves order and rejects stale writes", async () => {
  const initial = await call();
  const input = config(initial);
  input.color = customized;
  input.income.reverse();
  input.income.splice(1, 0, draft("now 内容授权"));
  input.expense.unshift(draft("now 交通"));
  const key = randomUUID();
  const copies = await Promise.all([0, 1, 2].map(() => save(input, { key })));
  const [updated] = copies;
  for (const result of copies) assert.deepEqual(result, updated);
  assert.ok(updated.revision && updated.revision !== initial.revision);
  for (const kind of ["income", "expense"]) {
    assert.deepEqual(
      updated[kind].map((c) => c.name),
      input[kind].map((c) => c.name),
    );
    assert.ok(updated[kind].every((c) => typeof c.id === "string" && c.id));
    assert.equal(new Set(updated[kind].map((c) => c.id)).size, updated[kind].length);
  }
  assert.deepEqual(updated.color, customized);
  await save({ ...input, color: original }, { key, status: 409 });
  await save(input, { status: 409 });
  assert.deepEqual(await call(), updated);
  const rows = await db.query(
    "SELECT kind,name FROM accounting_categories WHERE user_id=$1 AND name IN ('now 内容授权','now 交通')",
    [owner.id],
  );
  assert.equal(rows.rowCount, 2);
  const cache = await db.query(
    "SELECT response FROM client_commands WHERE user_id=$1 AND idempotency_key=$2",
    [owner.id, key],
  );
  assert.deepEqual(cache.rows, [{ response: true }]);
  const events = await db.query(
    "SELECT action,entity_id FROM business_events WHERE user_id=$1 AND action='categories.updated'",
    [owner.id],
  );
  assert.deepEqual(events.rows, [{ action: "categories.updated", entity_id: owner.id }]);
});

test("categories: persisted identifiers cannot cross owners or kinds; a failed mutation cannot partially write a valid companion field", async () => {
  const current = await call();
  const own = config(current);
  const foreign = await call(path, undefined, { actor: other });
  assert.ok(!JSON.stringify(foreign).includes("now "));
  const attack = config(foreign);
  attack.expense.push({ ...own.expense[0] });
  await save(attack, { actor: other, status: [400, 404, 409] });
  const unknown = config(current);
  unknown.color = original;
  unknown.income[0].id = randomUUID();
  await save(unknown, { status: [400, 404, 409] });
  const switched = config(current);
  const old = switched.income[0].id;
  switched.income[0].id = switched.expense[0].id;
  switched.expense[0].id = old;
  await save(switched, { status: [400, 404, 409] });
  await save({ ...own, income: own.income.slice(1) }, { status: 400 });
  assert.deepEqual(await call(), current);
  assert.deepEqual(await call(path, undefined, { actor: other }), foreign);
});

test("categories: competing editors cannot silently merge obsolete full replacement snapshots", async () => {
  const base = await call();
  const one = config(base),
    two = config(base);
  one.income.push(draft("now 单键 A"));
  two.expense.push(draft("now 单键 B"));
  const edits = await Promise.all(
    [one, two].map((candidate) => save(candidate, { status: [200, 409] })),
  );
  const winner = edits.filter((result) => typeof result === "object");
  assert.equal(winner.length, 1);
  assert.deepEqual(await call(), winner[0]);
  assert.equal(edits.filter((result) => typeof result === "string").length, 1);
});

test("categories: renamed deposit keeps stage behavior; disabling expense does not rewrite previous ledger history", async () => {
  const row = await schedule("直播", "08");
  const deposit = await record("income", "合作定金", {}, row.id);
  const expense = await record("expense", "交通差旅");
  const current = await call();
  const modified = config(current);
  const target = modified.income.find((item) => item.name === "合作定金");
  target.name = "now 新定金";
  modified.expense.find((item) => item.name === "交通差旅").enabled = false;
  const result = await save(modified);
  assert.ok(result.history.includes("合作定金"));
  assert.equal(result.income.find((item) => item.id === target.id).name, "now 新定金");
  await record("income", "合作定金", { status: 400 }, row.id);
  await record("expense", "交通差旅", { status: 400 });
  const next = await record("income", "now 新定金", {}, row.id);
  assert.equal(next.stage, "deposit");
  assert.equal((await call("/payments/" + next.payment_id)).stage, "deposit");
  const state = await call("/schedules/" + row.id + "/settlement");
  assert.equal(state.received, "20.30");
  assert.equal(state.deposit_received, "20.30");
  const ledger = await call("/accounting/transactions?from=2024-09-18&to=2024-09-18");
  assert.equal(ledger.items.find((item) => item.id === expense.id).category, "交通差旅");
  assert.equal(ledger.items.find((item) => item.id === deposit.id).category, "合作定金");
  assert.equal(ledger.items.find((item) => item.id === next.id).category, "now 新定金");
  const reset = config(result);
  reset.expense.find((item) => item.name === "交通差旅").enabled = true;
  await save(reset);
  assert.equal((await record("expense", "交通差旅")).amount, "10.15");
});

test("categories: newly created categories can be posted, renamed and reordered; old ledger keeps the actual historical label", async () => {
  const input = config(await call());
  input.expense.push(draft("now 附件制作"), draft("now 工作室"));
  const created = await save(input);
  const row = created.expense.find((c) => c.name === "now 附件制作");
  const first = await record("expense", row.name);
  const update = config(created);
  const renamed = update.expense.find((c) => c.id === row.id);
  renamed.name = "now 后期制作";
  update.expense.reverse();
  const updated = await save(update);
  assert.equal(updated.expense.find((c) => c.id === row.id).name, "now 后期制作");
  assert.ok(updated.history.includes("now 附件制作") && !updated.history.includes("now 后期制作"));
  await record("expense", "now 附件制作", { status: 400 });
  const second = await record("expense", "now 后期制作");
  const current = await call();
  assert.ok(current.history.includes("now 后期制作") && current.history.includes("now 附件制作"));
  const labels = await db.query(
    "SELECT category,category_id FROM transactions WHERE user_id=$1 AND id=ANY($2::uuid[]) ORDER BY created_at",
    [owner.id, [first.id, second.id]],
  );
  assert.deepEqual(labels.rows, [
    { category: "now 附件制作", category_id: row.id },
    { category: "now 后期制作", category_id: row.id },
  ]);
  const disable = config(current);
  disable.expense.find((c) => c.id === row.id).enabled = false;
  await save(disable);
  await record("expense", "now 后期制作", { status: 400 });
  assert.equal((await call()).history.includes("now 后期制作"), true);
});

test("colors: schedule categories, todo categories and urgent precedence flow to all calendar views", async () => {
  const input = config(await call());
  input.color = customized;
  await save(input);
  const mapping = new Map();
  for (const [name, clock, swatch] of [
    ["表演", "10", "perform"],
    ["直播", "11", "live"],
    ["主持", "12", "host"],
    ["拍摄", "13", "shoot"],
  ]) {
    const row = await schedule(name, clock);
    mapping.set(row.id, swatch);
  }
  for (const [category, priority, swatch] of [
    ["notice", "normal", "notice"],
    ["work", "medium", "work"],
    ["life", "normal", "life"],
    ["life", "high", "urgent"],
  ]) {
    const todo = await call("/todos", {
      title: "now 颜色 " + swatch,
      category,
      priority,
      due_at: "2024-09-18T10:00:00+08:00",
    });
    mapping.set(todo.id, swatch);
  }
  async function verify(url, expected) {
    const { days } = await call(url);
    const day = days.find((d) => d.date === "2024-09-18");
    const records = [...day.schedules, ...day.todos];
    for (const [id, swatch] of mapping)
      assert.equal(records.find((r) => r.id === id)?.color, expected[swatch], swatch);
  }
  for (const view of ["day", "week", "month"])
    await verify("/calendar/" + view + "?date=2024-09-18", customized);
  await verify("/calendar/date/2024-09-18", customized);
  const reset = config(await call());
  reset.color = original;
  await save(reset);
  await verify("/calendar/date/2024-09-18", original);
  const empty = await call("/calendar/date/2024-09-18", undefined, { actor: other });
  assert.deepEqual(empty.days[0].schedules, []);
  assert.deepEqual(empty.days[0].todos, []);
});

test("categories: invalid write and database color corruption are rejected without consuming the key", async () => {
  const input = config(await call());
  const key = randomUUID();
  const bad = config(input);
  bad.expense.push({ ...bad.expense[0], name: "now 重复编号" });
  bad.income.push(draft("now 不得部分创建"));
  await save(bad, { key, status: 400 });
  assert.deepEqual(config(await call()), input);
  assert.equal(
    (
      await db.query("SELECT FROM client_commands WHERE user_id=$1 AND idempotency_key=$2", [
        owner.id,
        key,
      ])
    ).rowCount,
    0,
  );
  input.color = customized;
  const fixed = await save(input, { key });
  assert.deepEqual(fixed.color, customized);
  await db.query("BEGIN");
  try {
    await assert.rejects(
      db.query("UPDATE user_category_settings SET color=$1 WHERE user_id=$2", [
        { ...customized, work: "unknown" },
        owner.id,
      ]),
      { code: "23514" },
    );
  } finally {
    await db.query("ROLLBACK");
  }
  assert.deepEqual(await call(), fixed);
  await db.query("BEGIN");
  try {
    await assert.rejects(
      db.query(readFileSync("database/migrations/014-categories.down.sql", "utf8")),
      /rollback refused/,
    );
  } finally {
    await db.query("ROLLBACK");
  }
});

test("SDK: read, update and stale conflict follow the client schema and OpenAPI contract", async () => {
  const { client, ApiError } = await import("../../packages/api-client/dist/client.js");
  const spec = JSON.parse(readFileSync("docs/api/client-openapi.json", "utf8")).paths;
  const seen = new Set();
  const sdk = client(
    async ({ path: requestPath, method, headers, body }) => {
      assert.equal(requestPath, "/api/v1/client" + path);
      assert.ok(spec[requestPath]?.[method.toLowerCase()]);
      assert.ok(headers.Authorization === "Bearer " + owner.bearer);
      if (method === "POST") assert.match(headers["Idempotency-Key"], /^[a-f\d-]{36}$/);
      seen.add(method);
      const response = await fetch(base + path, {
        method,
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      });
      return { status: response.status, body: await response.json() };
    },
    () => owner.bearer,
  );
  const request = config((await sdk.categories()).data);
  request.expense.push(draft("now SDK 独立"));
  const { data } = await sdk.saveCategories(request, randomUUID());
  assert.equal(data.expense.at(-1).name, "now SDK 独立");
  assert.deepEqual((await sdk.categories()).data, data);
  await assert.rejects(
    sdk.saveCategories(request, randomUUID()),
    (e) => e instanceof ApiError && e.status === 409 && e.code === "STALE_CATEGORIES",
  );
  assert.equal(seen.size, 2);
});
