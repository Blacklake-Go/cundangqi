import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { before, after, test } from "node:test";
import pg from "pg";
import { cluster } from "../scripts/database.mjs";
import { createApp } from "../apps/api/dist/main.js";

let server, db, app, url, owner, outsider;
const randomCode = () => randomBytes(4).toString("hex").toUpperCase();
async function session(nickname) {
  const user = (
    await db.query("INSERT INTO users(root_code) VALUES($1) RETURNING id", [
      randomCode(),
    ])
  ).rows[0].id;
  await db.query(
    "INSERT INTO user_profiles(user_id,nickname,timezone) VALUES ($1,$2,'Asia/Tokyo')",
    [user, nickname],
  );
  await db.query(
    "INSERT INTO user_channel_accounts(user_id,channel,channel_account_code) VALUES($1,'wechat',$2)",
    [user, "wx_" + randomCode()],
  );
  const token = randomBytes(32).toString("base64url");
  await db.query(
    `WITH i AS (INSERT INTO user_installations(user_id,channel,device_hash)
    VALUES($1,'wechat',$2) RETURNING id)
    INSERT INTO user_sessions(user_id,installation_id,token_hash,expires_at)
    SELECT $1,id,$3,now()+interval '10 minutes' FROM i`,
    [user, randomBytes(32), createHash("sha256").update(token).digest()],
  );
  return { id: user, token };
}

before(async () => {
  server = await cluster();
  process.env.DATABASE_URL = server.url;
  db = new pg.Pool({ connectionString: server.url });
  owner = await session("now");
  outsider = await session(null);
  app = await createApp();
  await app.listen(0, "127.0.0.1");
  url = (await app.getUrl()) + "/api/v1/client/todos";
});
after(async () => {
  try {
    await app?.close();
    await db?.end();
  } finally {
    await server?.stop();
  }
});

async function send(
  method,
  path = "",
  body,
  expected = 200,
  account = owner,
  key = randomUUID(),
) {
  const response = await fetch(url + path, {
    method,
    headers: {
      ...(account && { authorization: "Bearer " + account.token }),
      ...(key && method !== "GET" && { "idempotency-key": key }),
      ...(body !== undefined && { "content-type": "application/json" }),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  const result = await response.json();
  assert.equal(
    response.status,
    expected,
    method + " " + path + " " + response.status + " " + result.error?.code,
  );
  assert.ok(
    result.request_id &&
      response.headers.get("x-request-id") === result.request_id,
  );
  return response.ok ? result.data : result.error.code;
}

test("todos reject forged ownership, missing auth/key, invalid dates, impossible reminders and malformed filters", async () => {
  assert.equal(await send("GET", "", undefined, 401, null), "AUTH_REQUIRED");
  await send("POST", "", { title: "now" }, 400, owner, null);
  for (const body of [
    { title: " " },
    { title: "now", user_id: outsider.id },
    { title: "now", status: "done" },
    { title: "now", due_at: "2028-02-31T18:00:00Z" },
    { title: "now", reminder: "09:00" },
    { title: "now", due_at: "2029-01-01T18:00:00" },
    { title: "now", due_at: "2029-01-01T18:00:00+18:00" },
    { title: "now", note: "\0" },
  ]) {
    assert.equal(await send("POST", "", body, 400), "VALIDATION_ERROR");
  }
  for (const query of [
    "state=other",
    "page_size=101",
    "page=-2",
    "priority=hack",
    "date=2027-02-29",
    "user_id=x",
  ])
    await send("GET", "?" + query, undefined, 400);
  await send("GET", "/invalid", undefined, 400);
  assert.equal((await send("GET")).total, 0);
});

test("concurrent create is idempotent and the stored UTC deadline drives local day, search, priority and pagination", async () => {
  const key = randomUUID();
  const input = {
    title: "  now Alpha 100%  ",
    category: "work",
    priority: "medium",
    note: "只供测试",
    due_at: "2099-01-01T15:00:00Z",
    reminder: "09:00",
  };
  const [first, duplicate] = await Promise.all([
    send("POST", "", input, 200, owner, key),
    send("POST", "", input, 200, owner, key),
  ]);
  assert.deepEqual(first, duplicate);
  assert.equal(first.title, "now Alpha 100%");
  assert.equal(first.remind_at, "2099-01-02T00:00:00.000Z");
  assert.equal(first.due_at, "2099-01-01T15:00:00.000Z");
  assert.equal(first.state, "pending");
  assert.equal(Object.hasOwn(first, "user_id"), false);
  await send("POST", "", { ...input, title: "now Beta" }, 409, owner, key);
  const old = await send("POST", "", {
    title: "now Beta",
    due_at: "2020-01-02T10:00:00+09:00",
    reminder: "30m",
  });
  assert.equal(old.remind_at, "2020-01-02T00:30:00.000Z");
  assert.equal(old.state, "overdue");
  const page = await send("GET", "?page=1&page_size=1&sort=due_desc");
  assert.equal(page.total, 2);
  assert.equal(page.overdue_count, 1);
  assert.deepEqual(page.items, [first]);
  const empty = await send("GET", "?page=5&page_size=1");
  assert.equal(empty.total, 2);
  assert.deepEqual(empty.items, []);
  for (const query of [
    "q=alpha",
    "q=%25",
    "q=工作安排",
    "date=2099-01-02&priority=medium&category=work",
    "state=pending",
  ])
    assert.deepEqual((await send("GET", "?" + query)).items, [first]);
  assert.equal((await send("GET", "?date=2099-01-01")).total, 0);
  assert.deepEqual((await send("GET", "?state=overdue")).items, [old]);
  assert.equal((await send("GET", "", undefined, 200, outsider)).total, 0);
  for (const [method, path, body] of [
    ["GET", ""],
    ["PATCH", "", { title: "now" }],
    ["POST", "/complete", { completed: true }],
    ["DELETE", ""],
  ])
    assert.equal(
      await send(method, "/" + first.id + path, body, 404, outsider),
      "RESOURCE_NOT_FOUND",
    );
  assert.deepEqual(await send("GET", "/" + first.id), first);
});

test("partial updates merge under lock, reminders can clear, and completion is reversible without duplicate events", async () => {
  const item = await send("POST", "", {
    title: "now 状态测试",
    due_at: "2099-01-01T16:30:00Z",
    reminder: "1h",
  });
  const path = "/" + item.id;
  assert.equal(item.remind_at, "2099-01-01T15:30:00.000Z");
  await send("PATCH", path, {}, 400);
  await send("PATCH", path, { due_at: null }, 400);
  await Promise.all([
    send("PATCH", path, { priority: "normal" }),
    send("POST", path + "/update", { title: "now 修订" }),
  ]);
  const edited = await send("PATCH", path, { due_at: null, reminder: "none" });
  assert.equal(edited.title, "now 修订");
  assert.equal(edited.priority, "normal");
  assert.equal(edited.remind_at, null);
  for (const id of ["schedule_id", "client_id", "followup_id"])
    await send("PATCH", path, { [id]: randomUUID() }, 404);
  const done = await send("POST", path + "/complete", { completed: true });
  assert.equal(done.state, "done");
  assert.ok(done.completed_at);
  assert.deepEqual(
    await send("POST", path + "/complete", { completed: true }),
    done,
  );
  const reopened = await send("POST", path + "/complete", { completed: false });
  assert.equal(reopened.status, "todo");
  assert.equal(reopened.completed_at, null);
  assert.deepEqual(await send("DELETE", path), { deleted: true });
  await send("GET", path, undefined, 404);
  await send("POST", path + "/complete", { completed: false }, 404);
  const events = await db.query(
    "SELECT event_type FROM todo_status_events WHERE todo_id=$1 ORDER BY created_at",
    [item.id],
  );
  assert.deepEqual(
    events.rows.map((r) => r.event_type),
    [
      "created",
      "updated",
      "updated",
      "updated",
      "completed",
      "reopened",
      "deleted",
    ],
  );
  await assert.rejects(
    db.query(
      "UPDATE todo_status_events SET event_type='deleted' WHERE todo_id=$1",
      [item.id],
    ),
    { code: "23514" },
  );
  assert.equal(
    (
      await db.query(
        "SELECT FROM todos WHERE id=$1 AND deleted_at IS NOT NULL",
        [item.id],
      )
    ).rowCount,
    1,
  );
});

test("bulk completion is atomic and deadlock-safe even for reversed overlapping requests", async () => {
  const ids = await Promise.all(
    ["A", "B"].map(
      async (title) =>
        (await send("POST", "", { title: "now 批量 " + title })).id,
    ),
  );
  const bulk = (ids) => send("POST", "/bulk-complete", { ids });
  await send("POST", "/bulk-complete", { ids: [...ids, randomUUID()] }, 404);
  await send("POST", "/bulk-complete", { ids }, 404, outsider);
  await send(
    "POST",
    "/bulk-complete",
    { ids: [ids[0], ids[0].toUpperCase()] },
    400,
  );
  for (const id of ids)
    assert.equal((await send("GET", "/" + id)).status, "todo");
  const counts = await Promise.all([bulk(ids), bulk([...ids].reverse())]);
  assert.deepEqual(counts.map((x) => x.updated).sort(), [0, 2]);
  const filtered = await send("GET", "?state=done&q=批量");
  assert.equal(filtered.done_count, 2);
  assert.equal(filtered.total, 2);
  assert.equal(
    (
      await db.query(
        "SELECT FROM todo_status_events WHERE todo_id=ANY($1::uuid[]) AND event_type='completed'",
        [ids],
      )
    ).rowCount,
    2,
  );
  assert.equal(
    (await db.query("SELECT FROM todos WHERE user_id<>$1", [owner.id]))
      .rowCount,
    0,
  );
});

test("only live owned relations can be attached, deleting a todo preserves its business records", async () => {
  const {
    rows: [client],
  } = await db.query(
    "INSERT INTO clients(user_id,name) VALUES($1,'now 客户') RETURNING id",
    [owner.id],
  );
  const {
    rows: [followup],
  } = await db.query(
    `INSERT INTO business_followups(user_id,client_id,client_name,content,stage)
   VALUES($1,$2,'now 客户','now 跟进','initial_contact') RETURNING id`,
    [owner.id, client.id],
  );
  const {
    rows: [schedule],
  } = await db.query(
    `INSERT INTO schedules(user_id,title,category,status,start_at,end_at,client_id,source,currency)
   VALUES($1,'now 档期','商务通告','pending',now(),now()+interval '1 hour',$2,'manual','CNY') RETURNING id`,
    [owner.id, client.id],
  );
  const refs = {
    schedule_id: schedule.id,
    followup_id: followup.id,
    client_id: client.id,
  };
  for (const [field, value] of Object.entries(refs)) {
    await send("POST", "", { title: "now", [field]: value }, 404, outsider);
  }
  const todo = await send("POST", "", { title: "now 关联校验", ...refs });
  assert.equal(todo.schedule_title, "now 档期");
  assert.equal(todo.client_name, "now 客户");
  assert.equal(todo.followup_id, followup.id);
  await send("DELETE", "/" + todo.id);
  const { rowCount } = await db.query(
    `SELECT FROM schedules s JOIN clients c ON s.client_id=c.id AND s.user_id=c.user_id
   JOIN business_followups f ON f.client_id=c.id AND f.user_id=c.user_id
   WHERE s.id=$1 AND f.id=$2 AND c.id=$3 AND s.deleted_at IS NULL AND c.deleted_at IS NULL AND f.deleted_at IS NULL`,
    [schedule.id, followup.id, client.id],
  );
  assert.equal(rowCount, 1);
  await db.query("UPDATE business_followups SET deleted_at=now() WHERE id=$1", [
    followup.id,
  ]);
  await send("POST", "", { title: "now", ...refs }, 404);
  assert.equal(
    (await db.query("SELECT FROM todos WHERE user_id<>$1", [owner.id]))
      .rowCount,
    0,
  );
});

test("rollback refuses to discard a nonempty todo history", async () => {
  const { readFileSync } = await import("node:fs");
  const tx = await db.connect();
  try {
    await tx.query("BEGIN");
    await assert.rejects(
      tx.query(readFileSync("database/migrations/006-todos.down.sql", "utf8")),
      /rollback refused/,
    );
  } finally {
    await tx.query("ROLLBACK");
    tx.release();
  }
  assert.ok(
    (await db.query("SELECT FROM todo_status_events LIMIT 1")).rowCount,
  );
});
