import assert from "node:assert/strict";
import { join } from "node:path";
import { writeFile } from "node:fs/promises";

const routes = [
  ["overview", "#ov-export-bill"], ["schedules", "#sch-create"], ["calendar", "[data-cal-view=day]"],
  ["todos", "#todo-add-btn"], ["followups", "#fol-add-btn"], ["clients", "#cli-add-btn"],
  ["finance", "#fin-add-income"], ["export", "#exp-submit-xlsx"], ["reminders", "#rem-save-settings"],
  ["profile", "#remote-profile-form"],
];

async function visit(page, expect, origin, route, marker) {
  if (page.url().startsWith(origin + "/workspace/")) {
    await page.locator(`#nav [data-page="${route}"]`).click();
  } else {
    await page.goto(origin + "/workspace/#" + route);
  }
  await expect(page.locator(marker)).toBeVisible();
}

export async function captureWorkspace(page, expect, origin, evidence) {
  await page.evaluate(async () => {
    const api = window.cdqApi;
    const date = window.cdqCore.todayCivilDate();
    const start = window.cdqCore.toOffsetIso(date, "15:00");
    const end = window.cdqCore.toOffsetIso(date, "17:00");
    await api.updateProfile({ full_name: "QA 视觉账户", roles: ["actor"] });
    const { data: client } = await api.createClient({ name: "QA 品牌合作方", contact: "QA 联系人" });
    const { data: schedule } = await api.createSchedule({
      title: "QA 下午拍摄", category: "拍摄", status: "pending", client_id: client.id,
      start_at: start, end_at: end, location: "QA 演播室",
      pricing: { mode: "per_event", unit_price: "5000.00", quantity: "1" },
    });
    await api.createTodo({
      title: "QA 核对交付素材", priority: "high",
      due_at: new Date(Date.now() + 10 * 60_000).toISOString(), reminder: "30m",
    });
    await api.createFollowup({ client_id: client.id, client_name: client.name, content: "QA 新品直播合作" });
    await api.createIncome({
      title: "QA 项目尾款", amount: "3200.50", currency: "CNY", category: "尾款结算",
      method: "bank", occurred_on: date, schedule_id: schedule.id,
    });
    await api.createExpense({
      title: "QA 差旅支出", amount: "90.25", currency: "CNY", category: "交通差旅",
      method: "bank", occurred_on: date,
    });
  });
  const measurements = [];
  for (const [mode, viewport] of Object.entries({
    desktop: { width: 1440, height: 900 },
    narrow: { width: 390, height: 844 },
  })) {
    await page.setViewportSize(viewport);
    for (const [route, marker] of routes) {
      await visit(page, expect, origin, route, marker);
      await page.screenshot({ path: join(evidence, mode + "-" + route + ".png"), fullPage: true });
      const layout = await page.evaluate(() => ({
        viewport: innerWidth,
        document: document.documentElement.scrollWidth,
        body: document.body.scrollWidth,
        clippedTables: [...document.querySelectorAll(".table-wrap")]
          .filter((table) => table.scrollWidth > table.clientWidth + 1).length,
        overflowingButtons: [...document.querySelectorAll("#page-content button")]
          .filter((button) => button.clientWidth && button.scrollWidth > button.clientWidth + 1)
          .map((button) => button.textContent.trim()),
      }));
      measurements.push({ mode, route, ...layout });
      console.log("VISUAL", JSON.stringify(measurements.at(-1)));
      assert.equal(layout.document, viewport.width, route + " viewport overflow");
      if (route === "reminders") {
        const cards = page.locator(".reminders-layout > .card");
        await expect(cards).toHaveCount(2);
        await expect(page.locator(".reminder-item")).toContainText("QA 核对交付素材");
        assert.equal(layout.clippedTables, 0);
        const [listBox, settingsBox] = await Promise.all(
          [cards.nth(0).boundingBox(), cards.nth(1).boundingBox()],
        );
        if (mode === "narrow") {
          assert.equal(listBox.x, settingsBox.x);
          assert.ok(settingsBox.y >= listBox.y + listBox.height);
          await page.locator("[data-rem-read]").click();
          await expect(page.locator(".reminder-item")).toContainText("已读");
          await expect(page.locator("input[data-rem-set='todo']")).toHaveAccessibleName("待办截止提醒");
        } else {
          assert.ok(settingsBox.x >= listBox.x + listBox.width);
        }
      }
    }
  }
  await writeFile(join(evidence, "layout.json"), JSON.stringify(measurements, null, 2) + "\n");
}

export async function checkConcurrentIncome(page, session, expect, origin) {
  const peer = await session.newPage();
  try {
    const instances = [page, peer];
    const saved = [];
    await Promise.all(instances.map((tab) => visit(tab, expect, origin, "finance", "#fin-add-income")));
    const date = await page.evaluate(() => window.cdqCore.todayCivilDate());
    for (let round = 1; round <= 6; round++) {
      const staged = await Promise.all(instances.map(async (tab, index) => {
        const title = `QA 并发收入 ${round}-${index + 1}`;
        await tab.locator("#fin-add-income").click();
        await tab.locator('#modal-body [name="title"]').fill(title);
        await tab.locator('#modal-body [name="amount"]').fill("10.12");
        return { tab, title };
      }));
      const writes = await Promise.allSettled(staged.map(async ({ tab, title }) => {
        const [response] = await Promise.all([
          tab.waitForResponse((reply) => reply.url().endsWith("/accounting/income") &&
            reply.request().method() === "POST", { timeout: 8000 }),
          tab.locator("#modal-save").click(),
        ]).catch(async (error) => {
          const message = await tab.locator("#toast").textContent();
          throw new Error(`${title}: no matching write response, UI=${message}`, { cause: error });
        });
        const payload = await response.json();
        console.log("INCOME", JSON.stringify({
          title, status: response.status(), requestId: payload.request_id, error: payload.error?.code,
        }));
        assert.equal(response.status(), 200, payload.error?.message);
        assert.equal(payload.data.title, title);
        await expect(tab.locator("#modal-backdrop")).toBeHidden();
        await expect(tab.locator("#page-content")).toContainText(title);
        return payload.data.id;
      }));
      const failures = writes.filter((write) => write.status === "rejected");
      if (failures.length) throw new AggregateError(failures.map((end) => end.reason), `round ${round}`);
      saved.push(...writes.map((write) => write.value));
    }
    assert.equal(new Set(saved).size, 12);
    for (const tab of instances) {
      const ledger = await tab.evaluate(async (currentDate) => {
        const { data } = await window.cdqApi.accountingTransactions({
          from: currentDate, to: currentDate, kind: "income", page_size: 100,
        });
        return data.items.map((item) => item.id);
      }, date);
      assert.equal(ledger.length, 12);
      assert.ok(saved.every((id) => ledger.includes(id)));
    }
    console.log("PASS income: 6 two-tab rounds; 12 HTTP 200 responses, 12 UI readbacks and 12 distinct rows in both tabs");
  } finally {
    await peer.close();
  }
}
