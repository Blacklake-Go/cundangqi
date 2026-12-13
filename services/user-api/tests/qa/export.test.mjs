import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { before, after, test } from "node:test";
import pg from "pg";
import { cluster } from "../../scripts/database.mjs";

const path = "/accounting/exports";
const period = { from: "2024-02-29", to: "2024-03-01" };
const input = { ...period, format: "csv" };
const text = 'now, "跨月" & <预约>';
const multiline = 'now 备注, "第一行"\n第二行';
const prefixed = ["=1+1", "+1234", "-12", "@now"];
const opaque = () => randomBytes(32).toString("base64url");
const suffix = () => randomBytes(4).toString("hex").toUpperCase();
let db, clusterInfo, app, base, owner, other, schedule;
async function identity(name) {
  const bearer = opaque();
  const {
    rows: [{ id }],
  } = await db.query("INSERT INTO users(root_code) VALUES ($1) RETURNING id", [suffix()]);
  await db.query(
    "INSERT INTO user_channel_accounts(user_id,channel,channel_account_code) VALUES($1,'wechat',$2)",
    [id, "wx_" + suffix()],
  );
  await db.query(
    "INSERT INTO user_profiles(user_id,nickname,onboarding_completed_at) VALUES($1,$2,now())",
    [id, name],
  );
  await db.query(
    `WITH i AS (INSERT INTO user_installations(user_id,channel,device_hash) VALUES($1,'wechat',$2) RETURNING id)
 INSERT INTO user_sessions(user_id,installation_id,token_hash,expires_at)
 SELECT $1,id,$3,now()+interval '10 minutes' FROM i`,
    [id, randomBytes(32), createHash("sha256").update(bearer).digest()],
  );
  return { id, bearer };
}
async function request(
  endpoint,
  { actor = owner, body, key = randomUUID(), status = 200, file = false } = {},
) {
  const response = await fetch(base + endpoint, {
    method: body ? "POST" : "GET",
    headers: {
      ...(actor && { authorization: "Bearer " + actor.bearer }),
      ...(body && { "content-type": "application/json" }),
      ...(body && key && { "idempotency-key": key }),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
    redirect: "error",
  });
  assert.equal(response.status, status, endpoint + " status");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.ok(response.headers.get("x-request-id"));
  if (file) {
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.ok(bytes.length > 0);
    return { bytes, headers: response.headers };
  }
  const result = await response.json();
  assert.equal(result.request_id, response.headers.get("x-request-id"));
  assert.deepEqual(Object.keys(result).sort(), [response.ok ? "data" : "error", "request_id"]);
  return response.ok ? result.data : result.error.code;
}
const create = (body, options = {}) => request(path, { body, ...options });
const statusOf = (id, options) => request(path + "/" + id, options);
const download = (id, options = {}) => request(path + "/" + id + "/file", { file: true, ...options });
async function ready(job) {
  assert.equal(job.status, "pending");
  assert.equal(job.rows, null);
  for (let attempt = 0; attempt < 40; attempt++) {
    await delay(120);
    const next = await statusOf(job.id);
    assert.equal(next.id, job.id);
    assert.equal(next.format, job.format);
    if (next.status === "pending") continue;
    assert.equal(next.status, "ready");
    assert.ok(Number.isSafeInteger(next.rows) && next.rows >= 0);
    assert.ok(Date.parse(next.expires_at) > Date.now());
    return next;
  }
  assert.fail("export did not become ready before the polling budget expired");
}
async function log(kind, occurred_on, title, amount, currency, extra = {}) {
  return request("/accounting/" + kind, {
    body: {
      title,
      amount,
      currency,
      occurred_on,
      category: kind === "income" ? "肖像/版权费" : "交通差旅",
      method: "bank",
      ...extra,
    },
  });
}
before(async () => {
  clusterInfo = await cluster();
  process.env.DATABASE_URL = clusterInfo.url;
  db = new pg.Client({ connectionString: clusterInfo.url });
  await db.connect();
  owner = await identity("now");
  other = await identity(null);
  const { createApp } = await import("../../apps/api/dist/main.js");
  app = await createApp();
  await app.listen(0, "127.0.0.1");
  base = (await app.getUrl()) + "/api/v1/client";
  schedule = await request("/schedules", {
    body: {
      title: "now 档期",
      category: "直播",
      status: "confirmed",
      currency: "CNY",
      pricing: { mode: "per_event", unit_price: "300.00", quantity: "1" },
      start_at: "2024-02-29T01:00:00Z",
      end_at: "2024-02-29T02:00:00Z",
    },
  });
  await log("income", "2024-02-28", "now 区间以前", "811.00", "CNY");
  await log("expense", "2024-03-02", "now 区间以后", "912.00", "CNY");
  await log("income", period.from, text, "100.01", "CNY", {
    notes: multiline,
    schedule_id: schedule.id,
  });
  await log("expense", period.to, "now 车费", "2.03", "CNY", { schedule_id: schedule.id });
  await log("income", period.to, "now 外币", "19.85", "USD");
  for (const prefix of prefixed)
    await log("expense", period.from, prefix, "0.01", "CNY", { notes: prefix + " 备注" });
});
after(async () => {
  try {
    if (other)
      for (const table of ["transactions", "payment_records", "export_jobs", "client_commands"]) {
        assert.equal(
          (await db.query("SELECT FROM " + table + " WHERE user_id<>$1 LIMIT 1", [owner.id])).rowCount,
          0,
        );
      }
  } finally {
    try {
      await Promise.all([db?.end(), app?.close()]);
    } finally {
      await clusterInfo?.stop();
    }
  }
});

// An independent reader parses the serialized response, never the generator's own row objects.
function inspect(bytes, format) {
  return JSON.parse(
    execFileSync(
      "python3",
      [
        "-c",
        String.raw`
import csv, io, json, posixpath, sys, zipfile
from xml.etree import ElementTree as xml
payload = sys.stdin.buffer.read()
if sys.argv[1] == "csv":
    reader = csv.reader(io.StringIO(payload.decode("utf-8-sig"), newline=""), strict=True)
    print(json.dumps(list(reader)))
else:
    with zipfile.ZipFile(io.BytesIO(payload)) as archive:
        assert archive.testzip() is None
        names = archive.namelist()
        assert "[Content_Types].xml" in names and "_rels/.rels" in names
        assert not any("vbaProject" in name or "externalLinks/" in name for name in names)
        for name in names:
            if name.endswith((".xml", ".rels")):
                root = xml.fromstring(archive.read(name))
                if name.endswith(".rels"):
                    assert not any(rel.get("TargetMode") == "External" for rel in root)
        workbook = xml.fromstring(archive.read("xl/workbook.xml"))
        refs = xml.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
        targets = {item.get("Id"): item.get("Target") for item in refs}
        strings = []
        if "xl/sharedStrings.xml" in names:
            root=xml.fromstring(archive.read("xl/sharedStrings.xml"))
            strings=["".join(t.text or "" for t in si.findall(".//{*}t")) for si in root]
        result = {}
        for sheet in workbook.findall("./{*}sheets/{*}sheet"):
            ref=next(k for k in sheet.attrib if k.endswith("}id"))
            name=posixpath.normpath(posixpath.join("xl",targets[sheet.get(ref)])).lstrip("/")
            root=xml.fromstring(archive.read(name))
            rows=[]
            for row in root.findall("./{*}sheetData/{*}row"):
                cells=[]
                for cell in row.findall("{*}c"):
                    assert cell.find("{*}f") is None
                    kind=cell.get("t")
                    value=cell.findtext("{*}v") or ""
                    if kind == "inlineStr":
                        value="".join(t.text or "" for t in cell.findall(".//{*}t"))
                    elif kind == "s":
                        value=strings[int(value)]
                    if len(value.replace(".", "").lstrip("-"))>15 and value.replace(".", "").lstrip("-").isdigit():
                        assert kind in ("inlineStr","s","str"), "long decimal stored as a lossy number"
                    cells.append(value)
                rows.append(cells)
            result[sheet.get("name")]=rows
        print(json.dumps(result))
`,
        format,
      ],
      { input: bytes, encoding: "utf8" },
    ),
  );
}

test("exports: invalid period, unknown format, missing key and missing session are rejected", async () => {
  await create(input, { actor: null, status: 401 });
  await create(input, { key: null, status: 400 });
  for (const patch of [
    { kind: "all" },
    { from: "2023-02-29" },
    { from: "2024-03-02" },
    { format: "pdf" },
    { schedule_id: "bad" },
    { user_id: other.id },
  ]) {
    await create({ ...input, ...patch }, { status: 400 });
  }
  assert.equal((await db.query("SELECT 1 FROM export_jobs")).rowCount, 0);
});

const headings = ["日期", "收支类型", "分类", "名称", "金额", "币种", "方式", "档期", "备注", "状态"];
function verifyRows(rows) {
  assert.equal(rows.length, 8);
  assert.deepEqual(rows[0], headings);
  assert.ok(rows.every((row) => row.length === headings.length));
  const titles = rows.slice(1).map((row) => row[3]);
  assert.ok(!titles.includes("now 区间以前") && !titles.includes("now 区间以后"));
  const line = rows.find((row) => row[3] === text);
  assert.ok(line);
  assert.deepEqual([line[0], line[4], line[5], line[7]], [period.from, "100.01", "CNY", "now 档期"]);
  assert.equal(line[8].replaceAll("\r\n", "\n"), multiline);
  const fee = rows.find((row) => row[3] === "now 车费");
  assert.deepEqual([fee[0], fee[4], fee[5], fee[7]], [period.to, "2.03", "CNY", "now 档期"]);
  assert.equal(rows.find((row) => row[3] === "now 外币")[5], "USD");
  for (const prefix of prefixed) assert.ok(titles.some((title) => title.endsWith(prefix)));
  const serialized = JSON.stringify(rows);
  for (const value of [owner.id, other.id, owner.bearer, other.bearer, schedule.id])
    assert.ok(!serialized.includes(value));
}

test("exports: pending file unavailable, own job becomes ready, idempotency and download ownership are enforced", async () => {
  const key = randomUUID();
  let requestA;
  // Hold the isolated source table, not the job table, to observe the pending state without a timing race.
  await db.query("BEGIN");
  try {
    await db.query("LOCK TABLE transactions IN ACCESS EXCLUSIVE MODE");
    requestA = await create(input, { key });
    assert.equal(requestA.status, "pending");
    assert.equal((await statusOf(requestA.id)).status, "pending");
    assert.equal(await request(path + "/" + requestA.id + "/file", { status: 409 }), "EXPORT_NOT_READY");
  } finally {
    await db.query("ROLLBACK");
  }
  const again = await create(input, { key });
  assert.equal(again.id, requestA.id);
  assert.equal(await create({ ...input, format: "xlsx" }, { key, status: 409 }), "IDEMPOTENCY_REPLAY");
  await statusOf(requestA.id, { actor: null, status: 401 });
  await statusOf(requestA.id, { actor: other, status: 404 });
  await request(path + "/" + requestA.id + "/file", { actor: null, status: 401 });
  await request(path + "/" + requestA.id + "/file", { actor: other, status: 404 });
  const job = await ready(requestA);
  assert.equal(job.rows, 7);
  assert.equal(job.format, "csv");
  await statusOf(job.id, { actor: other, status: 404 });
  await request(path + "/" + job.id + "/file", { actor: other, status: 404 });
  const { bytes, headers } = await download(job.id);
  assert.match(headers.get("content-type"), /^text\/csv\b/i);
  assert.match(headers.get("content-disposition"), /attachment;.*\.csv/i);
  const rows = inspect(bytes, "csv");
  verifyRows(rows);
  for (const row of rows.slice(1)) {
    for (const cell of row) assert.ok(!/^[=+@-]/u.test(cell.trimStart()), "unescaped expression prefix");
  }
  const original = (await db.query("SELECT content,rows,user_id FROM export_jobs WHERE id=$1", [job.id]))
    .rows[0];
  assert.ok(original.content.equals(bytes) && original.user_id === owner.id && original.rows === 7);
  await db.query(
    "UPDATE export_jobs SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1 AND user_id=$2",
    [job.id, owner.id],
  );
  assert.equal((await statusOf(job.id)).status, "expired");
  assert.equal(await request(path + "/" + job.id + "/file", { status: 410 }), "EXPORT_EXPIRED");
  await untilJob(job.id, "expired");
  const expiry = await db.query("SELECT content FROM export_jobs WHERE id=$1", [job.id]);
  assert.equal(expiry.rows[0].content, null);
  assert.equal((await create(input, { key })).status, "expired");
  await request(path + "/" + job.id + "/file", { actor: other, status: 404 });
});

test("exports: XLSX is a readable workbook with separate per-currency totals and matching detail, no formula cells", async () => {
  const job = await ready(await create({ ...input, format: "xlsx" }));
  assert.equal(job.rows, 7);
  const { bytes, headers } = await download(job.id);
  assert.match(
    headers.get("content-type"),
    /^application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet/i,
  );
  assert.match(headers.get("content-disposition"), /attachment;.*\.xlsx/i);
  const parts = inspect(bytes, "xlsx");
  assert.deepEqual(Object.keys(parts), ["汇总", "明细"]);
  verifyRows(parts.明细);
  const currencyRow = (value) => parts.汇总.find((row) => row.includes(value));
  assert.ok(currencyRow("CNY").includes("100.01") && currencyRow("CNY").includes("2.07"));
  assert.ok(currencyRow("USD").includes("19.85"));
});

test("exports: scheduled expenses and income scopes remain separate; duplicate submission creates one job", async () => {
  const scoped = { ...input, schedule_id: schedule.id, kind: "expense" };
  const key = randomUUID();
  const before = (await db.query("SELECT count(*)::int n FROM export_jobs")).rows[0].n;
  const [a, b] = await Promise.all([create(scoped, { key }), create(scoped, { key })]);
  assert.equal(a.id, b.id);
  const job = await ready(a);
  assert.equal(job.rows, 1);
  const rows = inspect((await download(job.id)).bytes, "csv");
  assert.deepEqual(
    rows.map((row) => row[3]),
    ["名称", "now 车费"],
  );
  assert.equal((await db.query("SELECT count(*)::int n FROM export_jobs")).rows[0].n, before + 1);
  const income = await ready(await create({ ...scoped, kind: "income" }));
  assert.deepEqual(
    inspect((await download(income.id)).bytes, "csv").map((row) => row[3]),
    ["名称", text],
  );
  await create({ ...input, schedule_id: randomUUID() }, { status: 404 });
});

test("exports: a reversed receipt remains in detail and is excluded from effective income", async () => {
  const date = "2024-04-03";
  const payment = await request("/schedules/" + schedule.id + "/payments", {
    body: {
      stage: "other",
      amount: "35.10",
      currency: "CNY",
      paid_on: date,
      method: "wechat",
      notes: "now 已冲正备注",
    },
  });
  await request("/payments/" + payment.id + "/reverse", { body: { reason: "now 确认误录" } });
  await log("income", date, "now 生效收入", "20.00", "CNY");
  const job = await ready(await create({ from: date, to: date, format: "xlsx" }));
  assert.equal(job.rows, 2);
  const parts = inspect((await download(job.id)).bytes, "xlsx");
  assert.equal(parts.明细.length, 3);
  const line = parts.明细.find((row) => row[4] === "35.10");
  assert.ok(line && line[9].includes("冲正"));
  const total = parts.汇总.find((row) => row.includes("CNY"));
  assert.ok(total.includes("20.00") && !total.includes("55.10"));
});

async function untilJob(id, status) {
  for (let n = 0; n < 30; n++) {
    const result = await db.query("SELECT status FROM export_jobs WHERE id=$1 AND user_id=$2", [
      id,
      owner.id,
    ]);
    if (result.rows[0]?.status === status) return;
    await delay(150);
  }
  assert.fail("job did not reach persisted state " + status);
}

test("exports: SDK and OpenAPI use protected owner paths, empty result has headers only, audit is complete", async () => {
  const spec = JSON.parse(readFileSync("docs/api/client-openapi.json", "utf8")).paths;
  const { client } = await import("../../packages/api-client/dist/client.js");
  const seen = [];
  const sdk = client(
    async ({ path, method, headers, body }) => {
      const template = path.replace(/[a-f\d-]{36}/g, "{id}");
      assert.ok(
        path.startsWith("/api/v1/client/accounting/exports") && spec[template][method.toLowerCase()],
      );
      assert.ok(headers.Authorization === "Bearer " + owner.bearer);
      if (method === "POST") assert.ok(headers["Idempotency-Key"]);
      seen.push(method);
      const res = await fetch(base + path.slice("/api/v1/client".length), {
        method,
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      });
      return { status: res.status, body: await res.json() };
    },
    () => owner.bearer,
  );
  const day = "2024-05-05";
  const response = await sdk.createExport({ format: "csv", from: day, to: day }, randomUUID());
  const { id } = response.data;
  assert.equal(response.data.status, "pending");
  await untilJob(id, "ready");
  const check = await sdk.exportStatus(id);
  assert.equal(check.data.status, "ready");
  assert.equal(check.data.rows, 0);
  assert.deepEqual(seen, ["POST", "GET"]);
  const filePath = sdk.exportPath(id);
  assert.equal(filePath, "/api/v1/client/accounting/exports/" + id + "/file");
  assert.ok(spec[filePath.replace(id, "{id}")].get);
  assert.throws(() => sdk.exportPath("invalid"), TypeError);
  const file = await request(filePath.slice("/api/v1/client".length), { file: true });
  assert.deepEqual(inspect(file.bytes, "csv"), [headings]);
  const { rows } = await db.query(
    "SELECT action,request_id FROM financial_audit_events WHERE entity_id=$1 AND user_id=$2 ORDER BY created_at",
    [id, owner.id],
  );
  assert.deepEqual(
    rows.map((row) => row.action),
    ["export.created", "export.ready", "export.download"],
  );
  assert.equal(rows[0].request_id, response.request_id);
  assert.equal(rows[1].request_id, response.request_id);
  assert.equal(rows[2].request_id, file.headers.get("x-request-id"));
});

test("exports: long decimal strings retain cents, formula prefixes are inert, and ready bytes do not change after new data", async () => {
  const date = "2024-05-06";
  const amount = "9999999999999999.99";
  await log("income", date, "＝1+2", amount, "HKD", { notes: "＋123" });
  await log("income", date, "＠now", amount, "HKD", { notes: "－123" });
  const opts = { from: date, to: date, format: "xlsx" };
  const readyJob = await ready(await create(opts));
  const file = await download(readyJob.id);
  const workbook = inspect(file.bytes, "xlsx");
  assert.equal(workbook.明细.filter((row) => row[4] === amount).length, 2);
  assert.deepEqual(workbook.汇总[1], ["HKD", "19999999999999999.98", "0.00", "19999999999999999.98"]);
  const csv = await ready(await create({ ...opts, format: "csv" }));
  const rows = inspect((await download(csv.id)).bytes, "csv");
  for (const row of rows.slice(1)) {
    assert.ok(row[3].startsWith("'") && row[8].startsWith("'"));
    assert.equal(row[4], amount);
  }
  await log("income", date, "now 后续", "1.00", "HKD");
  assert.ok(file.bytes.equals((await download(readyJob.id)).bytes));
  assert.equal((await statusOf(readyJob.id)).rows, 2);
});

test("exports: disabled owner cannot finish a queued job; worker continues and never serves failed bytes", async () => {
  // Commit both changes in one isolated fixture transaction so the worker cannot win the setup race.
  const id = randomUUID();
  await db.query("BEGIN");
  try {
    await db.query(
      "INSERT INTO export_jobs(id,user_id,request_id,format,filters) VALUES ($1,$2,$3,'csv',$4)",
      [id, owner.id, randomUUID(), input],
    );
    await db.query("UPDATE users SET status='disabled' WHERE id=$1", [owner.id]);
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
  try {
    await untilJob(id, "failed");
    await statusOf(id, { status: 401 });
  } finally {
    await db.query("UPDATE users SET status='active' WHERE id=$1", [owner.id]);
  }
  assert.equal((await statusOf(id)).status, "failed");
  assert.equal(await request(path + "/" + id + "/file", { status: 409 }), "EXPORT_NOT_READY");
  const state = await db.query("SELECT content,rows,expires_at FROM export_jobs WHERE id=$1", [id]);
  assert.deepEqual(state.rows, [{ content: null, rows: null, expires_at: null }]);
  assert.equal(
    (
      await db.query(
        "SELECT 1 FROM financial_audit_events WHERE entity_id=$1 AND user_id=$2 AND action='export.failed'",
        [id, owner.id],
      )
    ).rowCount,
    1,
  );
  const recovered = await ready(await create({ ...input, kind: "expense" }));
  assert.equal(recovered.rows, 5);
});
