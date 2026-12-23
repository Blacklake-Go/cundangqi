(function () {
  const C = window.cdqCore;
  const api = window.cdqApi;

  const schedState = {
    subtab: "list",
    q: "",
    status: "",
    calView: "month",
    calDate: C.todayCivilDate(),
    selectedDay: null,
  };

  function syncBadges(counts) {
    if (counts.schedules !== undefined) {
      const el = C.$("#nav-schedule-count");
      if (el) el.textContent = String(counts.schedules);
    }
    if (counts.todos !== undefined) {
      const el = C.$("#nav-todo-count");
      if (el) {
        el.textContent = String(counts.todos);
        el.hidden = counts.todos <= 0;
      }
    }
    if (counts.unread !== undefined) {
      window.cdqState.unreadReminders = counts.unread;
      const navEl = C.$("#nav-reminder-count");
      const dotEl = C.$("#topbar-unread-dot");
      if (navEl) {
        navEl.textContent = String(counts.unread);
        navEl.hidden = counts.unread <= 0;
      }
      if (dotEl) dotEl.hidden = counts.unread <= 0;
    }
  }

  async function ensureClients() {
    if (window.cdqState.clientsCache.length) return window.cdqState.clientsCache;
    try {
      const res = await api.clients({ status: "active", page: 1, page_size: 100 });
      window.cdqState.clientsCache = (res.data && res.data.items) || [];
    } catch {
      // non-fatal
    }
    return window.cdqState.clientsCache;
  }

  async function openScheduleModal(record, onDone, prefill) {
    await ensureClients();
    const clients = window.cdqState.clientsCache || [];
    const isEdit = Boolean(record && record.id);
    const src = record || prefill || {};
    const startParts = src.start_at
      ? C.formatDateTimeParts(src.start_at)
      : { date: src.date || C.todayCivilDate(), time: src.start_time || "10:00" };
    const endParts = src.end_at
      ? C.formatDateTimeParts(src.end_at)
      : { date: src.date || C.todayCivilDate(), time: src.end_time || "12:00" };
    const defaultStatus =
      src.status ||
      (window.cdqState.preferences && window.cdqState.preferences.schedule_status !== "available"
        ? window.cdqState.preferences.schedule_status
        : "pending");
    const cur = src.currency || C.getCurrency();
    const pricingMode = (src.pricing && src.pricing.mode) || "per_event";
    const unitPrice = (src.pricing && src.pricing.unit_price) || src.quote_amount || "";
    const quantity = (src.pricing && src.pricing.quantity) || "1";

    C.openModal({
      kicker: isEdit ? "编辑档期" : src.draft_id ? "跟进转档期" : "新建档期",
      title: isEdit ? `编辑 · ${src.title}` : "新建档期",
      html:
        `<div id="sch-conflict-box"></div>` +
        `<div class="form-grid">` +
        `<div class="field full"><label>档期名称 *</label><input name="title" maxlength="200" value="${C.escapeHtml(src.title || "")}" placeholder="例如：品牌春季新品直播"></div>` +
        `<div class="field"><label>合作类型 *</label><select name="category">${C.SCHEDULE_CATEGORIES.map(
          (c) => `<option value="${C.escapeHtml(c)}" ${(src.category || C.SCHEDULE_CATEGORIES[0]) === c ? "selected" : ""}>${C.escapeHtml(c)}</option>`,
        ).join("")}</select></div>` +
        `<div class="field"><label>档期状态 *</label><select name="status">${Object.entries(C.SCHEDULE_STATUS)
          .map(([k, v]) => `<option value="${k}" ${defaultStatus === k ? "selected" : ""}>${v.label}</option>`)
          .join("")}</select></div>` +
        `<div class="field"><label>开始日期 *</label><input name="start_date" type="date" value="${C.escapeHtml(startParts.date)}"></div>` +
        `<div class="field"><label>开始时间 *</label><input name="start_time" type="time" value="${C.escapeHtml(startParts.time)}"></div>` +
        `<div class="field"><label>结束日期 *</label><input name="end_date" type="date" value="${C.escapeHtml(endParts.date)}"></div>` +
        `<div class="field"><label>结束时间 *</label><input name="end_time" type="time" value="${C.escapeHtml(endParts.time)}"></div>` +
        `<div class="field"><label>关联已有客户</label><select name="client_id"><option value="">手动填写或暂不关联</option>${clients
          .map((c) => `<option value="${C.escapeHtml(c.id)}" ${src.client_id === c.id ? "selected" : ""}>${C.escapeHtml(c.name)}</option>`)
          .join("")}</select></div>` +
        `<div class="field"><label>客户名称</label><input name="client_name" maxlength="160" value="${C.escapeHtml(src.client_name || "")}" placeholder="合作方名称"></div>` +
        `<div class="field"><label>合作地点</label><input name="location" maxlength="500" value="${C.escapeHtml(src.location || "")}" placeholder="例如：上海 · 徐汇"></div>` +
        `<div class="field"><label>提醒设置</label><select name="reminder">` +
        `<option value="none" ${(src.reminder || "none") === "none" ? "selected" : ""}>不提醒</option>` +
        `<option value="2h" ${src.reminder === "2h" ? "selected" : ""}>提前 2 小时</option>` +
        `<option value="1d" ${src.reminder === "1d" ? "selected" : ""}>提前 1 天</option>` +
        `</select></div>` +
        `<div class="field"><label>计价模式</label><select name="pricing_mode">${Object.entries(C.PRICING_MODES)
          .map(([k, v]) => `<option value="${k}" ${pricingMode === k ? "selected" : ""}>${v}</option>`)
          .join("")}</select></div>` +
        `<div class="field"><label>币种</label><select name="currency">${Object.entries(C.CURRENCY_LABELS)
          .map(([k, v]) => `<option value="${k}" ${cur === k ? "selected" : ""}>${v}</option>`)
          .join("")}</select></div>` +
        `<div class="field"><label>单价（留空表示暂未报价）</label><input name="unit_price" type="text" inputmode="decimal" value="${C.escapeHtml(unitPrice)}" placeholder="例如：8500.00"></div>` +
        `<div class="field"><label>数量（场/天/小时）</label><input name="quantity" type="text" inputmode="decimal" value="${C.escapeHtml(quantity)}" placeholder="1"></div>` +
        `<div class="field"><label>定金</label><input name="deposit" type="text" inputmode="decimal" value="${C.escapeHtml(src.deposit || "")}" placeholder="可选"></div>` +
        `<div class="field"><label>结算截止日</label><input name="settlement_due" type="date" value="${C.escapeHtml(src.settlement_due || "")}"></div>` +
        `<div class="field"><label>联系人</label><input name="contact" maxlength="120" value="${C.escapeHtml(src.contact || "")}"></div>` +
        `<div class="field"><label>联系电话</label><input name="phone" maxlength="100" value="${C.escapeHtml(src.phone || "")}"></div>` +
        `<div class="field full"><label>备注 / 工作内容</label><textarea name="notes" maxlength="5000">${C.escapeHtml(src.notes || "")}</textarea></div>` +
        `</div>`,
      onOpen: (root) => {
        const clientSel = root.querySelector('[name="client_id"]');
        const clientNameInp = root.querySelector('[name="client_name"]');
        if (clientSel) {
          clientSel.onchange = () => {
            const found = clients.find((c) => c.id === clientSel.value);
            if (found && !clientNameInp.value.trim()) clientNameInp.value = found.name;
          };
        }
        const runConflictCheck = async () => {
          const sd = root.querySelector('[name="start_date"]').value;
          const st = root.querySelector('[name="start_time"]').value;
          const ed = root.querySelector('[name="end_date"]').value;
          const et = root.querySelector('[name="end_time"]').value;
          const box = root.querySelector("#sch-conflict-box");
          if (!sd || !st || !ed || !et || !box) return;
          const start_at = C.toOffsetIso(sd, st);
          const end_at = C.toOffsetIso(ed, et);
          if (new Date(start_at) >= new Date(end_at)) {
            box.innerHTML = `<div class="alert-banner danger"><span>结束时间必须晚于开始时间</span></div>`;
            return;
          }
          try {
            const payload = { start_at, end_at };
            if (isEdit) payload.exclude_id = record.id;
            const res = await api.checkConflicts(payload);
            const d = res.data;
            if (d.overlaps && d.overlaps.length) {
              box.innerHTML = `<div class="alert-banner danger"><span>⚠ 服务端冲突检测：与「${d.overlaps.map((x) => C.escapeHtml(x.title)).join("、")}」时间重叠！</span></div>`;
            } else if (d.vacations && d.vacations.length) {
              box.innerHTML = `<div class="alert-banner warn"><span>提示：该时段与已设置的休假时间重叠。</span></div>`;
            } else if (d.nearby && d.nearby.length) {
              box.innerHTML = `<div class="alert-banner warn"><span>临近档期提醒：附近有「${d.nearby.map((x) => C.escapeHtml(x.title)).join("、")}」，请注意转场时间。</span></div>`;
            } else {
              box.innerHTML = `<div class="alert-banner ok"><span>✓ 服务端冲突预检通过，该时段无重叠档期。</span></div>`;
            }
          } catch {
            box.innerHTML = "";
          }
        };
        ["start_date", "start_time", "end_date", "end_time"].forEach((n) => {
          const el = root.querySelector(`[name="${n}"]`);
          if (el) el.onchange = runConflictCheck;
        });
        runConflictCheck();
      },
      onSave: async (root) => {
        const title = root.querySelector('[name="title"]').value.trim();
        const category = root.querySelector('[name="category"]').value;
        const status = root.querySelector('[name="status"]').value;
        const sd = root.querySelector('[name="start_date"]').value;
        const st = root.querySelector('[name="start_time"]').value;
        const ed = root.querySelector('[name="end_date"]').value;
        const et = root.querySelector('[name="end_time"]').value;
        if (!title) {
          C.toast("请填写档期名称");
          return false;
        }
        const start_at = C.toOffsetIso(sd, st);
        const end_at = C.toOffsetIso(ed, et);
        if (new Date(start_at) >= new Date(end_at)) {
          C.toast("结束时间必须晚于开始时间");
          return false;
        }
        const client_id = root.querySelector('[name="client_id"]').value || null;
        const client_name = root.querySelector('[name="client_name"]').value.trim() || null;
        const location = root.querySelector('[name="location"]').value.trim() || null;
        const reminder = root.querySelector('[name="reminder"]').value;
        const currency = root.querySelector('[name="currency"]').value;
        const mode = root.querySelector('[name="pricing_mode"]').value;
        const unitPriceRaw = root.querySelector('[name="unit_price"]').value.trim();
        const qtyRaw = root.querySelector('[name="quantity"]').value.trim() || "1";
        const depositRaw = root.querySelector('[name="deposit"]').value.trim();
        const settlement_due = root.querySelector('[name="settlement_due"]').value || null;
        const contact = root.querySelector('[name="contact"]').value.trim();
        const phone = root.querySelector('[name="phone"]').value.trim();
        const notes = root.querySelector('[name="notes"]').value.trim() || null;

        let pricing = null;
        if (unitPriceRaw) {
          const normPrice = C.normalizeMoneyInput(unitPriceRaw);
          if (normPrice === null) {
            C.toast("单价格式不正确");
            return false;
          }
          if (!/^(0|[1-9]\d{0,8})(\.\d{1,3})?$/.test(qtyRaw) || !/[1-9]/.test(qtyRaw)) {
            C.toast("数量必须为大于 0 的数字");
            return false;
          }
          pricing = { mode, unit_price: normPrice, quantity: qtyRaw };
        }
        let deposit = null;
        if (depositRaw) {
          deposit = C.normalizeMoneyInput(depositRaw);
          if (deposit === null) {
            C.toast("定金格式不正确");
            return false;
          }
        }
        const body = {
          title,
          category,
          status,
          start_at,
          end_at,
          client_id,
          client_name,
          location,
          reminder,
          currency,
          pricing,
          deposit,
          settlement_due,
          notes,
        };
        if (contact) body.contact = contact;
        if (phone) body.phone = phone;
        if (!isEdit && src.draft_id) {
          body.draft_id = src.draft_id;
          body.source = "followup";
        }
        if (isEdit) await api.updateSchedule(record.id, body);
        else await api.createSchedule(body);
        window.cdqState.schedulesCache = null;
        C.toast(isEdit ? "档期已更新" : "档期已创建");
        if (onDone) await onDone();
      },
    });
  }

  async function openHistoryModal(scheduleId, title) {
    try {
      const { data: items } = await api.scheduleHistory(scheduleId);
      const html = items.length
        ? `<div class="timeline-list">` +
          items
            .map(
              (h) =>
                `<div class="timeline-item">` +
                `<div>${C.statusPill(C.SCHEDULE_STATUS, h.status)} <span class="row-sub" style="margin-left:6px">${C.escapeHtml(C.formatDateTimeParts(h.created_at).label)}</span></div>` +
                `<div class="row-sub">时段：${C.escapeHtml(C.formatDateTimeParts(h.start_at).label)} ~ ${C.escapeHtml(C.formatDateTimeParts(h.end_at).label)}</div>` +
                `</div>`,
            )
            .join("") +
          `</div>`
        : `<div class="empty">暂无变更记录</div>`;
      C.openModal({
        kicker: "档期变更历史",
        title,
        hideSave: true,
        cancelText: "关闭",
        html,
      });
    } catch (err) {
      C.toast((err && err.message) || "加载变更历史失败");
    }
  }

  function openSlotModal(kind, onDone) {
    const isRange = kind === "availability_range";
    const isVac = kind === "vacation";
    const today = C.todayCivilDate();
    if (isRange) {
      C.openModal({
        kicker: "可约时段",
        title: "按日批量设置可约时段",
        html:
          `<div class="form-grid">` +
          `<div class="field"><label>开始日期 *</label><input name="from_date" type="date" value="${today}"></div>` +
          `<div class="field"><label>结束日期 *</label><input name="to_date" type="date" value="${C.shiftDate(today, 6)}"></div>` +
          `<div class="field"><label>每日开始时间 *</label><input name="start_time" type="time" value="09:00"></div>` +
          `<div class="field"><label>每日结束时间 *</label><input name="end_time" type="time" value="18:00"></div>` +
          `<div class="field full"><label>备注</label><input name="notes" maxlength="5000" placeholder="例如：工作日全天可接直播"></div>` +
          `</div>`,
        onSave: async (root) => {
          const from_date = root.querySelector('[name="from_date"]').value;
          const to_date = root.querySelector('[name="to_date"]').value;
          const start_time = root.querySelector('[name="start_time"]').value;
          const end_time = root.querySelector('[name="end_time"]').value;
          const notes = root.querySelector('[name="notes"]').value.trim();
          if (!from_date || !to_date || from_date > to_date) {
            C.toast("日期范围无效");
            return false;
          }
          if (start_time >= end_time) {
            C.toast("结束时间需晚于开始时间");
            return false;
          }
          const body = { from_date, to_date, start_time, end_time };
          if (notes) body.notes = notes;
          await api.createAvailabilityRange(body);
          C.toast("已批量设置可约时段");
          if (onDone) await onDone();
        },
      });
      return;
    }
    C.openModal({
      kicker: isVac ? "休假安排" : "可约时段",
      title: isVac ? "新增休假时段" : "新增单条可约时段",
      html:
        `<div class="form-grid">` +
        `<div class="field"><label>开始日期 *</label><input name="start_date" type="date" value="${today}"></div>` +
        `<div class="field"><label>开始时间 *</label><input name="start_time" type="time" value="09:00"></div>` +
        `<div class="field"><label>结束日期 *</label><input name="end_date" type="date" value="${today}"></div>` +
        `<div class="field"><label>结束时间 *</label><input name="end_time" type="time" value="18:00"></div>` +
        `<div class="field full"><label>备注</label><input name="notes" maxlength="5000" placeholder="${isVac ? "例如：休假出行" : "例如：可承接拍摄/直播"}"></div>` +
        `</div>`,
      onSave: async (root) => {
        const start_at = C.toOffsetIso(
          root.querySelector('[name="start_date"]').value,
          root.querySelector('[name="start_time"]').value,
        );
        const end_at = C.toOffsetIso(
          root.querySelector('[name="end_date"]').value,
          root.querySelector('[name="end_time"]').value,
        );
        if (new Date(start_at) >= new Date(end_at)) {
          C.toast("结束时间需晚于开始时间");
          return false;
        }
        const notes = root.querySelector('[name="notes"]').value.trim();
        const body = { start_at, end_at };
        if (notes) body.notes = notes;
        if (isVac) await api.createVacation(body);
        else await api.createAvailability(body);
        C.toast(isVac ? "休假已添加" : "可约时段已添加");
        if (onDone) await onDone();
      },
    });
  }

  async function renderOverviewPage(container) {
    container.innerHTML = `<div class="loading-box">正在同步云端工作概览...</div>`;
    const month = C.monthRange();
    try {
      const [schRes, todoRes, sumRes, folRes, confRes, remRes] = await Promise.all([
        api.schedules({ page: 1, page_size: 50 }),
        api.todos({ state: "pending", page: 1, page_size: 20 }),
        api.accountingSummary({ from: month.from, to: month.to, page_size: 50 }),
        api.followups({ page: 1, page_size: 20 }),
        api.conflictOverview().catch(() => ({ data: { overlaps: [], nearby: [] } })),
        api.reminders().catch(() => ({ data: { unread: 0, items: [] } })),
      ]);
      const schedules = (schRes.data && schRes.data.items) || [];
      const todos = (todoRes.data && todoRes.data.items) || [];
      const summary = sumRes.data || { totals: [], pending_payers: 0 };
      const followups = ((folRes.data && folRes.data.items) || []).filter(
        (f) => f.stage !== "converted",
      );
      const conflicts = confRes.data || { overlaps: [], nearby: [] };
      const unread = (remRes.data && remRes.data.unread) || 0;
      syncBadges({
        schedules: schRes.data ? schRes.data.total : schedules.length,
        todos: todoRes.data ? todoRes.data.total : todos.length,
        unread,
      });

      const pendingSchedules = schedules.filter((s) => s.status === "pending").length;
      const primaryTotal = (summary.totals && summary.totals[0]) || {
        currency: C.getCurrency(),
        income: "0.00",
        outstanding: "0.00",
      };

      const conflictBanner =
        conflicts.overlaps && conflicts.overlaps.length
          ? `<div class="alert-banner danger"><span>⚠ 检测到 ${conflicts.overlaps.length} 处档期时间冲突（${conflicts.overlaps
              .slice(0, 3)
              .map((c) => C.escapeHtml(c.title))
              .join("、")}），建议尽快调整。</span><button type="button" class="btn sm secondary" data-go="schedules">查看档期</button></div>`
          : "";

      const upcoming = schedules
        .filter((s) => s.status !== "cancelled")
        .slice(0, 5)
        .map((s) => {
          const st = C.formatDateTimeParts(s.start_at);
          const ed = C.formatDateTimeParts(s.end_at);
          return (
            `<div class="schedule-row">` +
            `<div class="time">${C.escapeHtml(st.time)}<br><span style="color:#A0A6B6">${C.escapeHtml(ed.time)}</span></div>` +
            `<div class="timeline ${s.status === "pending" ? "orange" : ""}"></div>` +
            `<div style="flex:1;min-width:0"><div class="row-title">${C.escapeHtml(s.title)}</div>` +
            `<div class="row-sub">${C.escapeHtml(st.date)} · ${C.escapeHtml(s.client_name || "未关联客户")} · ${C.escapeHtml(s.location || "未填地点")}</div></div>` +
            `<div class="inline-actions">${C.statusPill(C.SCHEDULE_STATUS, s.status)}` +
            `<button type="button" class="table-action" data-ov-settle="${C.escapeHtml(s.id)}">结算</button></div>` +
            `</div>`
          );
        })
        .join("");

      const todosHtml = todos.length
        ? todos
            .slice(0, 6)
            .map(
              (t) =>
                `<div class="todo-row">` +
                `<button type="button" class="check" data-ov-done="${C.escapeHtml(t.id)}" title="标记完成"></button>` +
                `<div style="flex:1"><div class="row-title">${C.escapeHtml(t.title)}</div><div class="row-sub">${C.escapeHtml(C.TODO_CATEGORY[t.category] || t.category)}${t.due_at ? " · " + C.escapeHtml(C.formatDateTimeParts(t.due_at).label) : ""}</div></div>` +
                `${C.statusPill(C.TODO_PRIORITY, t.priority)}` +
                `</div>`,
            )
            .join("")
        : `<div class="empty">暂无待处理事项</div>`;

      const folHtml = followups.length
        ? followups
            .slice(0, 4)
            .map(
              (f) =>
                `<div class="follow-row">` +
                `<div><div class="row-title">${C.escapeHtml(f.content)}</div><div class="row-sub">${C.escapeHtml(f.client_name)} · ${C.escapeHtml(C.formatMoney(f.quote_amount, f.currency))}</div></div>` +
                `${C.statusPill(C.FOLLOWUP_STAGE, f.stage)}` +
                `</div>`,
            )
            .join("")
        : `<div class="empty">暂无进行中的商务跟进</div>`;

      if (!container.isConnected) return;
      container.innerHTML =
        conflictBanner +
        `<div class="grid stats">` +
        C.statCard("总档期数", String(schRes.data ? schRes.data.total : schedules.length), `${pendingSchedules} 个待确认`, "▣") +
        C.statCard("本月实收", C.formatMoney(primaryTotal.income, primaryTotal.currency), `${month.month} 已到账`, "￥") +
        C.statCard("本月待收", C.formatMoney(primaryTotal.outstanding, primaryTotal.currency), `${summary.pending_payers || 0} 个待结方`, "⏱") +
        C.statCard("待办事项", String(todoRes.data ? todoRes.data.total : todos.length), `${unread} 条未读提醒`, "☷") +
        `</div>` +
        `<div class="grid overview-grid">` +
        `<div class="stack">` +
        `<div class="card"><div class="card-head"><h3>近期档期安排</h3><a href="#schedules" data-go="schedules">查看全部 →</a></div>${upcoming || '<div class="empty">暂无档期，点击右上角「快捷添加」创建</div>'}</div>` +
        `<div class="card"><div class="card-head"><h3>待办清单</h3><a href="#todos" data-go="todos">管理待办 →</a></div>${todosHtml}</div>` +
        `</div>` +
        `<div class="stack">` +
        `<div class="card"><div class="card-head"><h3>快捷操作（与 App 同步）</h3></div>` +
        `<div class="quick-grid">` +
        `<button type="button" class="quick-btn" id="ov-add-schedule"><b>＋ 新建档期</b><small>含服务端冲突检测</small></button>` +
        `<button type="button" class="quick-btn" id="ov-export-bill"><b>↓ 导出账单</b><small>Excel 双表 / CSV</small></button>` +
        `<button type="button" class="quick-btn" id="ov-add-income"><b>￥ 登记收入</b><small>实时同步财务流水</small></button>` +
        `<button type="button" class="quick-btn" id="ov-add-expense"><b>↓ 记录支出</b><small>差旅妆造分类记账</small></button>` +
        `<button type="button" class="quick-btn" id="ov-go-reconcile"><b>✓ 月度对账</b><small>核对差额与快照</small></button>` +
        `<button type="button" class="quick-btn" id="ov-go-report"><b>▦ 月报统计</b><small>近 6 月实收趋势</small></button>` +
        `</div></div>` +
        `<div class="card"><div class="card-head"><h3>进行中的商务跟进</h3><a href="#followups" data-go="followups">全部线索 →</a></div>${folHtml}</div>` +
        `</div></div>`;

      C.$$("[data-go]", container).forEach((el) => {
        el.onclick = (e) => {
          e.preventDefault();
          window.cdqApp.nav(el.dataset.go);
        };
      });
      if (C.$("#ov-add-schedule"))
        C.$("#ov-add-schedule").onclick = () =>
          openScheduleModal(null, () => renderOverviewPage(container));
      if (C.$("#ov-export-bill"))
        C.$("#ov-export-bill").onclick = () => window.cdqApp.nav("export");
      if (C.$("#ov-add-income"))
        C.$("#ov-add-income").onclick = () =>
          window.cdqFinance.openCashModal("income", () => renderOverviewPage(container));
      if (C.$("#ov-add-expense"))
        C.$("#ov-add-expense").onclick = () =>
          window.cdqFinance.openCashModal("expense", () => renderOverviewPage(container));
      if (C.$("#ov-go-reconcile"))
        C.$("#ov-go-reconcile").onclick = () => window.cdqApp.nav("finance", "reconcile");
      if (C.$("#ov-go-report"))
        C.$("#ov-go-report").onclick = () => window.cdqApp.nav("finance", "report");
      C.$$("[data-ov-settle]", container).forEach((btn) => {
        btn.onclick = () =>
          window.cdqFinance.openSettlementDetailModal(btn.dataset.ovSettle, () =>
            renderOverviewPage(container),
          );
      });
      C.$$("[data-ov-done]", container).forEach((btn) => {
        btn.onclick = async () => {
          try {
            await api.completeTodo(btn.dataset.ovDone, true);
            C.toast("待办已完成");
            renderOverviewPage(container);
          } catch (err) {
            C.toast((err && err.message) || "操作失败");
          }
        };
      });
    } catch (err) {
      if (!container.isConnected) return;
      container.innerHTML = C.errorBox(err, "ov-retry");
      if (C.$("#ov-retry")) C.$("#ov-retry").onclick = () => renderOverviewPage(container);
    }
  }

  async function renderSchedulesPage(container) {
    container.innerHTML = `<div class="loading-box">正在加载档期与可约时段...</div>`;
    const rerender = () => renderSchedulesPage(container);
    const tabsHtml =
      `<div class="subtabs">` +
      [
        ["list", "档期列表"],
        ["availability", "可约时段"],
        ["vacations", "休假安排"],
      ]
        .map(
          ([k, l]) =>
            `<button type="button" class="subtab ${schedState.subtab === k ? "active" : ""}" data-sch-tab="${k}">${l}</button>`,
        )
        .join("") +
      `</div>`;

    try {
      let bodyHtml = "";
      let afterWire = null;

      if (schedState.subtab === "list") {
        const q = { page: 1, page_size: 100 };
        if (schedState.q) q.q = schedState.q;
        if (schedState.status) q.status = schedState.status;
        const [res, confRes] = await Promise.all([
          api.schedules(q),
          api.conflictOverview().catch(() => ({ data: { overlaps: [], nearby: [] } })),
        ]);
        const items = (res.data && res.data.items) || [];
        syncBadges({ schedules: res.data ? res.data.total : items.length });

        const quotesSummary = (res.data && res.data.quotes) || [];
        const quotesBar = quotesSummary.length
          ? `<div class="alert-banner info"><span>当前筛选报价合计：${quotesSummary
              .map((qItem) => C.formatMoney(qItem.amount, qItem.currency))
              .join(" · ")}（共 ${res.data.total} 条档期）</span></div>`
          : "";
        const overlapBanner =
          confRes.data && confRes.data.overlaps && confRes.data.overlaps.length
            ? `<div class="alert-banner danger"><span>⚠ 当前存在 ${confRes.data.overlaps.length} 处档期冲突：${confRes.data.overlaps
                .map((x) => C.escapeHtml(x.title))
                .join("、")}</span></div>`
            : "";

        const rows = items
          .map((s) => {
            const st = C.formatDateTimeParts(s.start_at);
            const ed = C.formatDateTimeParts(s.end_at);
            return (
              `<tr>` +
              `<td><strong>${C.escapeHtml(s.title)}</strong><div class="row-sub">${C.escapeHtml(s.category)}${s.location ? " · " + C.escapeHtml(s.location) : ""}</div></td>` +
              `<td>${C.escapeHtml(s.client_name || "未关联")}</td>` +
              `<td>${C.escapeHtml(st.date)}<div class="row-sub">${C.escapeHtml(st.time)} - ${C.escapeHtml(ed.time)}</div></td>` +
              `<td class="amount">${s.quote_amount ? C.escapeHtml(C.formatMoney(s.quote_amount, s.currency)) : "未报价"}</td>` +
              `<td>${C.statusPill(C.SCHEDULE_STATUS, s.status)}</td>` +
              `<td class="inline-actions">` +
              `<button type="button" class="table-action" data-sch-edit="${C.escapeHtml(s.id)}">编辑</button>` +
              `<button type="button" class="table-action" data-sch-settle="${C.escapeHtml(s.id)}">收款结算</button>` +
              `<button type="button" class="table-action" data-sch-hist="${C.escapeHtml(s.id)}" data-sch-title="${C.escapeHtml(s.title)}">历史</button>` +
              (s.status !== "cancelled"
                ? `<button type="button" class="table-action" style="color:var(--red)" data-sch-cancel="${C.escapeHtml(s.id)}">取消</button>`
                : "") +
              `</td></tr>`
            );
          })
          .join("");

        bodyHtml =
          overlapBanner +
          quotesBar +
          `<div class="toolbar">` +
          `<div class="inline-actions">` +
          `<input class="search" id="sch-search" placeholder="搜索档期名称或备注..." value="${C.escapeHtml(schedState.q)}">` +
          `<select class="select" id="sch-status"><option value="">全部状态</option>${Object.entries(C.SCHEDULE_STATUS)
            .map(([k, v]) => `<option value="${k}" ${schedState.status === k ? "selected" : ""}>${v.label}</option>`)
            .join("")}</select>` +
          `<button type="button" class="btn secondary" id="sch-search-btn">筛选</button>` +
          `</div>` +
          `<button type="button" class="btn primary" id="sch-create">＋ 新建档期</button>` +
          `</div>` +
          C.tableHtml(["档期与地点", "客户", "日期与时段", "合作报价", "状态", "操作"], rows, "暂无符合条件的档期");

        afterWire = () => {
          const doSearch = () => {
            schedState.q = C.$("#sch-search").value.trim();
            schedState.status = C.$("#sch-status").value;
            rerender();
          };
          C.$("#sch-search-btn").onclick = doSearch;
          C.$("#sch-status").onchange = doSearch;
          C.$("#sch-search").onkeydown = (e) => {
            if (e.key === "Enter") doSearch();
          };
          C.$("#sch-create").onclick = () => openScheduleModal(null, rerender);
          C.$$("[data-sch-edit]").forEach((btn) => {
            btn.onclick = async () => {
              try {
                const detail = (await api.schedule(btn.dataset.schEdit)).data;
                openScheduleModal(detail, rerender);
              } catch (err) {
                C.toast((err && err.message) || "加载档期详情失败");
              }
            };
          });
          C.$$("[data-sch-settle]").forEach((btn) => {
            btn.onclick = () =>
              window.cdqFinance.openSettlementDetailModal(btn.dataset.schSettle, rerender);
          });
          C.$$("[data-sch-hist]").forEach((btn) => {
            btn.onclick = () => openHistoryModal(btn.dataset.schHist, btn.dataset.schTitle);
          });
          C.$$("[data-sch-cancel]").forEach((btn) => {
            btn.onclick = async () => {
              if (!confirm("确定要取消该档期吗？历史记录仍会保留。")) return;
              try {
                await api.cancelSchedule(btn.dataset.schCancel);
                C.toast("档期已取消");
                rerender();
              } catch (err) {
                C.toast((err && err.message) || "取消失败");
              }
            };
          });
        };
      } else if (schedState.subtab === "availability") {
        const res = await api.availabilities({ page: 1, page_size: 100 });
        const items = (res.data && res.data.items) || [];
        const rows = items
          .map(
            (s) =>
              `<tr><td>${C.escapeHtml(C.formatDateTimeParts(s.start_at).label)}</td>` +
              `<td>${C.escapeHtml(C.formatDateTimeParts(s.end_at).label)}</td>` +
              `<td>${C.escapeHtml(s.notes || "—")}</td>` +
              `<td><button type="button" class="table-action" style="color:var(--red)" data-del-avail="${C.escapeHtml(s.id)}">移除</button></td></tr>`,
          )
          .join("");
        bodyHtml =
          `<div class="toolbar"><span class="row-sub">共 ${items.length} 条可约时段，将在日历与冲突检测中联动展示</span>` +
          `<div class="inline-actions"><button type="button" class="btn secondary" id="avail-add-single">＋ 单条可约</button><button type="button" class="btn primary" id="avail-add-range">＋ 按日批量设置</button></div></div>` +
          C.tableHtml(["开始时间", "结束时间", "备注", "操作"], rows, "暂无可约时段");
        afterWire = () => {
          C.$("#avail-add-single").onclick = () => openSlotModal("availability", rerender);
          C.$("#avail-add-range").onclick = () => openSlotModal("availability_range", rerender);
          C.$$("[data-del-avail]").forEach((btn) => {
            btn.onclick = async () => {
              try {
                await api.deleteAvailability(btn.dataset.delAvail);
                C.toast("可约时段已移除");
                rerender();
              } catch (err) {
                C.toast((err && err.message) || "移除失败");
              }
            };
          });
        };
      } else {
        const res = await api.vacations({ page: 1, page_size: 100 });
        const items = (res.data && res.data.items) || [];
        const rows = items
          .map(
            (s) =>
              `<tr><td>${C.escapeHtml(C.formatDateTimeParts(s.start_at).label)}</td>` +
              `<td>${C.escapeHtml(C.formatDateTimeParts(s.end_at).label)}</td>` +
              `<td>${C.escapeHtml(s.notes || "—")}</td>` +
              `<td><button type="button" class="table-action" style="color:var(--red)" data-del-vac="${C.escapeHtml(s.id)}">移除</button></td></tr>`,
          )
          .join("");
        bodyHtml =
          `<div class="toolbar"><span class="row-sub">休假期间新建档期会自动触发冲突提醒</span>` +
          `<button type="button" class="btn primary" id="vac-add">＋ 新增休假</button></div>` +
          C.tableHtml(["开始时间", "结束时间", "备注", "操作"], rows, "暂无休假安排");
        afterWire = () => {
          C.$("#vac-add").onclick = () => openSlotModal("vacation", rerender);
          C.$$("[data-del-vac]").forEach((btn) => {
            btn.onclick = async () => {
              try {
                await api.deleteVacation(btn.dataset.delVac);
                C.toast("休假已移除");
                rerender();
              } catch (err) {
                C.toast((err && err.message) || "移除失败");
              }
            };
          });
        };
      }

      if (!container.isConnected) return;
      container.innerHTML = tabsHtml + bodyHtml;
      C.$$("[data-sch-tab]", container).forEach((btn) => {
        btn.onclick = () => {
          schedState.subtab = btn.dataset.schTab;
          rerender();
        };
      });
      if (afterWire) afterWire();
    } catch (err) {
      if (!container.isConnected) return;
      container.innerHTML = tabsHtml + C.errorBox(err, "sch-retry");
      C.$$("[data-sch-tab]", container).forEach((btn) => {
        btn.onclick = () => {
          schedState.subtab = btn.dataset.schTab;
          rerender();
        };
      });
      if (C.$("#sch-retry")) C.$("#sch-retry").onclick = rerender;
    }
  }

  function renderDayDetailCard(day) {
    if (!day) return "";
    const schHtml = day.schedules.length
      ? day.schedules
          .map(
            (s) =>
              `<div class="schedule-row">` +
              `<div class="time">${C.escapeHtml(C.formatDateTimeParts(s.start_at).time)}<br><span style="color:#A0A6B6">${C.escapeHtml(C.formatDateTimeParts(s.end_at).time)}</span></div>` +
              `<div class="timeline ${s.status === "pending" ? "orange" : ""}"></div>` +
              `<div style="flex:1"><div class="row-title">${C.escapeHtml(s.title)}</div><div class="row-sub">${C.escapeHtml(s.category)}${s.client_name ? " · " + C.escapeHtml(s.client_name) : ""}${s.location ? " · " + C.escapeHtml(s.location) : ""}</div></div>` +
              `${C.statusPill(C.SCHEDULE_STATUS, s.status)}` +
              `</div>`,
          )
          .join("")
      : `<div class="row-sub">当日暂无档期</div>`;
    const todoHtml = day.todos.length
      ? day.todos
          .map(
            (t) =>
              `<div class="todo-row"><div><b>${C.escapeHtml(t.title)}</b><div class="row-sub">${C.escapeHtml(C.TODO_CATEGORY[t.category] || t.category)} · ${t.status === "done" ? "已完成" : "待办"}</div></div>${C.statusPill(C.TODO_PRIORITY, t.priority)}</div>`,
          )
          .join("")
      : `<div class="row-sub">当日暂无待办</div>`;
    const extraTags = [
      ...day.availabilities.map((a) => C.pill(`可约 ${C.formatDateTimeParts(a.start_at).time}-${C.formatDateTimeParts(a.end_at).time}`, "green")),
      ...day.vacations.map((v) => C.pill(`休假 ${v.notes || ""}`.trim(), "red")),
    ].join(" ");
    return (
      `<div class="card stack" style="margin-top:16px">` +
      `<div class="card-head"><h3>${C.escapeHtml(day.date)} 当日详情</h3>` +
      `<button type="button" class="btn sm primary" id="cal-add-on-day" data-day="${C.escapeHtml(day.date)}">＋ 在此日新建档期</button></div>` +
      (extraTags ? `<div class="tag-list">${extraTags}</div>` : "") +
      `<div class="two-col"><div><h4 style="margin:0 0 10px;font-size:13px">档期（${day.schedules.length}）</h4>${schHtml}</div>` +
      `<div><h4 style="margin:0 0 10px;font-size:13px">待办（${day.todos.length}）</h4>${todoHtml}</div></div>` +
      `</div>`
    );
  }

  async function renderCalendarPage(container) {
    container.innerHTML = `<div class="loading-box">正在加载云端日历...</div>`;
    const rerender = () => renderCalendarPage(container);
    const todayStr = C.todayCivilDate();
    try {
      const res = await api.calendar(schedState.calView, schedState.calDate);
      const cal = res.data;
      const days = cal.days || [];
      const weekStart = cal.week_start === 0 ? 0 : 1;
      const dayHeaders =
        weekStart === 0
          ? ["周日", "周一", "周二", "周三", "周四", "周五", "周六"]
          : ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];

      const selected =
        days.find((d) => d.date === schedState.selectedDay) ||
        days.find((d) => d.date === schedState.calDate) ||
        days[0] ||
        null;
      if (selected) schedState.selectedDay = selected.date;

      let gridHtml = "";
      if (schedState.calView === "month") {
        const firstDayStr = days[0] ? days[0].date : schedState.calDate.slice(0, 7) + "-01";
        const [fy, fm, fd] = firstDayStr.split("-").map(Number);
        const firstDow = new Date(Date.UTC(fy, fm - 1, fd)).getUTCDay();
        const leading = (firstDow - weekStart + 7) % 7;
        let cells = "";
        for (let i = 0; i < leading; i++) cells += `<div class="cal-cell muted"></div>`;
        days.forEach((d) => {
          const isToday = d.date === todayStr;
          const isSel = selected && selected.date === d.date;
          const evs = [
            ...d.schedules.slice(0, 2).map((s) => `<div class="cal-event ${s.status === "confirmed" ? "green" : ""}">${C.escapeHtml(s.title)}</div>`),
            ...d.vacations.slice(0, 1).map((v) => `<div class="cal-event red">休假 ${C.escapeHtml(v.notes || "")}</div>`),
            ...(d.todos.length ? [`<div class="cal-event yellow">${d.todos.length} 项待办</div>`] : []),
            ...(d.availabilities.length && !d.schedules.length ? [`<div class="cal-event gray">可约</div>`] : []),
          ].join("");
          cells += `<div class="cal-cell ${isToday ? "today" : ""}" style="${isSel ? "outline:2px solid var(--primary);outline-offset:-2px" : ""}" data-cal-day="${C.escapeHtml(d.date)}"><div class="cal-num">${Number(d.date.slice(8))}</div>${evs}</div>`;
        });
        gridHtml = `<div class="calendar-grid">${dayHeaders.map((h) => `<div class="cal-day-name">${h}</div>`).join("")}${cells}</div>`;
      } else if (schedState.calView === "week") {
        gridHtml =
          `<div class="week-grid">` +
          days
            .map((d) => {
              const isToday = d.date === todayStr;
              const evs = [
                ...d.schedules.map((s) => `<div class="cal-event ${s.status === "confirmed" ? "green" : ""}">${C.escapeHtml(C.formatDateTimeParts(s.start_at).time)} ${C.escapeHtml(s.title)}</div>`),
                ...d.todos.map((t) => `<div class="cal-event yellow">✓ ${C.escapeHtml(t.title)}</div>`),
                ...d.vacations.map(() => `<div class="cal-event red">休假</div>`),
                ...d.availabilities.map(() => `<div class="cal-event gray">可约</div>`),
              ].join("");
              return `<div class="week-col ${isToday ? "today" : ""}" data-cal-day="${C.escapeHtml(d.date)}" style="cursor:pointer"><div style="font-weight:700;font-size:12px">${C.escapeHtml(d.date.slice(5))}</div>${evs || '<span class="row-sub">无安排</span>'}</div>`;
            })
            .join("") +
          `</div>`;
      } else {
        gridHtml = "";
      }

      const titleLabel =
        schedState.calView === "month"
          ? `${schedState.calDate.slice(0, 4)}年 ${Number(schedState.calDate.slice(5, 7))}月`
          : schedState.calView === "week"
            ? `${days[0] ? days[0].date : schedState.calDate} ~ ${days[days.length - 1] ? days[days.length - 1].date : schedState.calDate}`
            : schedState.calDate;

      if (!container.isConnected) return;
      container.innerHTML =
        `<div class="toolbar">` +
        `<div class="calendar-tools">` +
        `<span class="calendar-title">${C.escapeHtml(titleLabel)}</span>` +
        `<button type="button" class="btn secondary" id="cal-prev">‹</button>` +
        `<button type="button" class="btn secondary" id="cal-today">今天</button>` +
        `<button type="button" class="btn secondary" id="cal-next">›</button>` +
        `</div>` +
        `<div class="inline-actions">` +
        `<div class="chip-group">` +
        [
          ["month", "月视图"],
          ["week", "周视图"],
          ["day", "日视图"],
        ]
          .map(
            ([v, l]) =>
              `<button type="button" class="chip-btn ${schedState.calView === v ? "active" : ""}" data-cal-view="${v}">${l}</button>`,
          )
          .join("") +
        `</div>` +
        `<button type="button" class="btn primary" id="cal-new-sch">＋ 新建档期</button>` +
        `</div></div>` +
        gridHtml +
        renderDayDetailCard(selected);

      C.$$("[data-cal-view]", container).forEach((btn) => {
        btn.onclick = () => {
          schedState.calView = btn.dataset.calView;
          rerender();
        };
      });
      C.$("#cal-prev").onclick = () => {
        schedState.calDate =
          schedState.calView === "month"
            ? C.shiftMonth(schedState.calDate.slice(0, 7), -1) + "-01"
            : schedState.calView === "week"
              ? C.shiftDate(schedState.calDate, -7)
              : C.shiftDate(schedState.calDate, -1);
        schedState.selectedDay = schedState.calDate;
        rerender();
      };
      C.$("#cal-next").onclick = () => {
        schedState.calDate =
          schedState.calView === "month"
            ? C.shiftMonth(schedState.calDate.slice(0, 7), 1) + "-01"
            : schedState.calView === "week"
              ? C.shiftDate(schedState.calDate, 7)
              : C.shiftDate(schedState.calDate, 1);
        schedState.selectedDay = schedState.calDate;
        rerender();
      };
      C.$("#cal-today").onclick = () => {
        schedState.calDate = todayStr;
        schedState.selectedDay = todayStr;
        rerender();
      };
      C.$("#cal-new-sch").onclick = () =>
        openScheduleModal(null, rerender, { date: schedState.selectedDay || schedState.calDate });
      if (C.$("#cal-add-on-day")) {
        C.$("#cal-add-on-day").onclick = () =>
          openScheduleModal(null, rerender, { date: C.$("#cal-add-on-day").dataset.day });
      }
      C.$$("[data-cal-day]", container).forEach((el) => {
        el.onclick = () => {
          schedState.selectedDay = el.dataset.calDay;
          rerender();
        };
      });
    } catch (err) {
      if (!container.isConnected) return;
      container.innerHTML = C.errorBox(err, "cal-retry");
      if (C.$("#cal-retry")) C.$("#cal-retry").onclick = rerender;
    }
  }

  window.cdqSchedule = {
    renderOverviewPage,
    renderSchedulesPage,
    renderCalendarPage,
    openScheduleModal,
    syncBadges,
  };
})();
