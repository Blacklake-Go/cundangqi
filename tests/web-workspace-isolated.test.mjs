import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { extname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { captureWorkspace, checkConcurrentIncome } from "./web-workspace-review.mjs";

const snapshot = process.env.CDQ_WEB_QA_USER_API;
const playwright = process.env.CDQ_WEB_QA_PLAYWRIGHT;
const output = process.env.CDQ_WEB_QA_EVIDENCE;
const web = resolve(import.meta.dirname, "../apps/web");
const candidate = process.env.CDQ_WEB_QA_STATIC_CANDIDATE
  ? resolve(process.env.CDQ_WEB_QA_STATIC_CANDIDATE) : null;
const review = process.env.CDQ_WEB_QA_REVIEW;
const releaseMigrations = resolve(import.meta.dirname, "../services/admin/database");
const prefix = "/api/v1/client";
const types = {
  ".css": "text/css",
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript",
  ".woff2": "font/woff2",
  ".png": "image/png",
};

test("Web workspace in Chromium with real User API, export worker and disposable PostgreSQL", {
  skip: !snapshot || !playwright || !output ? "Set the three CDQ_WEB_QA_* paths" : false,
  timeout: 150000,
}, async (context) => {
  const apiRoot = resolve(snapshot);
  const requireApi = createRequire(join(apiRoot, "package.json"));
  const { expect, chromium } = createRequire(resolve(playwright))("@playwright/test");
  const pg = requireApi("pg");
  const Archive = createRequire(join(apiRoot, "apps/api/package.json"))("adm-zip");
  const evidence = resolve(output);
  await mkdir(evidence, { recursive: true });
  const { cluster } = await import(pathToFileURL(join(apiRoot, "scripts/database.mjs")));
  process.chdir(apiRoot);
  const database = await cluster();
  let db, releaseDb, app, proxy, browser;
  try {
    for (const name of Object.keys(process.env)) {
      if (/^(MOBILE_SMS_|TENCENT_SMS_|WECHAT_|ADMIN_RELEASE_|ADMIN_SOCIAL_|SOCIAL_AUTH_)/.test(name)) {
        delete process.env[name];
      }
    }
    process.env.DATABASE_URL = database.url;
    for (const variable of [
      "IDENTITY_LOOKUP_KEY", "IDENTITY_ENCRYPTION_KEY", "MOBILE_OTP_KEY",
      "PROFILE_ENCRYPTION_KEY", "CONTACT_ENCRYPTION_KEY",
    ]) process.env[variable] = randomBytes(32).toString("hex");
    db = new pg.Client({ connectionString: database.url });
    await db.connect();
    await db.query("CREATE DATABASE web_qa_release");
    const releaseUrl = new URL(database.url);
    releaseUrl.pathname = "/web_qa_release";
    releaseDb = new pg.Client({ connectionString: releaseUrl.href });
    await releaseDb.connect();
    for (const file of (await readdir(releaseMigrations)).sort()) {
      if (/^(0\d|10)-.*\.up\.sql$/.test(file)) {
        await releaseDb.query(await readFile(join(releaseMigrations, file), "utf8"));
      }
    }
    await releaseDb.query("UPDATE platform_apps SET current_version='1.0.0', minimum_version='1.0.0' WHERE id='web'");
    process.env.ADMIN_RELEASE_DATABASE_URL = releaseUrl.href;
    process.env.RELEASE_ENV = "STAGING";
    process.env.RELEASE_ENFORCE_BUSINESS_REQUESTS = "1";
    const terms = randomUUID();
    const privacy = randomUUID();
    const consent = { terms, privacy, agreed: true };
    await db.query(`INSERT INTO legal_documents(id,kind,version,content,effective_at) VALUES
      ($1,'terms','1','QA terms',now()),($2,'privacy','1','QA privacy',now())`, [terms, privacy]);
    const { createApp } = requireApi("./apps/api/dist/main.js");
    const { SmsDelivery } = requireApi("./apps/api/dist/sms-delivery.js");
    app = await createApp();
    let otp;
    app.get(SmsDelivery).send = async ({ code }) => { otp = code; };
    app.get(SmsDelivery).getPublicStatus = async () => ({ enabled: true, provider: "volcengine", regions: ["+86"] });
    await app.listen(0, "127.0.0.1");
    const rateWindowEnd = Date.now() + 60_100;
    const apiOrigin = await app.getUrl();
    proxy = createServer(async (req, res) => {
      const url = new URL(req.url, "http://localhost");
      try {
        if (url.pathname.startsWith(prefix + "/")) {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const headers = {};
          for (const name of ["authorization", "content-type", "idempotency-key", "x-client-version", "x-export-token"]) {
            if (req.headers[name]) headers[name] = req.headers[name];
          }
          const response = await fetch(apiOrigin + url.pathname + url.search, {
            method: req.method, headers, redirect: "manual",
            body: chunks.length ? Buffer.concat(chunks) : undefined,
          });
          const responseHeaders = {};
          for (const name of ["content-type", "content-disposition", "x-request-id", "cache-control"]) {
            if (response.headers.has(name)) responseHeaders[name] = response.headers.get(name);
          }
          res.writeHead(response.status, responseHeaders);
          res.end(Buffer.from(await response.arrayBuffer()));
          return;
        }
        const rel = url.pathname === "/login" ? "/auth/login/index.html"
          : url.pathname.endsWith("/") ? url.pathname + "index.html" : url.pathname;
        const file = resolve(web, "." + decodeURIComponent(rel));
        if (!file.startsWith(web + "/")) throw new Error("Outside static root");
        let contents;
        if (candidate) {
          try {
            contents = await readFile(join(candidate, file.slice(web.length + 1)));
          } catch (error) {
            if (error.code !== "ENOENT") throw error;
          }
        }
        contents ??= await readFile(file);
        res.writeHead(200, { "Content-Type": types[extname(file)] || "application/octet-stream" });
        res.end(contents);
      } catch {
        res.writeHead(404).end();
      }
    });
    await new Promise((ready) => proxy.listen(0, "127.0.0.1", ready));
    const origin = "http://127.0.0.1:" + proxy.address().port;
    browser = await chromium.launch({ channel: process.env.CDQ_WEB_QA_BROWSER || "chrome" });
    const session = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    await session.route("**/*", (route) =>
      route.request().url().startsWith(origin + "/") ? route.continue() : route.abort());
    const page = await session.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const goto = async (section, selector) => {
      await page.locator(`#nav [data-page="${section}"]`).click();
      await expect(page.locator(selector)).toBeVisible();
    };
    const call = async (route, options = {}) => {
      const response = await session.request.fetch(origin + prefix + route, {
        ...options, headers: { "x-client-version": "1.0.0", ...options.headers },
      });
      return { status: response.status(), json: await response.json() };
    };
    const pick = async (selector, value) => page.locator(selector).fill(value);
    const artifact = async (name) => {
      await expect(page.locator("#toast")).not.toHaveClass(/\bshow\b/);
      await page.screenshot({ path: join(evidence, name), fullPage: true });
    };
    const download = async (selector) => {
      const [file] = await Promise.all([page.waitForEvent("download"), page.locator(selector).first().click()]);
      const path = await file.path();
      return { name: file.suggestedFilename(), bytes: await readFile(path) };
    };
    await context.test("guest redirects, browser phone challenge creates a real Web session, refresh rotates", async () => {
      await page.goto(origin + "/workspace/");
      await expect(page).toHaveURL(origin + "/login");
      await pick("#login-phone", "13800000001");
      const challenge = page.waitForResponse((response) => response.url().endsWith("/auth/phone/send-code"));
      await page.locator("#send-code-btn").click();
      assert.equal((await challenge).status(), 200);
      assert.match(otp, /^\d{6}$/);
      await pick("#login-code", otp);
      const releaseResponse = page.waitForResponse((response) => response.url().includes("/release-config?"));
      await page.locator('#panel-phone [type="submit"]').click();
      const config = await releaseResponse;
      assert.equal(config.status(), 200);
      assert.equal(config.request().headers()["x-client-version"], "1.0.0");
      const { data } = await config.json();
      assert.equal(data.app, "web");
      assert.equal(data.minimumVersion, "1.0.0");
      assert.equal(data.upgradeRequired, false);
      assert.equal(data.maintenance.active, false);
      await expect(page.locator("#ov-export-bill")).toBeVisible();
      const profile = await page.evaluate(() => window.cdqApi.me());
      assert.equal(profile.data.channel, "web");
      const expired = await db.query(`UPDATE user_sessions SET expires_at=now()-interval '1 second'
        WHERE user_id=$1 AND revoked_at IS NULL`, [profile.data.id]);
      assert.equal(expired.rowCount, 1);
      const refresh = page.waitForResponse((response) => response.url().endsWith("/auth/refresh"));
      assert.equal(await page.evaluate(async () => (await window.cdqApi.me()).data.channel), "web");
      assert.equal((await refresh).status(), 200);
    });
    if (review === "visual") {
      await context.test("frozen workspace captures at 1440px and 390px", () =>
        captureWorkspace(page, expect, origin, evidence));
      assert.deepEqual(errors, []);
      return;
    }
    if (review === "income") {
      await context.test("income saves and reads under concurrent use by two browser tabs", () =>
        checkConcurrentIncome(page, session, expect, origin));
      assert.deepEqual(errors, []);
      return;
    }
    await context.test("cloud schedule, day view, todo, clients, followups and reminders", async () => {
      await goto("schedules", "#sch-create");
      await page.locator("#sch-create").click();
      await expect(page.locator("#sch-conflict-box .ok")).toBeVisible();
      await pick('#modal-body [name="title"]', "QA Web 档期");
      await page.locator("#modal-save").click();
      await expect(page.locator("#page-content")).toContainText("QA Web 档期");
      await goto("calendar", '[data-cal-view="day"]');
      await page.locator('[data-cal-view="day"]').click();
      await expect(page.locator("#page-content")).toContainText("QA Web 档期");
      await goto("todos", "#todo-add-btn");
      await page.locator("#todo-add-btn").click();
      await pick('#modal-body [name="title"]', "QA Web 待办");
      await page.locator("#modal-save").click();
      await expect(page.locator("#page-content")).toContainText("QA Web 待办");
      await page.locator("[data-todo-toggle]").click();
      await expect(page.locator("[data-todo-toggle]")).toHaveAttribute("data-todo-done", "1");
      await goto("clients", "#cli-add-btn");
      await goto("followups", "#fol-add-btn");
      await goto("reminders", "#rem-save-settings");
    });
    await context.test("real ledger writes, filtered preview, Excel sheets and CSV browser downloads", async () => {
      const user = await page.evaluate(async () => (await window.cdqApi.me()).data.id);
      const schedules = await db.query(`INSERT INTO schedules(user_id,title,category,status,start_at,end_at,source,currency)
        SELECT $1, 'QA 筛选档期 ' || sequence, '测试', 'cancelled',
          now() + sequence * interval '1 day', now() + sequence * interval '1 day 1 hour',
          'manual', 'CNY' FROM generate_series(1,100) AS sequence RETURNING id,title`, [user]);
      const lastSchedule = schedules.rows.at(-1);
      await goto("finance", "#fin-add-income");
      for (const [kind, amount, title] of [["income", "3200.50", "QA Web 实收"], ["expense", "20.25", "QA Web 支出"]]) {
        await page.locator("#fin-add-" + kind).click();
        await pick('#modal-body [name="title"]', title);
        await pick('#modal-body [name="amount"]', amount);
        const written = page.waitForResponse((response) => response.url().endsWith("/accounting/" + kind));
        await page.locator("#modal-save").click();
        const writeResponse = await written;
        const payload = await writeResponse.json();
        assert.equal(writeResponse.status(), 200, payload.error?.code);
        await expect(page.locator("#modal-backdrop")).toBeHidden();
        await expect(page.locator("#page-content")).toContainText(title);
      }
      for (const [tab, selector] of [["settlement", "#fin-go-export"], ["report", "#rep-month"], ["reconcile", "#rec-month"], ["categories", "[data-add-cat]"]]) {
        await page.locator(`[data-fin-tab="${tab}"]`).click();
        await expect(page.locator(selector).first()).toBeVisible();
      }
      await goto("export", "#exp-submit-xlsx");
      await expect(page.locator(".summary-box")).toContainText("2 条");
      assert.equal(await page.locator("#exp-schedule option").count(), 102);
      await page.locator("#exp-schedule").selectOption(lastSchedule.id);
      await expect(page.locator(".summary-box")).toContainText("0 条");
      await page.locator("#exp-schedule").selectOption("");
      await expect(page.locator(".summary-box")).toContainText("2 条");
      await artifact("desktop-export.png");
      const excel = await download("#exp-submit-xlsx");
      assert.match(excel.name, /\.xlsx$/);
      const sheets = new Archive(excel.bytes);
      assert.match(sheets.readAsText("xl/workbook.xml"), /汇总.*明细/);
      assert.match(sheets.readAsText("xl/worksheets/sheet2.xml"), /QA Web 实收/);
      const preview = page.waitForResponse((response) => response.url().includes("kind=income") && response.url().includes("page_size=1"));
      await page.locator('[data-exp-kind="income"]').click();
      assert.equal((await preview).status(), 200);
      await expect(page.locator(".summary-box")).toContainText("1 条");
      const csv = await download("#exp-submit-csv");
      assert.match(csv.name, /\.csv$/);
      assert.equal(csv.bytes.subarray(0, 3).toString("hex"), "efbbbf");
      assert.match(csv.bytes.toString(), /QA Web 实收.*3200\.50/);
      assert.doesNotMatch(csv.bytes.toString(), /QA Web 支出/);
      assert.deepEqual((await download("[data-redownload-export]")).bytes, csv.bytes);
      const job = csv.name.replace(/^statement-|\.csv$/g, "");
      const otherInput = { consent, phone: "+8613800000002", channel: "web", installation_id: randomUUID() };
      const challenge = await call("/auth/phone/send-code", { method: "POST", data: otherInput, headers: { "idempotency-key": randomUUID() } });
      assert.equal(challenge.status, 200);
      const other = await call("/auth/phone/verify", { method: "POST", data: { ...otherInput, challenge_id: challenge.json.data.challenge_id, otp }, headers: { "idempotency-key": randomUUID() } });
      assert.equal(other.status, 200);
      const headers = { authorization: "Bearer " + other.json.data.access_token };
      for (const route of ["/schedules", "/todos"]) {
        const list = await call(route, { headers });
        assert.equal(list.status, 200);
        assert.equal(list.json.data.total, 0);
      }
      for (const suffix of ["", "/file"]) {
        assert.equal((await session.request.get(origin + prefix + "/accounting/exports/" + job + suffix, {
          headers: { "x-client-version": "1.0.0", ...headers },
        })).status(), 404);
      }
      await db.query("UPDATE export_jobs SET expires_at=now()-interval '1 second' WHERE id=$1", [job]);
      const owner = await page.evaluate(() => window.cdqApi.getToken());
      const expired = await call("/accounting/exports/" + job + "/file", { headers: { authorization: "Bearer " + owner } });
      assert.equal(expired.status, 410);
      assert.equal(expired.json.error.code, "EXPORT_EXPIRED");
    });
    await context.test("personal ZIP checks approval and single use, 10 pages at 390px", async () => {
      await goto("profile", "#remote-profile-form");
      for (const [tab, selector] of [["preferences", "#pref-form"], ["identities", ".table-wrap"], ["privacy", "#priv-req-export"]]) {
        await page.locator(`[data-prof-tab="${tab}"]`).click();
        await expect(page.locator(selector)).toBeVisible();
      }
      const pending = page.waitForResponse((response) => response.url().endsWith("/privacy/requests") && response.request().method() === "POST");
      await page.locator("#priv-req-export").click();
      const result = await pending;
      assert.equal(result.status(), 200);
      const id = (await result.json()).data.id;
      const bearer = await page.evaluate(() => window.cdqApi.getToken());
      const headers = { authorization: "Bearer " + bearer, "idempotency-key": randomUUID() };
      const grant = "/privacy/exports/" + id + "/grant";
      assert.equal((await call(grant, { method: "POST", headers, data: {} })).status, 409);
      await db.query(`INSERT INTO admin_permissions(permission) VALUES('privacy:export'),('privacy:export:approve') ON CONFLICT DO NOTHING`);
      const admins = await db.query(`INSERT INTO admin_users(name,email) VALUES('QA requester',$1),('QA reviewer',$2) RETURNING id`,
        ["requester@example.invalid", "reviewer@example.invalid"]);
      const [requester, reviewer] = admins.rows.map((row) => row.id);
      const approval = await db.query(`INSERT INTO admin_approval_requests(module,action,resource_id,requester_id,reason,permission,approve_permission,status,idempotency_key)
        VALUES('privacy','export',$1,$2,'isolated QA approval','privacy:export','privacy:export:approve','approved',$3) RETURNING id`, [id, requester, randomUUID()]);
      await db.query(`INSERT INTO admin_approval_decisions(approval_id,requester_id,reviewer_id,decision,reason)
        VALUES($1,$2,$3,'approved','isolated QA review')`, [approval.rows[0].id, requester, reviewer]);
      await db.query("UPDATE privacy_requests SET status='approved' WHERE id=$1", [id]);
      await page.reload();
      await page.locator('[data-prof-tab="privacy"]').click();
      const personal = await download("[data-priv-dl]");
      assert.equal(personal.name, "personal-data.zip");
      const zip = new Archive(personal.bytes);
      assert.ok(JSON.parse(zip.readAsText("personal-data.json")).profile);
      assert.match(zip.readAsText("schedules.csv"), /QA Web 档期/);
      assert.equal((await call(grant, { method: "POST", headers, data: {} })).status, 409);
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.locator(".workspace")).toBeHidden();
      for (const [section, selector] of [
        ["overview", "#ov-export-bill"], ["schedules", "#sch-create"], ["calendar", "[data-cal-view=day]"],
        ["todos", "#todo-add-btn"], ["followups", "#fol-add-btn"], ["clients", "#cli-add-btn"],
        ["finance", "#fin-add-income"], ["export", "#exp-submit-xlsx"], ["reminders", "#rem-save-settings"],
        ["profile", "#remote-profile-form"],
      ]) {
        if (section === "finance") {
          await goto(section, '[data-fin-tab="ledger"]');
          await page.locator('[data-fin-tab="ledger"]').click();
        } else if (section === "profile") {
          await goto(section, '[data-prof-tab="info"]');
          await page.locator('[data-prof-tab="info"]').click();
        } else await goto(section, selector);
        await expect(page.locator(selector)).toBeVisible();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), section + " overflows");
        if (["export", "profile"].includes(section)) await artifact("mobile-" + section + ".png");
      }
      await releaseDb.query("UPDATE platform_apps SET minimum_version='1.1.0' WHERE id='web'");
      await page.reload();
      await expect(page.getByRole("alertdialog")).toContainText("请刷新以获取最新版本");
      await expect(page.locator("#exp-submit-xlsx")).toHaveCount(0);
      await releaseDb.query("UPDATE platform_apps SET minimum_version='1.0.0' WHERE id='web'");
      await page.getByRole("button", { name: "刷新重试" }).click();
      await expect(page.locator("#remote-profile-form")).toBeVisible();
      await delay(Math.max(0, rateWindowEnd - Date.now()));
      const logout = page.waitForResponse((response) => response.url().endsWith("/auth/logout"));
      await page.locator("#workspace-logout-btn").click();
      assert.equal((await logout).status(), 200);
      await expect(page).toHaveURL(origin + "/login");
      assert.equal((await call("/auth/me", { headers: { authorization: "Bearer " + bearer } })).status, 401);
      await page.goto(origin + "/workspace/");
      await expect(page).toHaveURL(origin + "/login");
      assert.deepEqual(errors, []);
    });
  } finally {
    try {
      if (proxy) {
        const closed = new Promise((done) => proxy.close(done));
        proxy.closeAllConnections();
        await closed;
      }
      console.log("QA teardown: static proxy closed");
      await browser?.close();
      console.log("QA teardown: browser closed");
      await releaseDb?.end();
      await db?.end();
      await app?.close();
      console.log("QA teardown: User API and clients closed");
    } finally {
      await database.stop();
      console.log("QA teardown: disposable PostgreSQL stopped");
    }
  }
});
