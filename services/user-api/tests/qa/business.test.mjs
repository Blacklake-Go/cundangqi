import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { before, beforeEach, afterEach, after, test } from "node:test";
import pg from "pg";
import { cluster } from "../../scripts/database.mjs";

let server, db, app, owner, outsider, base;
const code = () => randomBytes(4).toString("hex").toUpperCase();
const auth = async (nickname) => {
  const {
    rows: [{ id }],
  } = await db.query("INSERT INTO users(root_code) VALUES($1) RETURNING id", [
    code(),
  ]);
  await db.query(
    "INSERT INTO user_profiles(user_id,nickname,onboarding_completed_at) VALUES($1,$2,now())",
    [id, nickname],
  );
  await db.query(
    "INSERT INTO user_channel_accounts(user_id,channel,channel_account_code) VALUES($1,'wechat',$2)",
    [id, "wx_" + code()],
  );
  const {
    rows: [device],
  } = await db.query(
    "INSERT INTO user_installations(user_id,channel,device_hash) VALUES($1,'wechat',$2) RETURNING id",
    [id, randomBytes(32)],
  );
  const token = randomBytes(32).toString("base64url");
  await db.query(
    "INSERT INTO user_sessions(user_id,installation_id,token_hash,expires_at) VALUES($1,$2,$3,now()+interval '10 minutes')",
    [id, device.id, createHash("sha256").update(token).digest()],
  );
  return { id, token };
};
before(async () => {
  server = await cluster();
  process.env.DATABASE_URL = server.url;
  process.env.CONTACT_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  db = new pg.Client({ connectionString: server.url });
  await db.connect();
  owner = await auth("now");
  outsider = await auth(null);
});
beforeEach(async () => {
  const { createApp } = await import("../../apps/api/dist/main.js");
  app = await createApp();
  await app.listen(0, "127.0.0.1");
  base = (await app.getUrl()) + "/api/v1/client";
});
afterEach(async () => {
  await app?.close();
});
after(async () => {
  try {
    if (outsider) {
      for (const table of [
        "todos",
        "todo_status_events",
        "schedules",
        "schedule_status_history",
        "clients",
        "business_followups",
        "availabilities",
        "vacations",
        "business_events",
        "client_commands",
        "client_contacts",
        "followup_logs",
        "schedule_drafts",
        "schedule_pricing_items",
      ]) {
        const { rowCount } = await db.query(
          "SELECT 1 FROM " + table + " WHERE user_id<>$1 LIMIT 1",
          [owner.id],
        );
        assert.equal(rowCount, 0, "non-now fixture written to " + table);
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

async function api(
  path,
  body,
  {
    actor = owner,
    key = randomUUID(),
    method = body ? "POST" : "GET",
    status = 200,
  } = {},
) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(actor && { authorization: "Bearer " + actor.token }),
      ...(body && { "content-type": "application/json" }),
      ...(key && method !== "GET" && { "idempotency-key": key }),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  const r = await response.json();
  assert.equal(r.request_id, response.headers.get("x-request-id"));
  assert.ok(
    [status].flat().includes(response.status),
    method + " " + path + " returned " + response.status + " " + r.error?.code,
  );
  assert.deepEqual(Object.keys(r).sort(), [
    response.ok ? "data" : "error",
    "request_id",
  ]);
  assert.ok(
    !JSON.stringify(r).includes(owner.id) &&
      !JSON.stringify(r).includes(outsider.id),
  );
  if (!response.ok) {
    assert.ok(!/postgres|stack|sqlstate|token_hash/i.test(r.error.message));
    return r.error.code;
  }
  return r.data;
}

const todo = (title, extra = {}, options) =>
  api("/todos", { title: "now " + title, ...extra }, options);
const eventTypes = async (id) =>
  (
    await db.query(
      "SELECT event_type FROM todo_status_events WHERE todo_id=$1 ORDER BY created_at",
      [id],
    )
  ).rows.map((r) => r.event_type);

test("todos: concurrent creation, canonical field order, cross-command key reuse and failed-command rollback", async () => {
  const key = randomUUID();
  const payload = { title: "now 并发", note: "业务验收", priority: "medium" };
  const results = await Promise.all(
    Array.from({ length: 5 }, () => api("/todos", payload, { key })),
  );
  for (const result of results) assert.deepEqual(result, results[0]);
  const { id } = results[0];
  const reordered = {
    priority: "medium",
    note: payload.note,
    title: payload.title,
  };
  assert.deepEqual(await api("/todos", reordered, { key }), results[0]);
  assert.equal(
    await api("/todos", { ...payload, note: "变更" }, { key, status: 409 }),
    "IDEMPOTENCY_REPLAY",
  );
  assert.equal(
    await api(
      "/todos/" + id + "/complete",
      { completed: true },
      { key, status: 409 },
    ),
    "IDEMPOTENCY_REPLAY",
  );
  assert.deepEqual(await eventTypes(id), ["created"]);
  const retry = randomUUID();
  assert.equal(
    await todo(
      "错误关联",
      { schedule_id: randomUUID() },
      { key: retry, status: 404 },
    ),
    "RESOURCE_NOT_FOUND",
  );
  const saved = await todo("修正关联", {}, { key: retry });
  assert.deepEqual(await eventTypes(saved.id), ["created"]);
});

test("todos: requests from another user never read cached results, mutate records or partially complete a batch", async () => {
  const item = await todo("归属");
  const path = "/todos/" + item.id;
  const complete = { completed: true };
  const key = randomUUID();
  const done = await api(path + "/complete", complete, { key });
  assert.equal(done.status, "done");
  for (const [suffix, method, body] of [
    ["", "GET"],
    ["", "DELETE", {}],
    ["/update", "POST", { note: "无权" }],
    ["/complete", "POST", complete],
  ])
    assert.equal(
      await api(path + suffix, body, {
        actor: outsider,
        key,
        method,
        status: 404,
      }),
      "RESOURCE_NOT_FOUND",
    );
  assert.equal((await api("/todos", undefined, { actor: outsider })).total, 0);
  const reopening = await Promise.all(
    [0, 1, 2].map(() => api(path + "/complete", { completed: false })),
  );
  assert.ok(
    reopening.every((x) => x.status === "todo" && x.completed_at === null),
  );
  const erased = await todo("批量已删");
  const removeKey = randomUUID();
  const remove = () =>
    api("/todos/" + erased.id, undefined, { method: "DELETE", key: removeKey });
  assert.deepEqual(await remove(), { deleted: true });
  assert.deepEqual(await remove(), { deleted: true });
  await api(
    "/todos/bulk-complete",
    { ids: [item.id, erased.id] },
    { status: 404 },
  );
  await api(
    "/todos/" + erased.id + "/update",
    { title: "无效" },
    { status: 404 },
  );
  assert.equal((await api(path)).status, "todo");
  assert.deepEqual(await eventTypes(item.id), [
    "created",
    "completed",
    "reopened",
  ]);
  assert.deepEqual(await eventTypes(erased.id), ["created", "deleted"]);
  assert.equal(
    (
      await db.query(
        "SELECT FROM todos WHERE id=$1 AND deleted_at IS NOT NULL",
        [erased.id],
      )
    ).rowCount,
    1,
  );
});

test("todos: literal query punctuation, mixed case and duplicate labels stay distinct", async () => {
  const label = "A_%+\\B[1] ' 合同";
  const a = await todo(label),
    b = await todo(label);
  await todo("Axy+\\B1 合同");
  for (const q of ["a_%+", "\\b[1]", "[1] '", "_%"]) {
    const found = await api("/todos?q=" + encodeURIComponent(q));
    assert.equal(found.total, 2);
    assert.deepEqual(found.items.map((x) => x.id).sort(), [a.id, b.id].sort());
  }
  const paged = await api(
    "/todos?q=" + encodeURIComponent(label) + "&page=2&page_size=1",
  );
  assert.equal(paged.total, 2);
  assert.equal(paged.items[0].id, [a.id, b.id].sort()[1]);
});

test("todos: UTC+8 and UTC+9 split the leap day using exact local midnight and derive 09:00 from owner timezone", async () => {
  const timezone = (value) =>
    db.query("UPDATE user_profiles SET timezone=$1 WHERE user_id=$2", [
      value,
      owner.id,
    ]);
  try {
    await timezone("Asia/Shanghai");
    const a = await todo("日界前", { due_at: "2032-02-29T14:59:59.999Z" });
    const b = await todo("日界中", {
      due_at: "2032-03-01T00:00:00+09:00",
      reminder: "09:00",
    });
    const c = await todo("日界后", { due_at: "2032-03-01T00:00:00+08:00" });
    const day = async (date) =>
      (await api("/todos?date=" + date)).items.map((row) => row.id);
    assert.equal(b.remind_at, "2032-02-29T01:00:00.000Z");
    assert.deepEqual(await day("2032-02-29"), [a.id, b.id]);
    assert.deepEqual(await day("2032-03-01"), [c.id]);
    await timezone("Asia/Tokyo");
    assert.deepEqual(await day("2032-02-29"), [a.id]);
    assert.deepEqual(await day("2032-03-01"), [b.id, c.id]);
    const d = await todo("东京", { due_at: b.due_at, reminder: "09:00" });
    assert.equal(d.remind_at, "2032-03-01T00:00:00.000Z");
    const found = await api(
      "/todos?q=" + encodeURIComponent("2032-03-01 00:00"),
    );
    assert.deepEqual(found.items.map((x) => x.id).sort(), [b.id, d.id].sort());
  } finally {
    await timezone("Asia/Shanghai");
  }
});

async function wechatSdk() {
  const { client, ApiError } =
    await import("../../packages/api-client/dist/client.js");
  const calls = [];
  const sdk = client(
    async ({ path, headers, method, body }) => {
      assert.ok(path.startsWith("/api/v1/client/"));
      assert.ok(["GET", "POST", "DELETE"].includes(method));
      assert.ok(headers.Authorization === "Bearer " + owner.token);
      if (method !== "GET")
        assert.match(headers["Idempotency-Key"], /^[a-f0-9-]{36}$/);
      calls.push([method, path.split("?")[0]]);
      const response = await fetch(base + path.slice("/api/v1/client".length), {
        method,
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      });
      return { status: response.status, body: await response.json() };
    },
    () => owner.token,
  );
  return { sdk, calls, ApiError };
}

test("todos: compiled SDK round trip validates the WeChat update alias, escaped filters and typed errors", async () => {
  const { sdk, calls, ApiError } = await wechatSdk();
  assert.throws(() => sdk.todo("invalid"), TypeError);
  assert.equal(calls.length, 0);
  const title = "now SDK + 收款/? & 分类=100%";
  const { data: item } = await sdk.createTodo({ title }, randomUUID());
  const { data: list } = await sdk.todos({ q: title, page: 1, page_size: 3 });
  assert.deepEqual(list.items, [item]);
  assert.equal(
    (await sdk.updateTodo(item.id, { note: "now" }, randomUUID())).data.note,
    "now",
  );
  assert.deepEqual(calls.at(-1), [
    "POST",
    "/api/v1/client/todos/" + item.id + "/update",
  ]);
  assert.equal(
    (await sdk.completeTodo(item.id, true, randomUUID())).data.state,
    "done",
  );
  assert.equal(
    (await sdk.bulkCompleteTodos([item.id], randomUUID())).data.updated,
    0,
  );
  assert.deepEqual((await sdk.deleteTodo(item.id, randomUUID())).data, {
    deleted: true,
  });
  await assert.rejects(
    sdk.todo(item.id),
    (error) =>
      error instanceof ApiError &&
      error.code === "RESOURCE_NOT_FOUND" &&
      error.status === 404,
  );
});

test("todos: reject unsupported sub-millisecond precision to preserve local day", async () => {
  const response = await todo(
    "时区精度",
    { due_at: "2032-02-29T15:59:59.9999999Z" },
    { status: 400 },
  );
  assert.equal(response, "VALIDATION_ERROR");
  assert.equal(
    (await api("/todos?q=" + encodeURIComponent("时区精度"))).total,
    0,
  );
});

const slot = (day, start = "10:00", end = "12:00") => ({
  start_at: "2091-06-" + day + "T" + start + ":00+08:00",
  end_at: "2091-06-" + day + "T" + end + ":00+08:00",
});
const schedule = (day, extra = {}) => ({
  title: "now 排期 " + day,
  category: "直播",
  status: "confirmed",
  ...slot(day),
  ...extra,
});
const create = (body, options) => api("/schedules", body, options);
const history = async (id) =>
  (
    await db.query(
      "SELECT status FROM schedule_status_history WHERE user_id=$1 AND schedule_id=$2 ORDER BY created_at",
      [owner.id, id],
    )
  ).rows.map((item) => item.status);

test("schedules: duplicate create and edits use one identity; overlap with different keys only admits one booking", async () => {
  const key = randomUUID();
  const times = slot(11);
  const copies = await Promise.all(
    [0, 1, 2, 3].map(() => create(schedule(11), { key })),
  );
  const first = copies[0];
  assert.ok(first.id);
  for (const result of copies) assert.deepEqual(result, first);
  assert.equal(
    await create(schedule(11, { title: "now 其他" }), { key, status: 409 }),
    "IDEMPOTENCY_REPLAY",
  );
  assert.equal(
    await api("/schedules/" + first.id + "/cancel", {}, { key, status: 409 }),
    "IDEMPOTENCY_REPLAY",
  );
  assert.deepEqual(await history(first.id), ["confirmed"]);
  const race = await Promise.all(
    ["甲", "乙", "丙"].map((suffix) =>
      create(schedule(12, { title: "now " + suffix }), { status: [200, 409] }),
    ),
  );
  assert.equal(race.filter((value) => value === "SCHEDULE_CONFLICT").length, 2);
  assert.equal(race.filter((value) => value.id).length, 1);
  const { rowCount } = await db.query(
    "SELECT FROM schedules WHERE user_id=$1 AND start_at IN ($2,$3)",
    [owner.id, times.start_at, slot(12).start_at],
  );
  assert.equal(rowCount, 2);
});

test("schedules: local half-open search, offset equivalence, a 1 ms overlap and cancel-then-rebook", async () => {
  const a = await create(schedule(13));
  const b = await create(schedule(13, slot(13, "12:00", "13:00")));
  const collision = schedule(13, {
    start_at: "2091-06-13T03:59:59.999Z",
    end_at: "2091-06-13T04:00:00.000Z",
  });
  assert.equal(await create(collision, { status: 409 }), "SCHEDULE_CONFLICT");
  const range = new URLSearchParams({
    from: "2091-06-13T12:00:00+08:00",
    to: "2091-06-13T14:00:00+09:00",
  });
  const found = await api("/schedules?" + range);
  assert.deepEqual(
    found.items.map((item) => item.id),
    [b.id],
  );
  const preview = await api("/schedules/check-conflicts", slot(13));
  assert.deepEqual(
    preview.overlaps.map((item) => item.id),
    [a.id],
  );
  const excluded = await api("/schedules/check-conflicts", {
    ...slot(13),
    exclude_id: a.id,
  });
  assert.deepEqual(excluded.overlaps, []);
  const path = "/schedules/" + a.id;
  await api(path + "/cancel", {}, { actor: outsider, status: 404 });
  assert.equal(
    await api(
      path + "/update",
      { end_at: "2091-06-13T04:00:00.001Z" },
      { status: 409 },
    ),
    "SCHEDULE_CONFLICT",
  );
  const changed = await api(path, { title: "now 改名" }, { method: "PATCH" });
  assert.equal(changed.title, "now 改名");
  const edited = await api(path + "/update", { title: "now 微信端" });
  assert.equal(edited.id, a.id);
  const clear = await api(path + "/cancel", {});
  assert.ok(clear);
  const stored = await history(a.id);
  assert.equal(stored.at(-1), "cancelled");
  const updates = await api(path + "/history");
  assert.equal(updates.at(-1).status, "cancelled");
  const replacement = await create(schedule(13));
  assert.notEqual(replacement.id, a.id);
});

test("schedules: vacation conflicts work both ways, racing vacation cannot overlap confirmed work", async () => {
  await api("/availability", { ...slot(14, "08:00", "14:00"), notes: "now" });
  await api("/vacations", { ...slot(14), notes: "now" });
  assert.equal(
    await create(schedule(14), { status: 409 }),
    "SCHEDULE_UNAVAILABLE",
  );
  await create(schedule(14, slot(14, "12:00", "13:00")));
  await create(schedule(15));
  assert.equal(
    await api("/vacations", slot(15), { status: 409 }),
    "SCHEDULE_UNAVAILABLE",
  );
  const competing = await Promise.all([
    create(schedule(16), { status: [200, 409] }),
    api("/vacations", slot(16), { status: [200, 409] }),
  ]);
  assert.equal(competing.filter((x) => x === "SCHEDULE_UNAVAILABLE").length, 1);
  const count = await db.query(
    `SELECT id FROM schedules WHERE user_id=$1 AND start_at=$2
    UNION ALL SELECT id FROM vacations WHERE user_id=$1 AND start_at=$2`,
    [owner.id, slot(16).start_at],
  );
  assert.equal(count.rowCount, 1);
});

test("schedules: private history and associations cannot cross accounts, mismatches do not pollute data", async () => {
  const s = await create(schedule(17));
  for (const path of [
    "/schedules/" + s.id,
    "/schedules/" + s.id + "/history",
  ]) {
    await api(path, undefined, { status: 404, actor: outsider });
  }
  const unseen = await api("/schedules/check-conflicts", slot(17), {
    actor: outsider,
  });
  assert.ok(!JSON.stringify(unseen).includes(s.id));
  await todo(
    "无权关联",
    { schedule_id: s.id },
    { actor: outsider, status: 404 },
  );
  await todo("错关联", { client_id: s.id }, { status: 404 });
  await todo("错关联", { followup_id: s.id }, { status: 404 });
  const linked = await todo("档期待办", { schedule_id: s.id });
  assert.equal(linked.schedule_title, s.title);
  await api("/todos/" + linked.id, undefined, { method: "DELETE" });
  assert.equal((await api("/schedules/" + s.id)).id, s.id);
});

test("schedules: reject direct quotes, invalid precision, impossible ranges and inexact cent products", async () => {
  const pricing = { mode: "hourly", unit_price: "123.45", quantity: "2.000" };
  for (const patch of [
    { quote_amount: "0.01" },
    { pricing: { ...pricing, unit_price: 123.45 } },
    { pricing: { ...pricing, quantity: "0" } },
    { pricing: { ...pricing, unit_price: "0.01", quantity: "0.001" } },
    { pricing: { ...pricing, unit_price: "1.234" } },
    { start_at: slot(18).end_at },
    { start_at: "2091-06-18T08:00:00" },
    {
      start_at: "2091-06-18T08:00:00.0000001Z",
      end_at: "2091-06-18T09:00:00Z",
    },
  ])
    await create(schedule(18, patch), { status: [400, 422] });
  const priced = await create(schedule(18, { pricing }));
  const { rows } = await db.query(
    `SELECT s.quote_amount,p.amount,p.unit_price,p.quantity FROM schedules s
    JOIN schedule_pricing_items p ON (s.id,s.user_id)=(p.schedule_id,p.user_id) WHERE s.id=$1`,
    [priced.id],
  );
  assert.deepEqual(rows, [
    {
      quote_amount: "246.90",
      amount: "246.90",
      unit_price: "123.45",
      quantity: "2.000",
    },
  ]);
});

test("clients: masked directory, audited owner detail, encrypted contact, conflict-safe follow-up draft and retained archive guards", async () => {
  const phone = "+12025550141",
    name = "now 客户校验",
    contact = "now 对接人";
  const customer = await api("/clients", { name, contact, phone });
  const directory = await api("/clients?q=" + encodeURIComponent(phone));
  assert.equal(directory.items[0].id, customer.id);
  assert.ok(!JSON.stringify(directory).includes(phone));
  assert.ok((await api("/clients/" + customer.id)).phone === phone);
  await api("/clients/" + customer.id, undefined, {
    actor: outsider,
    status: 404,
  });
  const followup = await api("/followups", {
    client_id: customer.id,
    client_name: name,
    content: "now 直播跟进",
    contact,
    phone,
    quote_amount: "399.25",
    currency: "HKD",
  });
  const convert = "/followups/" + followup.id + "/convert-to-schedule";
  await api(convert, {}, { actor: outsider, status: 404 });
  const drafts = await Promise.all([api(convert, {}), api(convert, {})]);
  assert.ok(drafts[0].draft_id && drafts[0].draft_id === drafts[1].draft_id);
  assert.equal(drafts[0].fields.quote_amount, "399.25");
  assert.equal(drafts[0].fields.currency, "HKD");
  assert.ok(drafts[0].fields.phone === phone);
  assert.equal(
    await api("/clients/" + customer.id, undefined, {
      method: "DELETE",
      status: 409,
    }),
    "CLIENT_IN_USE",
  );
  const copies = await db.query(
    `SELECT encrypted_contact,fields FROM schedule_drafts WHERE user_id=$1 AND followup_id=$2`,
    [owner.id, followup.id],
  );
  assert.equal(copies.rowCount, 1);
  assert.ok(
    copies.rows[0].encrypted_contact.length > 28 &&
      !JSON.stringify(copies.rows[0].fields).includes(phone),
  );
  assert.equal(
    (
      await db.query(
        "SELECT FROM client_commands WHERE user_id=$1 AND strpos(response::text,$2)>0",
        [owner.id, phone],
      )
    ).rowCount,
    0,
  );
  assert.ok(
    (
      await db.query(
        "SELECT FROM business_events WHERE user_id=$1 AND entity_id=$2 AND action='client_contact_viewed'",
        [owner.id, customer.id],
      )
    ).rowCount > 0,
  );
});

test("clients: multiple legitimate NUMERIC quotes may sum beyond one row's precision", async () => {
  const customer = await api("/clients", { name: "now 数值上限" });
  // The database fixture isolates the client's SUM contract from the schedule write handler.
  await db.query(
    `INSERT INTO schedules(user_id,client_id,title,status,category,start_at,end_at,source,currency,quote_amount)
    SELECT $1,$2,'now 数值上限','confirmed','直播',d,d+interval '1 hour','manual','CNY',9999999999999999.99
    FROM unnest(ARRAY['2091-06-20T10:00:00+08'::timestamptz,'2091-06-21T10:00:00+08'::timestamptz]) d`,
    [owner.id, customer.id],
  );
  const detail = await api("/clients/" + customer.id);
  assert.equal(detail.quotes[0].quote_amount, "19999999999999999.98");
});

async function leadDraft(label) {
  const contact = "now " + label + " 联系人",
    phone = "+12025550171";
  const customer = await api("/clients", {
    name: "now " + label + " 客户",
    contact,
    phone,
  });
  const lead = await api("/followups", {
    client_id: customer.id,
    client_name: customer.name,
    content: "now " + label + " 直播",
    contact,
    phone,
    quote_amount: "68.50",
    currency: "HKD",
    notes: "now 笔记",
  });
  const convert = "/followups/" + lead.id + "/convert-to-schedule";
  const draft = await api(convert, {});
  return { customer, lead, convert, draft, contact, phone };
}
const fromDraft = (draft, day) =>
  schedule(day, {
    title: draft.fields.title,
    source: "followup",
    draft_id: draft.draft_id,
    pricing: { mode: "per_event", unit_price: "68.50", quantity: "1" },
  });

test("conversion: failed acceptance leaves the draft intact, only one booking consumes the draft, contact stays protected", async () => {
  const { customer, lead, convert, draft, contact, phone } =
    await leadDraft("草稿");
  const booking = fromDraft(draft, 22);
  const reject = async (patch, status, error) =>
    assert.equal(await create({ ...booking, ...patch }, { status }), error);
  await reject({ pricing: undefined }, 409, "PRICE_REVIEW_REQUIRED");
  await reject({ client_id: randomUUID() }, 404, "RESOURCE_NOT_FOUND");
  await reject({ draft_id: randomUUID() }, 404, "RESOURCE_NOT_FOUND");
  await create(booking, { actor: outsider, status: 404 });
  const occupied = await create(schedule(22));
  await reject({}, 409, "SCHEDULE_CONFLICT");
  const state = async () =>
    (
      await db.query(
        `SELECT d.consumed_at,f.stage FROM schedule_drafts d JOIN business_followups f
    ON (d.followup_id,d.user_id)=(f.id,f.user_id) WHERE d.id=$1 AND f.id=$2 AND d.user_id=$3`,
        [draft.draft_id, lead.id, owner.id],
      )
    ).rows[0];
  assert.deepEqual(await state(), {
    consumed_at: null,
    stage: "initial_contact",
  });
  await api("/schedules/" + occupied.id + "/cancel", {});
  const responses = await Promise.all(
    [0, 1].map(() => create(booking, { status: [200, 409] })),
  );
  const winner = responses.find((x) => x.id);
  assert.ok(winner && responses.includes("DRAFT_CONSUMED"));
  assert.equal(winner.client_id, customer.id);
  assert.equal(winner.currency, "HKD");
  assert.equal(winner.quote_amount, "68.50");
  assert.ok(winner.phone === phone && winner.contact === contact);
  const saved = await state();
  assert.ok(saved.consumed_at && saved.stage === "converted");
  assert.equal(await api(convert, {}, { status: 409 }), "FOLLOWUP_CONVERTED");
  const rows = await db.query(
    "SELECT encrypted_contact FROM schedules WHERE draft_id=$1",
    [draft.draft_id],
  );
  assert.equal(rows.rowCount, 1);
  assert.ok(!rows.rows[0].encrypted_contact.includes(phone));
  assert.equal(
    (
      await db.query(
        "SELECT FROM client_commands WHERE user_id=$1 AND strpos(response::text,$2)>0",
        [owner.id, phone],
      )
    ).rowCount,
    0,
  );
  const listing = await api(
    "/schedules?q=" + encodeURIComponent(booking.title),
  );
  assert.ok(
    !JSON.stringify(listing).includes(phone) &&
      !JSON.stringify(listing).includes(contact),
  );
  const original = rows.rows[0].encrypted_contact;
  const changed = Buffer.from(original);
  changed[changed.length - 1] ^= 1;
  const swap = (bytes) =>
    db.query(
      "UPDATE schedules SET encrypted_contact=$1 WHERE id=$2 AND user_id=$3",
      [bytes, winner.id, owner.id],
    );
  await swap(changed);
  try {
    assert.equal(
      await api("/schedules/" + winner.id, undefined, { status: 503 }),
      "CONTACT_UNAVAILABLE",
    );
  } finally {
    await swap(original);
  }
  assert.ok((await api("/schedules/" + winner.id)).phone === phone);
});

test("conversion: repeated draft preparation and concurrent final booking never deadlock", async () => {
  const { lead, draft, convert } = await leadDraft("并发");
  const waiting = async (n) => {
    for (let i = 0; i < 100; i++) {
      const locks = await db.query(
        "SELECT DISTINCT pid FROM pg_locks WHERE NOT granted AND pid<>pg_backend_pid()",
      );
      if (locks.rowCount >= n) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail("expected waiting transactions: " + n);
  };
  // Hold only the test lead while both local HTTP writers reach the same business boundary.
  await db.query("BEGIN");
  let prep, commit;
  try {
    await db.query("SELECT FROM business_followups WHERE id=$1 FOR UPDATE", [
      lead.id,
    ]);
    prep = api(convert, {}, { status: [200, 409] });
    await waiting(1);
    commit = create(fromDraft(draft, 23), { status: [200, 409] });
    await waiting(2);
  } finally {
    await db.query("ROLLBACK");
  }
  const results = await Promise.allSettled([prep, commit]);
  for (const result of results)
    if (result.status === "rejected") throw result.reason;
  assert.ok(results[1].value.id);
  assert.equal(
    (
      await db.query("SELECT id FROM schedules WHERE draft_id=$1", [
        draft.draft_id,
      ])
    ).rowCount,
    1,
  );
});

test("schedules: unsupported civil dates fail validation without creating a booking", async () => {
  await create(schedule(24, { settlement_due: "0000-01-01" }), { status: 400 });
  assert.equal(
    (
      await db.query("SELECT FROM schedules WHERE user_id=$1 AND start_at=$2", [
        owner.id,
        slot(24).start_at,
      ])
    ).rowCount,
    0,
  );
});

test("schedules: nearby is configurable, filtered by ownership and never confused with overlap", async () => {
  const previous = process.env.SCHEDULE_NEARBY_MINUTES;
  const check = (start, options) =>
    api("/schedules/check-conflicts", slot(25, start, "14:00"), options);
  try {
    delete process.env.SCHEDULE_NEARBY_MINUTES;
    const booked = await create(schedule(25));
    const none = await check("12:10");
    assert.equal(none.nearbyThresholdMinutes, null);
    assert.equal(none.nearby.length, 0);
    process.env.SCHEDULE_NEARBY_MINUTES = "10";
    const warning = await check("12:10");
    assert.equal(warning.overlaps.length, 0);
    assert.equal(warning.nearby[0].id, booked.id);
    assert.equal(warning.nearby[0].gapMinutes, 10);
    assert.deepEqual(warning.context.before, warning.nearby);
    assert.equal((await check("12:11")).nearby.length, 0);
    assert.equal((await check("12:10", { actor: outsider })).nearby.length, 0);
    process.env.SCHEDULE_NEARBY_MINUTES = "invalid";
    assert.equal(await check("12:10", { status: 503 }), "SETTINGS_INVALID");
  } finally {
    if (previous === undefined) delete process.env.SCHEDULE_NEARBY_MINUTES;
    else process.env.SCHEDULE_NEARBY_MINUTES = previous;
  }
});

test("schedules: DELETE cancels and preserves history, closed work cannot be edited or block new work", async () => {
  const entry = await create(schedule(26, { status: "pending" }));
  const path = "/schedules/" + entry.id;
  const key = randomUUID();
  const remove = () => api(path, undefined, { method: "DELETE", key });
  assert.equal((await remove()).status, "cancelled");
  assert.equal((await remove()).status, "cancelled");
  for (const method of ["PATCH", "POST"]) {
    const url = method === "POST" ? path + "/update" : path;
    assert.equal(
      await api(url, { title: "now 已取消修改" }, { method, status: 409 }),
      "SCHEDULE_CLOSED",
    );
  }
  assert.deepEqual(await history(entry.id), ["pending", "cancelled"]);
  const stored = await db.query(
    "SELECT status,title FROM schedules WHERE id=$1",
    [entry.id],
  );
  assert.deepEqual(stored.rows, [{ status: "cancelled", title: entry.title }]);
  const replacement = await create(schedule(26));
  assert.notEqual(replacement.id, entry.id);
});

test("schedules: slot edits recheck conflicts and soft deletion cannot be reversed via update", async () => {
  await create(schedule(27));
  const rest = await api("/vacations", slot(28));
  const path = "/vacations/" + rest.id;
  await api(path, undefined, {
    actor: outsider,
    method: "DELETE",
    status: 404,
  });
  assert.equal(
    await api(path + "/update", slot(27), { status: 409 }),
    "SCHEDULE_UNAVAILABLE",
  );
  assert.equal(
    (await api("/schedules/check-conflicts", slot(28))).vacations[0].id,
    rest.id,
  );
  assert.deepEqual(await api(path, undefined, { method: "DELETE" }), {
    deleted: true,
  });
  await api(path, { notes: "now" }, { method: "PATCH", status: 404 });
  assert.deepEqual(
    (await api("/schedules/check-conflicts", slot(28))).vacations,
    [],
  );
  assert.ok((await create(schedule(28))).id);
  assert.equal(
    (
      await db.query(
        "SELECT FROM vacations WHERE id=$1 AND deleted_at IS NOT NULL",
        [rest.id],
      )
    ).rowCount,
    1,
  );
});

test("calendar: leap month, Sunday-first week, local day and detail agree across midnight and user boundaries", async () => {
  const setZone = (zone) =>
    db.query("UPDATE user_profiles SET timezone=$1 WHERE user_id=$2", [
      zone,
      owner.id,
    ]);
  const day = "2040-02-29";
  const march = "2040-03-01";
  const span = { start_at: day + "T15:45:00Z", end_at: day + "T16:15:00Z" };
  const noon = { start_at: day + "T02:00:00Z", end_at: day + "T03:00:00Z" };
  const at = async (period, date, actor = owner) =>
    api("/calendar/" + period + "?date=" + date, undefined, { actor });
  const ids = (record, kind) => record[kind].map((row) => row.id);
  try {
    await setZone("Asia/Shanghai");
    const show = await create(
      schedule(11, {
        ...span,
        title: "now 跨月",
        phone: "+12025550142",
        pricing: { mode: "hourly", unit_price: "131.00", quantity: "0.5" },
      }),
    );
    const cancelled = await create(
      schedule(11, { ...noon, title: "now 待取消" }),
    );
    await api("/schedules/" + cancelled.id + "/cancel", {});
    const availability = await api("/availability", span);
    const vacation = await api("/vacations", {
      start_at: day + "T14:00:00Z",
      end_at: day + "T15:00:00Z",
    });
    const one = await todo("零点前", { due_at: day + "T15:59:59.999Z" });
    const two = await todo("零点", { due_at: day + "T16:00:00Z" });
    const removed = await todo("日历移除", { due_at: noon.start_at });
    await api("/todos/" + removed.id, undefined, { method: "DELETE" });
    const month = await at("month", day);
    assert.equal(month.timezone, "Asia/Shanghai");
    assert.equal(month.days.length, 29);
    assert.equal(month.from, "2040-01-31T16:00:00.000Z");
    assert.equal(month.to, "2040-02-29T16:00:00.000Z");
    const week = await at("week", day);
    assert.deepEqual(
      week.days.map((d) => d.date),
      [
        "2040-02-26",
        "2040-02-27",
        "2040-02-28",
        day,
        march,
        "2040-03-02",
        "2040-03-03",
      ],
    );
    const shanghai = await at("day", day);
    assert.deepEqual(shanghai, await api("/calendar/date/" + day));
    const [last] = shanghai.days;
    assert.deepEqual(last, month.days.at(-1));
    assert.deepEqual(last, week.days[3]);
    assert.deepEqual(ids(last, "todos"), [one.id]);
    assert.deepEqual(ids(week.days[4], "todos"), [two.id]);
    assert.deepEqual(ids(last, "vacations"), [vacation.id]);
    assert.deepEqual(ids(week.days[4], "vacations"), []);
    for (const row of [last, week.days[4]]) {
      assert.deepEqual(ids(row, "schedules"), [show.id]);
      assert.deepEqual(ids(row, "availabilities"), [availability.id]);
      assert.equal(row.schedules[0].quote_amount, "65.50");
      assert.ok(
        !Object.hasOwn(row.schedules[0], "phone") &&
          !Object.hasOwn(row.schedules[0], "contact"),
      );
    }
    const empty = await at("week", day, outsider);
    for (const record of empty.days)
      for (const kind of ["todos", "schedules", "availabilities", "vacations"])
        assert.deepEqual(record[kind], []);
    await setZone("Asia/Tokyo");
    const tokyo = await at("day", march);
    assert.equal(tokyo.from, "2040-02-29T15:00:00.000Z");
    assert.equal(tokyo.to, "2040-03-01T15:00:00.000Z");
    assert.deepEqual(ids(tokyo.days[0], "schedules"), [show.id]);
    assert.deepEqual(ids(tokyo.days[0], "todos"), [one.id, two.id]);
    assert.deepEqual(ids(tokyo.days[0], "vacations"), []);
    assert.deepEqual(ids((await at("day", day)).days[0], "schedules"), []);
  } finally {
    await setZone("Asia/Shanghai");
  }
});

test("calendar: reject invalid date bounds, duplicate date keys, untrusted timezone and account selectors", async () => {
  // Shanghai's final local day still ends within UTC year 9999, but its Sunday-first week does not.
  const edge = await api("/calendar/day?date=9999-12-31");
  assert.equal(edge.to, "9999-12-31T16:00:00.000Z");
  for (const uri of [
    "month?date=2041-02-29",
    "date/0000-01-01",
    "week?date=9999-12-31",
    "week?date=2040-02-29&date=2040-02-28",
    "day?date=2040-02-29&timezone=Asia%2FTokyo",
    "date/2040-02-29?user_id=" + outsider.id,
  ]) {
    assert.equal(
      await api("/calendar/" + uri, undefined, { status: 400 }),
      "VALIDATION_ERROR",
    );
  }
  assert.equal(
    await api("/calendar/date/2040-02-29", undefined, {
      actor: null,
      status: 401,
    }),
    "AUTH_REQUIRED",
  );
});

const rangeInput = {
  from_date: "2052-02-28",
  to_date: "2052-03-01",
  start_time: "00:00",
  end_time: "24:00",
  notes: "now 全天",
};
const rangePath = "/availability/range";

test("range: reject local midnight outside representable UTC years before any write commits", async () => {
  const input = {
    ...rangeInput,
    from_date: "0001-01-01",
    to_date: "0001-01-01",
    notes: "now 纪年下界",
  };
  const key = randomUUID();
  const before = (
    await db.query("SELECT count(*) FROM business_events WHERE user_id=$1", [
      owner.id,
    ])
  ).rows[0];
  const result = await api(rangePath, input, { key, status: 400 });
  const { rowCount } = await db.query(
    "SELECT FROM availabilities WHERE user_id=$1 AND notes=$2",
    [owner.id, input.notes],
  );
  assert.equal(
    rowCount,
    0,
    "out-of-bounds range committed despite error " + result,
  );
  assert.equal(result, "INVALID_TIME_RANGE");
  assert.equal(
    (
      await db.query(
        "SELECT idempotency_key FROM client_commands WHERE user_id=$1 AND idempotency_key=$2",
        [owner.id, key],
      )
    ).rowCount,
    0,
  );
  assert.deepEqual(
    (
      await db.query("SELECT count(*) FROM business_events WHERE user_id=$1", [
        owner.id,
      ])
    ).rows[0],
    before,
  );
});

test("quote: all three modes return exact strings, never write and reject forged or rounded values", async () => {
  const { sdk, calls } = await wechatSdk();
  const body = {
    currency: "HKD",
    pricing: { mode: "hourly", unit_price: "123.36", quantity: "0.125" },
  };
  const read = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*) FROM schedules) bookings,(SELECT count(*) FROM schedule_pricing_items) lines,(SELECT count(*) FROM business_events) events",
      )
    ).rows;
  const prior = await read();
  for (const mode of ["hourly", "daily", "per_event"]) {
    const { data } = await sdk.quote(
      { ...body, pricing: { ...body.pricing, mode } },
      randomUUID(),
    );
    assert.deepEqual(data, { currency: "HKD", amount: "15.42" });
  }
  assert.deepEqual(calls[0], ["POST", "/api/v1/client/schedules/quote"]);
  const path = "/schedules/quote";
  await api(path, body, { actor: null, status: 401 });
  await api(path, body, { key: null, status: 400 });
  for (const patch of [
    { currency: "USD " },
    { pricing: { ...body.pricing, quantity: 2 } },
    { amount: "123.40" },
    { pricing: { ...body.pricing, unit_price: "1.234" } },
  ]) {
    assert.equal(
      await api(path, { ...body, ...patch }, { status: 400 }),
      "VALIDATION_ERROR",
    );
  }
  for (const [unit_price, quantity] of [
    ["0.01", "0.001"],
    ["9999999999999999.99", "2"],
  ]) {
    assert.equal(
      await api(
        path,
        { ...body, pricing: { mode: "per_event", unit_price, quantity } },
        { status: 400 },
      ),
      "INVALID_AMOUNT",
    );
  }
  assert.deepEqual(await read(), prior);
});

test("quote: currency groups follow filters, not result page, with exact sums beyond single-quote precision", async () => {
  const { sdk } = await wechatSdk();
  const q = "now 分币种 + 100%";
  const fixtures = [
    ["CNY", "9999999999999999.99"],
    ["USD", "0.01"],
    ["HKD", "28.25"],
    ["CNY", "0.01"],
    ["USD", "0.09"],
    ["HKD", null],
    ["USD", "1.25"],
  ];
  let cancel;
  for (const [index, [currency, price]] of fixtures.entries()) {
    const day = String(index + 1).padStart(2, "0");
    const { data } = await sdk.createSchedule(
      schedule(day, {
        title: q + " " + day,
        currency,
        pricing: price
          ? { mode: "per_event", unit_price: price, quantity: "1" }
          : null,
      }),
      randomUUID(),
    );
    cancel = data.id;
  }
  await sdk.cancelSchedule(cancel, randomUUID());
  const groups = [
    { currency: "CNY", amount: "10000000000000000.00" },
    { currency: "HKD", amount: "28.25" },
    { currency: "USD", amount: "0.10" },
  ];
  for (const page of [1, 4, 100]) {
    const { data } = await sdk.schedules({ q, page_size: 2, page });
    assert.equal(data.total, 7);
    assert.deepEqual(data.quotes, groups);
    if (page === 100) assert.deepEqual(data.items, []);
  }
  assert.deepEqual(
    (await sdk.schedules({ q, status: "cancelled" })).data.quotes,
    [],
  );
  assert.deepEqual(
    (
      await sdk.schedules({
        q,
        from: slot("02").start_at,
        to: slot("03").start_at,
      })
    ).data.quotes,
    [{ currency: "USD", amount: "0.01" }],
  );
  assert.deepEqual(
    (await api("/schedules", undefined, { actor: outsider })).quotes,
    [],
  );
});

test("range: 24:00 is end-only, per-day local boundaries include leap day, duplicates are atomic and audited", async () => {
  const { sdk, calls } = await wechatSdk();
  const key = randomUUID();
  const [first, second] = await Promise.all(
    [0, 1].map(() => sdk.availability.createRange(rangeInput, key)),
  );
  assert.deepEqual(first.data, second.data);
  assert.deepEqual(calls[0], ["POST", "/api/v1/client/availability/range"]);
  const { items } = first.data;
  assert.equal(items.length, 3);
  assert.deepEqual(
    items.map((row) => row.start_at),
    [
      "2052-02-27T16:00:00.000Z",
      "2052-02-28T16:00:00.000Z",
      "2052-02-29T16:00:00.000Z",
    ],
  );
  assert.equal(items.at(-1).end_at, "2052-03-01T16:00:00.000Z");
  assert.ok(
    items.every(
      (row) => Date.parse(row.end_at) - Date.parse(row.start_at) === 86400000,
    ),
  );
  const audit = await db.query(
    "SELECT entity_id FROM business_events WHERE entity_id=ANY($1::uuid[]) AND user_id=$2 AND action='availability.created'",
    [items.map((row) => row.id), owner.id],
  );
  assert.deepEqual(
    audit.rows.map((row) => row.entity_id).sort(),
    items.map((row) => row.id).sort(),
  );
  assert.equal(
    await api(
      rangePath,
      { ...rangeInput, notes: "now 其他" },
      { key, status: 409 },
    ),
    "IDEMPOTENCY_REPLAY",
  );
  await api(rangePath, rangeInput, { actor: null, status: 401 });
  await api(rangePath, rangeInput, { key: null, status: 400 });
  for (const patch of [
    { end_time: "24:01" },
    { start_time: "24:00" },
    { end_time: "00:00" },
    { start_time: "11:00", end_time: "10:00" },
    { from_date: "2052-03-02" },
    { to_date: "2053-02-28" },
    { timezone: "Asia/Tokyo" },
    { user_id: outsider.id },
  ]) {
    await api(rangePath, { ...rangeInput, ...patch }, { status: 400 });
  }
  const count = await db.query(
    "SELECT count(*)::int n FROM availabilities WHERE notes=$1 AND user_id=$2",
    [rangeInput.notes, owner.id],
  );
  assert.equal(count.rows[0].n, 3);
  const { data: patched } = await sdk.availability.update(
    items[0].id,
    { notes: "now 调整" },
    randomUUID(),
  );
  assert.equal(patched.notes, "now 调整");
  assert.deepEqual(calls.at(-1), [
    "POST",
    "/api/v1/client/availability/" + items[0].id + "/update",
  ]);
  await sdk.availability.remove(items[1].id, randomUUID());
  const { data: remaining } = await sdk.availability.list({
    from: items[0].start_at,
    to: items.at(-1).end_at,
  });
  assert.equal(remaining.total, 2);
});

test("range: exactly 366 local dates are accepted, Tokyo midnight survives new year", async () => {
  const setZone = (zone) =>
    db.query("UPDATE user_profiles SET timezone=$1 WHERE user_id=$2", [
      zone,
      owner.id,
    ]);
  try {
    await setZone("Asia/Tokyo");
    const input = {
      ...rangeInput,
      from_date: "2060-01-01",
      to_date: "2060-12-31",
      notes: "now 东京日历",
    };
    const { items } = await api(rangePath, input);
    assert.equal(items.length, 366);
    assert.equal(items[0].start_at, "2059-12-31T15:00:00.000Z");
    assert.equal(items.at(-1).end_at, "2060-12-31T15:00:00.000Z");
    assert.equal(
      await api(
        rangePath,
        { ...input, to_date: "2061-01-01" },
        { status: 400 },
      ),
      "INVALID_TIME_RANGE",
    );
  } finally {
    await setZone("Asia/Shanghai");
  }
});

test("duration: calendar clips midnight, unions duplicate free and vacation spans, removes work once, ignores cancelled schedules", async () => {
  const { sdk, calls } = await wechatSdk();
  const date = "2061-05-06";
  const period = (a, b) => ({
    start_at: date + "T" + a + "+08:00",
    end_at: date + "T" + b + "+08:00",
  });
  for (const value of [
    period("08:00:00", "15:00:00"),
    period("10:00:00", "18:00:00"),
  ])
    await sdk.availability.create(value, randomUUID());
  for (const value of [
    period("08:00:00", "09:00:00"),
    period("08:30:00", "09:30:00"),
  ])
    await sdk.vacations.create(value, randomUUID());
  const work = async (bounds) =>
    (
      await sdk.createSchedule(
        schedule(10, { ...bounds, title: "now 时长" }),
        randomUUID(),
      )
    ).data;
  const morning = await work(period("10:00:00", "11:00:30"));
  const preview = await sdk.checkConflicts(
    period("11:00:00", "11:15:00"),
    randomUUID(),
  );
  assert.equal(preview.data.overlaps[0].id, morning.id);
  assert.deepEqual(calls.at(-1), [
    "POST",
    "/api/v1/client/schedules/check-conflicts",
  ]);
  const late = await work({
    ...period("23:00:00", "23:59:59"),
    end_at: "2061-05-07T01:00:00+08:00",
  });
  const cancelled = await work(period("16:00:00", "17:00:00"));
  await sdk.cancelSchedule(cancelled.id, randomUUID());
  for (const view of ["month", "week", "day", "date"]) {
    const { data } = await (view === "date"
      ? sdk.calendarDate(date)
      : sdk.calendar(view, date));
    const day = data.days.find((d) => d.date === date);
    assert.equal(day.work_seconds, 7230);
    assert.equal(day.available_seconds, 26970);
    assert.equal(day.schedules.length, 2);
    assert.deepEqual(calls.at(-1), [
      "GET",
      "/api/v1/client/calendar/" + (view === "date" ? "date/" + date : view),
    ]);
  }
  const next = (await sdk.calendarDate("2061-05-07")).data.days[0];
  assert.equal(next.work_seconds, 3600);
  assert.equal(next.available_seconds, 0);
  assert.equal(next.schedules[0].id, late.id);
  const another = (
    await api("/calendar/date/" + date, undefined, { actor: outsider })
  ).days[0];
  assert.equal(another.work_seconds + another.available_seconds, 0);
});
