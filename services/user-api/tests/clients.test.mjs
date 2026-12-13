import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import pg from "pg";
import { cluster } from "../scripts/database.mjs";
import { createApp } from "../apps/api/dist/main.js";
import { openContact, sealContact } from "../apps/api/dist/contact-cipher.js";

let server, db, app, owner, other, base;
const suffix = () => randomBytes(4).toString("hex").toUpperCase();
const contactKey = randomBytes(32).toString("hex");
const contact = {
  contact: "now 联系",
  phone: "202-555-0123",
  wechat: "now_test_channel",
  email: "now@example.invalid",
};

async function identity(nickname) {
  const token = randomBytes(32).toString("base64url");
  const {
    rows: [user],
  } = await db.query("INSERT INTO users(root_code) VALUES ($1) RETURNING id", [
    suffix(),
  ]);
  await db.query("INSERT INTO user_profiles(user_id,nickname) VALUES ($1,$2)", [
    user.id,
    nickname,
  ]);
  await db.query(
    "INSERT INTO user_channel_accounts(user_id,channel,channel_account_code) VALUES ($1,'wechat',$2)",
    [user.id, "wx_" + suffix()],
  );
  await db.query(
    `WITH i AS (INSERT INTO user_installations(user_id,channel,device_hash)
    VALUES($1,'wechat',$2) RETURNING id)
    INSERT INTO user_sessions(user_id,installation_id,token_hash,expires_at)
    SELECT $1,id,$3,now()+interval '10 minutes' FROM i`,
    [user.id, randomBytes(32), createHash("sha256").update(token).digest()],
  );
  return { ...user, token };
}
before(async () => {
  server = await cluster();
  process.env.DATABASE_URL = server.url;
  process.env.CONTACT_ENCRYPTION_KEY = contactKey;
  db = new pg.Pool({ connectionString: server.url });
  owner = await identity("now");
  other = await identity(null);
  app = await createApp();
  await app.listen(0, "127.0.0.1");
  base = (await app.getUrl()) + "/api/v1/client/";
});
after(async () => {
  try {
    if (owner)
      for (const table of [
        "clients",
        "client_contacts",
        "business_followups",
        "followup_logs",
        "schedule_drafts",
        "schedules",
        "client_commands",
        "business_events",
      ]) {
        assert.equal(
          (
            await db.query(
              "SELECT 1 FROM " + table + " WHERE user_id<>$1 LIMIT 1",
              [owner.id],
            )
          ).rowCount,
          0,
          table,
        );
      }
  } finally {
    try {
      await app?.close();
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
    method = body ? "POST" : "GET",
    actor = owner,
    key = randomUUID(),
    status = 200,
  } = {},
) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body && { "content-type": "application/json" }),
      ...(actor && { authorization: "Bearer " + actor.token }),
      ...(method !== "GET" && key && { "idempotency-key": key }),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  const out = await res.json();
  assert.equal(
    res.status,
    status,
    method + " " + path + " " + res.status + " " + out.error?.code,
  );
  assert.equal(res.headers.get("x-request-id"), out.request_id);
  assert.ok(
    !JSON.stringify(out).includes(owner.id) &&
      !JSON.stringify(out).includes(other.id),
  );
  return res.ok ? out.data : out.error.code;
}

test("contact AES-GCM binds owner, row and entity, and rejects missing or reused keys", async () => {
  const id = randomUUID();
  const bytes = sealContact(owner.id, id, "client", contact);
  assert.deepEqual(openContact(owner.id, id, "client", bytes), contact);
  for (const [user, entry, kind] of [
    [other.id, id, "client"],
    [owner.id, randomUUID(), "client"],
    [owner.id, id, "draft"],
  ]) {
    assert.throws(() => openContact(user, entry, kind, bytes), {
      code: "CONTACT_UNAVAILABLE",
    });
  }
  bytes[28] ^= 1;
  assert.throws(() => openContact(owner.id, id, "client", bytes), {
    code: "CONTACT_UNAVAILABLE",
  });
  delete process.env.CONTACT_ENCRYPTION_KEY;
  try {
    assert.equal(
      await api("clients", { name: "now 未写入", ...contact }, { status: 503 }),
      "CONTACT_UNAVAILABLE",
    );
    process.env.CONTACT_ENCRYPTION_KEY = contactKey;
    process.env.IDENTITY_LOOKUP_KEY = contactKey;
    assert.throws(() => sealContact(owner.id, id, "client", contact), {
      code: "CONTACT_UNAVAILABLE",
    });
  } finally {
    process.env.CONTACT_ENCRYPTION_KEY = contactKey;
    delete process.env.IDENTITY_LOOKUP_KEY;
  }
  assert.equal((await db.query("SELECT FROM clients")).rowCount, 0);
});

test("client search, edit and archive/restore protect contacts and isolate command receipts", async () => {
  await api("clients", undefined, { actor: null, status: 401 });
  await api("clients", { name: "now", user_id: other.id }, { status: 400 });
  await api("clients", { name: "now" }, { status: 400, key: null });
  const payload = { name: "now 示例", ...contact, notes: "测试结算偏好" };
  const key = randomUUID();
  const [item, again] = await Promise.all([
    api("clients", payload, { key }),
    api("clients", payload, { key }),
  ]);
  assert.deepEqual(item, again);
  assert.equal(item.email, contact.email);
  assert.equal(item.phone, contact.phone);
  const path = "clients/" + item.id;
  await api("clients", { ...payload, name: "now 重放" }, { key, status: 409 });
  for (const q of ["示例", "联系", "55501"]) {
    const list = await api("clients?q=" + encodeURIComponent(q));
    assert.equal(list.active_count, 1);
    assert.equal(list.archived_count, 0);
    assert.equal(list.items[0].phone, "202****0123");
    assert.ok(!list.items[0].email && !list.items[0].wechat);
  }
  await api(path, undefined, { actor: other, status: 404 });
  await api(
    path,
    { contact: "now" },
    { actor: other, method: "PATCH", status: 404 },
  );
  await api(path, undefined, { actor: other, method: "DELETE", status: 404 });
  await api(path + "/restore", {}, { actor: other, status: 404 });
  const a = await api(path, { contact: "now 新联系人" }, { method: "PATCH" });
  assert.equal(a.phone, contact.phone);
  const b = await api(path + "/update", { wechat: "" });
  assert.equal(b.wechat, "");
  assert.equal(b.contact, "now 新联系人");
  assert.equal(
    (await api(path, undefined, { method: "DELETE" })).status,
    "archived",
  );
  const archived = await api("clients?status=archived");
  assert.equal(archived.active_count, 0);
  assert.equal(archived.archived_count, 1);
  assert.equal((await api(path + "/restore", {})).status, "active");
  const {
    rows: [proof],
  } = await db.query(
    `SELECT c.encrypted_contact,k.response FROM client_contacts c
    JOIN client_commands k ON k.user_id=c.user_id AND k.idempotency_key=$1 WHERE c.client_id=$2`,
    [key, item.id],
  );
  assert.equal(proof.response, item.id);
  assert.ok(!proof.encrypted_contact.includes(contact.phone));
  assert.equal(
    openContact(owner.id, item.id, "client", proof.encrypted_contact).email,
    contact.email,
  );
});

test("history separates quotes by currency, rejects archival with schedules and never fabricates cash totals", async () => {
  const client = await api("clients", { name: "now 历史" });
  for (const [currency, amount] of [
    ["CNY", "0.10"],
    ["CNY", "0.20"],
    ["USD", "99.00"],
  ]) {
    await db.query(
      `INSERT INTO schedules(user_id,client_id,title,category,status,start_at,end_at,source,currency,quote_amount)
    VALUES($1,$2,'now 历史','直播','completed',now()-interval '2 days',now()-interval '1 day','manual',$3,$4)`,
      [owner.id, client.id, currency, amount],
    );
  }
  const data = await api("clients/" + client.id);
  assert.equal(data.collaboration_count, 3);
  assert.equal(data.history.length, 3);
  assert.deepEqual(data.quotes, [
    {
      currency: "CNY",
      quote_amount: "0.30",
      received: "0.00",
      outstanding: "0.30",
    },
    {
      currency: "USD",
      quote_amount: "99.00",
      received: "0.00",
      outstanding: "99.00",
    },
  ]);
  assert.equal(
    await api("clients/" + client.id, undefined, {
      method: "DELETE",
      status: 409,
    }),
    "CLIENT_IN_USE",
  );
});

test("follow-up creation, logs, draft conversion, duplicate calls, consumption and deletion use live owned records", async () => {
  const client = await api("clients", { name: "now 合作" });
  const values = {
    client_name: client.name,
    client_id: client.id,
    content: "now 直播",
    quote_amount: "888.50",
    phone: contact.wechat,
    contact: contact.contact,
  };
  for (const extra of [
    { quote_amount: 1.25 },
    { quote_amount: "0.001" },
    { stage: "converted" },
    { next_followup_at: "2032-02-29T15:59:59.9999999Z" },
  ]) {
    await api("followups", { ...values, ...extra }, { status: 400 });
  }
  await api("followups", values, { actor: other, status: 404 });
  const item = await api("followups", values);
  assert.equal(item.logs[0].method, "created");
  assert.equal(item.stage, "initial_contact");
  const path = "followups/" + item.id;
  await api("clients/" + client.id, undefined, {
    method: "DELETE",
    status: 409,
  });
  await api(path, undefined, { actor: other, status: 404 });
  await api(path + "/convert-to-schedule", {}, { actor: other, status: 404 });
  await api(
    path,
    { content: "now 编辑" },
    { actor: other, method: "PATCH", status: 404 },
  );
  await api(path, undefined, { method: "DELETE", actor: other, status: 404 });
  await api(path, { stage: "negotiating" }, { method: "PATCH" });
  const edited = await api(path + "/update", { notes: "now 备注" });
  assert.equal(edited.stage, "negotiating");
  const log = {
    method: "wechat",
    summary: "now 沟通",
    stage_after: "deposit_pending",
    next_followup_at: "2032-02-29T15:59:59.999Z",
  };
  await api(path + "/logs", log, { actor: other, status: 404 });
  const key = randomUUID();
  const [lead, duplicate] = await Promise.all([
    api(path + "/logs", log, { key }),
    api(path + "/logs", log, { key }),
  ]);
  assert.deepEqual(lead, duplicate);
  assert.equal(lead.log_count, 2);
  assert.equal(lead.logs[0].summary, log.summary);
  const list = await api("followups?stage=deposit_pending&page_size=1");
  assert.equal(list.total, 1);
  assert.notEqual(list.items[0].phone, values.phone);
  const draft = () => api(path + "/convert-to-schedule", {});
  const [d1, d2] = await Promise.all([draft(), draft()]);
  assert.deepEqual(d1, d2);
  assert.equal(d1.fields.title, values.content);
  assert.equal(d1.fields.client_id, client.id);
  assert.equal(d1.fields.phone, values.phone);
  assert.equal(d1.fields.quote_amount, "888.50");
  assert.equal(d1.fields.next_followup_at, log.next_followup_at);
  assert.equal(Object.hasOwn(d1.fields, "start_at"), false);
  const {
    rows: [stored],
    rowCount,
  } = await db.query("SELECT * FROM schedule_drafts WHERE followup_id=$1", [
    item.id,
  ]);
  assert.equal(rowCount, 1);
  assert.equal(stored.consumed_at, null);
  assert.ok(!JSON.stringify(stored.fields).includes(values.phone));
  assert.equal(
    openContact(owner.id, d1.draft_id, "draft", stored.encrypted_contact).phone,
    values.phone,
  );
  assert.equal(
    (await db.query("SELECT FROM schedules WHERE draft_id=$1", [d1.draft_id]))
      .rowCount,
    0,
  );
  assert.equal(
    (
      await db.query(
        "SELECT FROM client_commands WHERE response::text LIKE $1",
        ["%" + values.phone + "%"],
      )
    ).rowCount,
    0,
  );
  await api(path, undefined, { method: "DELETE", status: 409 });
  await db.query(
    "UPDATE schedule_drafts SET consumed_at=clock_timestamp() WHERE id=$1",
    [d1.draft_id],
  );
  assert.equal(
    await api(path + "/convert-to-schedule", {}, { status: 409 }),
    "FOLLOWUP_CONVERTED",
  );
  await assert.rejects(
    db.query("UPDATE followup_logs SET summary='now' WHERE followup_id=$1", [
      item.id,
    ]),
    { code: "23514" },
  );
  const removable = await api("followups", {
    client_name: client.name,
    content: "now 临时",
  });
  assert.deepEqual(
    await api("followups/" + removable.id, undefined, { method: "DELETE" }),
    { deleted: true },
  );
  await api("followups/" + removable.id, undefined, { status: 404 });
  assert.equal(
    (
      await db.query(
        "SELECT FROM business_events WHERE action='followup_logged' AND entity_id=$1",
        [item.id],
      )
    ).rowCount,
    1,
  );
});
