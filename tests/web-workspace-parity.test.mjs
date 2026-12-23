import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const root = path.resolve(import.meta.dirname, "..");
const webDir = path.join(root, "apps/web");
const require = createRequire(import.meta.url);
const contracts = require(path.join(root, "services/user-api/packages/contracts/dist/index.js"));
const { statementFile } = require(path.join(root, "services/user-api/apps/api/dist/statement-file.js"));

function loadApiClient(apiBaseUrl) {
  const store = new Map();
  const downloads = [];
  const blobs = new Map();
  let blobSeq = 0;
  const sandbox = {
    URL,
    URLSearchParams,
    fetch,
    setTimeout,
    clearTimeout,
    crypto: globalThis.crypto,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    sessionStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    document: {
      body: {
        appendChild: () => {},
      },
      createElement: () => {
        const el = {
          style: {},
          href: "",
          download: "",
          click() {
            downloads.push({
              filename: el.download,
              blob: blobs.get(el.href),
            });
          },
          remove() {},
        };
        return el;
      },
    },
    window: {
      __CDQ_CONFIG__: {
        API_BASE_URL: apiBaseUrl,
        CLIENT_VERSION: "1.0.0",
      },
    },
  };
  sandbox.URL = Object.assign(function (...args) {
    return new URL(...args);
  }, URL, {
    createObjectURL: (blob) => {
      const u = `blob:test-${++blobSeq}`;
      blobs.set(u, blob);
      return u;
    },
    revokeObjectURL: () => {},
  });
  sandbox.globalThis = sandbox;
  const code = fs.readFileSync(path.join(webDir, "src/api-client.js"), "utf8");
  vm.runInNewContext(code, sandbox, { filename: "api-client.js" });
  return { api: sandbox.window.cdqApi, downloads };
}

test("web workspace loads modular scripts and removes localStorage demo fallback", () => {
  const entry = fs.readFileSync(path.join(webDir, "src/workspace-entry.js"), "utf8");
  for (const mod of [
    "app-core.js",
    "app-finance.js",
    "app-schedule.js",
    "app-crm.js",
    "app-account.js",
    "app.js",
  ]) {
    assert.match(entry, new RegExp(mod.replace(".", "\\.")));
    assert.ok(fs.existsSync(path.join(webDir, "src", mod)), `missing ${mod}`);
  }
  const html = fs.readFileSync(path.join(webDir, "workspace/index.html"), "utf8");
  assert.match(html, /data-page="export"/);
  assert.match(html, /data-page="reminders"/);
  assert.match(html, /导出账单/);
  assert.doesNotMatch(html, /本地演示模式/);
});

test("api-client statement export (xlsx & csv), token refresh, and personal-data zip download match backend contracts", async () => {
  const jobId = "11111111-1111-4111-8111-111111111111";
  const exportReqId = "22222222-2222-4222-8222-222222222222";
  const exportToken = "A".repeat(43);
  const sampleItems = [
    {
      id: "33333333-3333-4333-8333-333333333333",
      amount: "8500.00",
      currency: "CNY",
      title: "品牌春季新品直播尾款",
      category: "尾款结算",
      method: "bank",
      notes: "Q1 结算",
      created_at: "2026-12-15T01:00:00.000Z",
      reversed_at: null,
      reversal_reason: null,
      schedule_id: null,
      schedule_title: "品牌春季新品直播",
      payment_id: null,
      kind: "income",
      occurred_on: "2026-12-15",
      stage: "final",
    },
  ];
  const sampleTotals = [
    {
      currency: "CNY",
      income: "8500.00",
      expense: "0.00",
      net: "8500.00",
      quote: "8500.00",
      received: "8500.00",
      outstanding: "0.00",
      income_count: 1,
      expense_count: 0,
    },
  ];

  let activeToken = "expired-access-token";
  let pollCount = 0;
  let lastFormat = "xlsx";
  const seenHeaders = [];

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const rawBody = Buffer.concat(chunks).toString("utf8");
    const jsonBody = rawBody ? JSON.parse(rawBody) : undefined;
    seenHeaders.push({
      method: req.method,
      path: url.pathname,
      auth: req.headers.authorization,
      idem: req.headers["idempotency-key"],
      version: req.headers["x-client-version"],
      exportToken: req.headers["x-export-token"],
    });

    if (req.method === "POST" && url.pathname === "/api/v1/client/auth/refresh") {
      activeToken = "fresh-access-token";
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          request_id: "req-refresh",
          data: { access_token: activeToken, refresh_token: "fresh-refresh" },
        }),
      );
      return;
    }

    if (req.headers.authorization !== "Bearer " + activeToken) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ request_id: "req-401", error: { code: "UNAUTHORIZED", message: "token expired" } }));
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/v1/client/accounting/exports") {
      const parsed = contracts.exportInput.parse(jsonBody);
      lastFormat = parsed.format;
      pollCount = 0;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          request_id: "req-exp-create",
          data: { id: jobId, format: parsed.format, status: "pending", expires_at: null, rows: null },
        }),
      );
      return;
    }

    if (req.method === "GET" && url.pathname === `/api/v1/client/accounting/exports/${jobId}`) {
      pollCount += 1;
      const ready = pollCount >= 2;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          request_id: "req-exp-status",
          data: {
            id: jobId,
            format: lastFormat,
            status: ready ? "ready" : "pending",
            expires_at: ready ? new Date(Date.now() + 600000).toISOString() : null,
            rows: ready ? sampleItems.length : null,
          },
        }),
      );
      return;
    }

    if (req.method === "GET" && url.pathname === `/api/v1/client/accounting/exports/${jobId}/file`) {
      const buf = statementFile(lastFormat, sampleItems, sampleTotals);
      res.writeHead(200, {
        "Content-Type":
          lastFormat === "xlsx"
            ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            : "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="statement-${jobId}.${lastFormat}"`,
      });
      res.end(buf);
      return;
    }

    if (req.method === "POST" && url.pathname === `/api/v1/client/privacy/exports/${exportReqId}/grant`) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          request_id: "req-grant",
          data: { token: exportToken, expires_at: new Date(Date.now() + 900000).toISOString() },
        }),
      );
      return;
    }

    if (req.method === "GET" && url.pathname === `/api/v1/client/privacy/exports/${exportReqId}/file`) {
      assert.equal(req.headers["x-export-token"], exportToken);
      res.writeHead(200, {
        "Content-Type": "application/zip",
        "Content-Disposition": 'attachment; filename="personal-data.zip"',
      });
      res.end(Buffer.from("PK\x03\x04mock-zip-content"));
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ request_id: "req-404", error: { code: "NOT_FOUND", message: "not found" } }));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    const { api, downloads } = loadApiClient(`http://127.0.0.1:${port}/api/v1/client`);
    // Start with stale token so refresh path is also exercised
    api.setSession("stale-token", "initial-refresh");
    activeToken = "different-token-forces-401";

    // 1. XLSX Statement Export
    const created = await api.createAccountingExport({
      from: "2026-12-01",
      to: "2026-12-31",
      format: "xlsx",
      kind: "income",
      currency: "CNY",
    });
    assert.equal(created.data.status, "pending");
    const s1 = await api.accountingExportStatus(jobId);
    assert.equal(s1.data.status, "pending");
    const s2 = await api.accountingExportStatus(jobId);
    assert.equal(s2.data.status, "ready");
    const dlXlsx = await api.downloadAccountingExport(jobId, "xlsx");
    assert.equal(dlXlsx.filename, `statement-${jobId}.xlsx`);
    assert.ok(dlXlsx.size > 100);
    const xlsxBytes = Buffer.from(await downloads[0].blob.arrayBuffer());
    assert.equal(xlsxBytes.slice(0, 2).toString("ascii"), "PK", "XLSX must be a valid ZIP container");

    // 2. CSV Statement Export
    await api.createAccountingExport({ from: "2026-12-01", to: "2026-12-31", format: "csv" });
    await api.accountingExportStatus(jobId);
    await api.accountingExportStatus(jobId);
    const dlCsv = await api.downloadAccountingExport(jobId, "csv");
    assert.equal(dlCsv.filename, `statement-${jobId}.csv`);
    const csvText = await downloads[1].blob.text();
    assert.match(csvText, /品牌春季新品直播尾款/);
    assert.match(csvText, /8500\.00/);

    // 3. Personal Export ZIP with X-Export-Token
    const grant = await api.grantPersonalExport(exportReqId);
    assert.equal(grant.data.token, exportToken);
    const dlZip = await api.downloadPersonalExport(exportReqId, grant.data.token);
    assert.equal(dlZip.filename, "personal-data.zip");

    // 4. Verify Idempotency-Key & X-Client-Version on POST
    const postReq = seenHeaders.find(
      (h) => h.method === "POST" && h.path === "/api/v1/client/accounting/exports" && h.auth === "Bearer fresh-access-token",
    );
    assert.ok(postReq.idem, "POST must send Idempotency-Key");
    assert.equal(postReq.version, "1.0.0");
  } finally {
    server.close();
  }
});
