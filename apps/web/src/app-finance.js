(function () {
  const C = window.cdqCore;
  const api = window.cdqApi;

  const financeState = {
    subtab: "ledger",
    ledgerFrom: C.monthRange().from,
    ledgerTo: C.monthRange().to,
    ledgerKind: "",
    ledgerCurrency: "",
    ledgerScheduleId: "",
    reportMonth: C.todayCivilDate().slice(0, 7),
    reportCurrency: "",
    reconcileMonth: C.todayCivilDate().slice(0, 7),
    exportForm: {
      from: C.monthRange().from,
      to: C.monthRange().to,
      kind: "",
      currency: "",
      category: "",
      schedule_id: "",
      format: "xlsx",
    },
    exportPreview: null,
    exportPreviewError: null,
    exportBusy: false,
    exportNotice: null,
  };

  async function ensureReferenceData() {
    const tasks = [];
    if (!window.cdqState.categories) {
      tasks.push(
        api
          .categories()
          .then((r) => {
            window.cdqState.categories = r.data;
          })
          .catch(() => {}),
      );
    }
    if (!window.cdqState.schedulesCache) {
      tasks.push(
        loadScheduleOptions(),
      );
    }
    if (tasks.length) await Promise.all(tasks);
  }

  async function loadScheduleOptions() {
    const options = [];
    try {
      for (let page = 1; ; page++) {
        const { data } = await api.schedules({ page, page_size: 100 });
        options.push(...data.items);
        if (!data.items.length || options.length >= data.total) break;
      }
      window.cdqState.schedulesCache = options;
    } catch {
      window.cdqState.schedulesCache = null;
    }
  }

  function enabledCategories(kind) {
    const cat = window.cdqState.categories;
    if (cat && Array.isArray(cat[kind]) && cat[kind].length) {
      const active = cat[kind].filter((x) => x.enabled).map((x) => x.name);
      if (active.length) return active;
    }
    return kind === "income"
      ? C.DEFAULT_INCOME_CATEGORIES
      : C.DEFAULT_EXPENSE_CATEGORIES;
  }

  function allExportCategoryNames() {
    const set = new Set();
    const cat = window.cdqState.categories;
    if (cat) {
      (cat.income || []).forEach((x) => set.add(x.name));
      (cat.expense || []).forEach((x) => set.add(x.name));
      (cat.history || []).forEach((x) => set.add(x));
    }
    C.DEFAULT_INCOME_CATEGORIES.forEach((x) => set.add(x));
    C.DEFAULT_EXPENSE_CATEGORIES.forEach((x) => set.add(x));
    return Array.from(set);
  }

  function buildExportQuery(includeFormat) {
    const f = financeState.exportForm;
    const body = { from: f.from, to: f.to };
    if (f.kind) body.kind = f.kind;
    if (f.currency) body.currency = f.currency;
    if (f.category) body.category = f.category;
    if (f.schedule_id) body.schedule_id = f.schedule_id;
    if (includeFormat) body.format = f.format;
    return body;
  }

  function setExportPreset(preset) {
    const today = C.todayCivilDate();
    const ym = today.slice(0, 7);
    const [y, m] = ym.split("-").map(Number);
    if (preset === "this_month") {
      const r = C.monthRange(ym);
      financeState.exportForm.from = r.from;
      financeState.exportForm.to = r.to;
    } else if (preset === "last_month") {
      const r = C.monthRange(C.shiftMonth(ym, -1));
      financeState.exportForm.from = r.from;
      financeState.exportForm.to = r.to;
    } else if (preset === "last_3m") {
      const rStart = C.monthRange(C.shiftMonth(ym, -2));
      const rEnd = C.monthRange(ym);
      financeState.exportForm.from = rStart.from;
      financeState.exportForm.to = rEnd.to;
    } else if (preset === "quarter") {
      const qStartMonth = Math.floor((m - 1) / 3) * 3 + 1;
      const rStart = C.monthRange(`${y}-${String(qStartMonth).padStart(2, "0")}`);
      const rEnd = C.monthRange(`${y}-${String(qStartMonth + 2).padStart(2, "0")}`);
      financeState.exportForm.from = rStart.from;
      financeState.exportForm.to = rEnd.to;
    } else if (preset === "year") {
      financeState.exportForm.from = `${y}-01-01`;
      financeState.exportForm.to = `${y}-12-31`;
    }
  }

  let previewRequest = 0;
  async function loadExportPreview() {
    const request = ++previewRequest;
    const f = financeState.exportForm;
    financeState.exportPreview = null;
    financeState.exportPreviewError = null;
    if (!f.from || !f.to || f.from > f.to) {
      financeState.exportPreview = null;
      financeState.exportPreviewError = new Error("开始日期不能晚于结束日期");
      return;
    }
    try {
      const q = buildExportQuery(false);
      q.page_size = 1;
      const res = await api.accountingTransactions(q);
      if (request !== previewRequest) return;
      financeState.exportPreview = res.data;
    } catch (err) {
      if (request !== previewRequest) return;
      financeState.exportPreview = null;
      financeState.exportPreviewError = err;
    }
  }

  async function executeStatementExport(format, rerender) {
    if (financeState.exportBusy || !financeState.exportPreview) return;
    const f = financeState.exportForm;
    if (!f.from || !f.to || f.from > f.to) {
      C.toast("请选择正确的开始与结束日期");
      return;
    }
    if (financeState.exportPreview && financeState.exportPreview.total > 10000) {
      C.toast("单次导出上限为 10,000 条记录，请缩小日期范围");
      return;
    }
    f.format = format;
    const payload = buildExportQuery(true);
    financeState.exportBusy = true;
    financeState.exportNotice = {
      type: "info",
      text: `正在向云端提交 ${format === "xlsx" ? "Excel (.xlsx)" : "CSV (.csv)"} 账单生成任务...`,
    };
    rerender();

    try {
      let job = (await api.createAccountingExport(payload)).data;
      financeState.exportNotice = {
        type: "info",
        text: `账单任务已创建，正在生成文件（状态：${job.status}）...`,
      };
      rerender();

      for (let i = 0; job.status === "pending" && i < 60; i++) {
        await new Promise((r) => setTimeout(r, 600));
        job = (await api.accountingExportStatus(job.id)).data;
      }

      if (job.status !== "ready") {
        financeState.exportNotice = {
          type: "danger",
          text:
            job.status === "pending"
              ? "账单生成时间较长，请稍后重试。"
              : job.status === "expired"
                ? "账单文件已过期，请重新发起导出。"
                : "账单生成失败，请检查筛选范围后重试。",
        };
        C.toast(financeState.exportNotice.text);
        return;
      }

      const dl = await api.downloadAccountingExport(job.id, job.format);
      const record = {
        id: job.id,
        format: job.format,
        rows: job.rows,
        expires_at: job.expires_at,
        from: payload.from,
        to: payload.to,
        kind: payload.kind || "all",
        filename: dl.filename,
        created_at: new Date().toISOString(),
      };
      window.cdqState.exportHistory.unshift(record);
      if (window.cdqState.exportHistory.length > 20) {
        window.cdqState.exportHistory.pop();
      }
      financeState.exportNotice = {
        type: "ok",
        text: `已成功导出 ${job.format === "xlsx" ? "Excel" : "CSV"} 账单：${dl.filename}（共 ${job.rows ?? 0} 条记录，10 分钟内可在下方历史列表中再次下载）。`,
      };
      C.toast(`已下载 ${dl.filename}`);
    } catch (err) {
      financeState.exportNotice = {
        type: "danger",
        text: (err && err.message) || "账单导出失败，请重试",
      };
      C.toast(financeState.exportNotice.text);
    } finally {
      financeState.exportBusy = false;
      rerender();
    }
  }

  function renderExportStudioHtml() {
    const f = financeState.exportForm;
    const p = financeState.exportPreview;
    const busy = financeState.exportBusy;
    const schedules = window.cdqState.schedulesCache || [];
    const categories = allExportCategoryNames();
    const notice = financeState.exportNotice;
    const history = window.cdqState.exportHistory || [];

    const totalsHtml =
      p && Array.isArray(p.totals) && p.totals.length
        ? p.totals
            .map(
              (t) =>
                `<div class="summary-row"><span>${C.escapeHtml(t.currency)} 实收 / 支出</span><strong><span class="amount in">${C.escapeHtml(C.formatMoney(t.income, t.currency))}</span> / <span class="amount out">${C.escapeHtml(C.formatMoney(t.expense, t.currency))}</span></strong></div>` +
                `<div class="summary-row"><span>${C.escapeHtml(t.currency)} 净额（${t.income_count} 笔收入 · ${t.expense_count} 笔支出）</span><strong>${C.escapeHtml(C.formatMoney(t.net, t.currency))}</strong></div>`,
            )
            .join("")
        : `<div class="summary-row"><span>当前范围内暂无收支流水</span><strong>0.00</strong></div>`;

    const historyRows = history
      .map((item) => {
        const expired = item.expires_at && new Date(item.expires_at).getTime() <= Date.now();
        const kindLabel =
          item.kind === "income" ? "仅收入" : item.kind === "expense" ? "仅支出" : "全部账目";
        return (
          `<tr>` +
          `<td><strong>${C.escapeHtml(item.filename)}</strong><div class="row-sub">${C.escapeHtml(item.from)} 至 ${C.escapeHtml(item.to)} · ${kindLabel}</div></td>` +
          `<td>${C.pill(item.format.toUpperCase(), item.format === "xlsx" ? "green" : "blue")}</td>` +
          `<td>${item.rows ?? 0} 条</td>` +
          `<td>${C.escapeHtml(C.formatDateTimeParts(item.expires_at).label)}</td>` +
          `<td>${
            expired
              ? C.pill("已过期", "red")
              : `<button type="button" class="btn sm secondary" data-redownload-export="${C.escapeHtml(item.id)}" data-export-format="${C.escapeHtml(item.format)}">重新下载</button>`
          }</td>` +
          `</tr>`
        );
      })
      .join("");

    return (
      `<div class="stack">` +
      (notice
        ? `<div class="alert-banner ${C.escapeHtml(notice.type)}"><span>${C.escapeHtml(notice.text)}</span></div>`
        : "") +
      `<div class="export-layout">` +
      `<div class="card stack">` +
      `<div class="card-head"><h3>导出范围设置</h3></div>` +
      `<div><label style="display:block;font-size:11px;color:#687084;font-weight:600;margin-bottom:6px">快捷时间范围</label>` +
      `<div class="chip-group">` +
      `<button type="button" class="chip-btn" data-exp-preset="this_month">本月</button>` +
      `<button type="button" class="chip-btn" data-exp-preset="last_month">上月</button>` +
      `<button type="button" class="chip-btn" data-exp-preset="last_3m">近 3 个月</button>` +
      `<button type="button" class="chip-btn" data-exp-preset="quarter">本季度</button>` +
      `<button type="button" class="chip-btn" data-exp-preset="year">本年</button>` +
      `</div></div>` +
      `<div class="form-grid">` +
      `<div class="field"><label for="exp-from">开始日期 *</label><input id="exp-from" type="date" value="${C.escapeHtml(f.from)}" ${busy ? "disabled" : ""}></div>` +
      `<div class="field"><label for="exp-to">结束日期 *</label><input id="exp-to" type="date" value="${C.escapeHtml(f.to)}" ${busy ? "disabled" : ""}></div>` +
      `<div class="field"><label for="exp-currency">币种筛选</label><select id="exp-currency" ${busy ? "disabled" : ""}>` +
      `<option value="">全部币种</option>` +
      Object.entries(C.CURRENCY_LABELS)
        .map(([k, v]) => `<option value="${k}" ${f.currency === k ? "selected" : ""}>${v}</option>`)
        .join("") +
      `</select></div>` +
      `<div class="field"><label for="exp-category">分类筛选</label><select id="exp-category" ${busy ? "disabled" : ""}>` +
      `<option value="">全部分类</option>` +
      categories
        .map((c) => `<option value="${C.escapeHtml(c)}" ${f.category === c ? "selected" : ""}>${C.escapeHtml(c)}</option>`)
        .join("") +
      `</select></div>` +
      `<div class="field full"><label for="exp-schedule">关联档期筛选</label><select id="exp-schedule" ${busy ? "disabled" : ""}>` +
      `<option value="">${window.cdqState.schedulesCache ? `全部档期（共 ${schedules.length} 个合作项目）` : "全部档期（档期列表暂不可用）"}</option>` +
      schedules
        .map(
          (s) =>
            `<option value="${C.escapeHtml(s.id)}" ${f.schedule_id === s.id ? "selected" : ""}>${C.escapeHtml(s.title)}（${C.escapeHtml(C.formatDateTimeParts(s.start_at).date)}）</option>`,
        )
        .join("") +
      `</select></div>` +
      `</div>` +
      `<div><label style="display:block;font-size:11px;color:#687084;font-weight:600;margin-bottom:6px">收支类型</label>` +
      `<div class="chip-group">` +
      [
        ["", "全部账目"],
        ["income", "仅收入"],
        ["expense", "仅支出"],
      ]
        .map(
          ([val, label]) =>
            `<button type="button" class="chip-btn ${f.kind === val ? "active" : ""}" data-exp-kind="${val}" ${busy ? "disabled" : ""}>${label}</button>`,
        )
        .join("") +
      `</div></div>` +
      `<div><label style="display:block;font-size:11px;color:#687084;font-weight:600;margin-bottom:6px">导出文件格式</label>` +
      `<div class="format-grid">` +
      `<button type="button" class="format-card ${f.format === "xlsx" ? "active" : ""}" data-exp-format="xlsx" ${busy ? "disabled" : ""}>` +
      `<span class="format-badge">XLSX</span><b>Excel 账单</b><small>含「汇总」与「明细」两个工作表</small></button>` +
      `<button type="button" class="format-card ${f.format === "csv" ? "active" : ""}" data-exp-format="csv" ${busy ? "disabled" : ""}>` +
      `<span class="format-badge">CSV</span><b>CSV 表格</b><small>UTF-8 通用纯文本格式，兼容 Excel / WPS / Numbers</small></button>` +
      `</div></div>` +
      `</div>` +
      `<div class="card stack">` +
      `<div class="card-head"><h3>预计导出数据摘要</h3><button type="button" class="btn sm secondary" id="exp-refresh-preview" ${busy ? "disabled" : ""}>刷新统计</button></div>` +
      (financeState.exportPreviewError
        ? C.errorBox(financeState.exportPreviewError)
        : p
          ? `<div class="summary-box">` +
            `<div class="summary-row"><span>账单区间</span><strong>${C.escapeHtml(f.from)} 至 ${C.escapeHtml(f.to)}</strong></div>` +
            `<div class="summary-row"><span>匹配流水条数</span><strong>${p.total} 条</strong></div>` +
            totalsHtml +
            `</div>` +
            (p.total > 10000
              ? `<div class="alert-banner warn"><span>超过单次 10,000 条导出限制，请缩小日期范围或增加筛选条件。</span></div>`
              : "")
          : `<div class="loading-box">正在统计账单预览...</div>`) +
      `<div class="inline-actions" style="margin-top:4px">` +
      `<button type="button" class="btn ${f.format === "xlsx" ? "primary" : "secondary"}" id="exp-submit-xlsx" style="flex:1" ${busy || !p || p.total > 10000 ? "disabled" : ""}>${busy && f.format === "xlsx" ? "正在生成 Excel..." : "↓ 导出 Excel 账单"}</button>` +
      `<button type="button" class="btn ${f.format === "csv" ? "primary" : "secondary"}" id="exp-submit-csv" style="flex:1" ${busy || !p || p.total > 10000 ? "disabled" : ""}>${busy && f.format === "csv" ? "正在生成 CSV..." : "↓ 导出 CSV 表格"}</button>` +
      `</div>` +
      `<p class="row-sub" style="margin:0;line-height:1.6">导出文件由统一后端异步生成（含完整审计记录），文件下载链接 10 分钟内有效。如需导出个人全量账户档案（ZIP），可前往「个人中心 → 隐私与数据导出」。</p>` +
      `</div>` +
      `</div>` +
      `<div class="card">` +
      `<div class="card-head"><h3>本次会话导出记录</h3><span class="row-sub">文件 10 分钟内支持直接重新下载</span></div>` +
      (historyRows
        ? C.tableHtml(["文件与账单区间", "格式", "记录数", "有效截止时间", "操作"], historyRows)
        : `<div class="empty">本次会话尚未导出账单</div>`) +
      `</div>` +
      `</div>`
    );
  }

  function wireExportStudio(rerender) {
    const refreshPreviewAndDraw = async () => {
      const preview = loadExportPreview();
      C.$("#exp-submit-xlsx").disabled = true;
      C.$("#exp-submit-csv").disabled = true;
      const request = previewRequest;
      await preview;
      if (request !== previewRequest) return;
      rerender();
    };
    C.$$("[data-exp-preset]").forEach((btn) => {
      btn.onclick = () => {
        if (financeState.exportBusy) return;
        setExportPreset(btn.dataset.expPreset);
        refreshPreviewAndDraw();
      };
    });
    const bindField = (id, key) => {
      const el = C.$(id);
      if (!el) return;
      el.onchange = () => {
        financeState.exportForm[key] = el.value;
        refreshPreviewAndDraw();
      };
    };
    bindField("#exp-from", "from");
    bindField("#exp-to", "to");
    bindField("#exp-currency", "currency");
    bindField("#exp-category", "category");
    bindField("#exp-schedule", "schedule_id");

    C.$$("[data-exp-kind]").forEach((btn) => {
      btn.onclick = () => {
        financeState.exportForm.kind = btn.dataset.expKind;
        refreshPreviewAndDraw();
      };
    });
    C.$$("[data-exp-format]").forEach((btn) => {
      btn.onclick = () => {
        financeState.exportForm.format = btn.dataset.expFormat;
        rerender();
      };
    });
    const refreshBtn = C.$("#exp-refresh-preview");
    if (refreshBtn) refreshBtn.onclick = refreshPreviewAndDraw;
    const xlsxBtn = C.$("#exp-submit-xlsx");
    if (xlsxBtn) xlsxBtn.onclick = () => executeStatementExport("xlsx", rerender);
    const csvBtn = C.$("#exp-submit-csv");
    if (csvBtn) csvBtn.onclick = () => executeStatementExport("csv", rerender);

    C.$$("[data-redownload-export]").forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          const dl = await api.downloadAccountingExport(
            btn.dataset.redownloadExport,
            btn.dataset.exportFormat,
          );
          C.toast(`已重新下载 ${dl.filename}`);
        } catch (err) {
          C.toast((err && err.message) || "文件已过期或下载失败");
          rerender();
        } finally {
          btn.disabled = false;
        }
      };
    });
  }

  function openCashModal(kind, onDone) {
    const isIncome = kind === "income";
    const cats = enabledCategories(kind);
    const methods = isIncome ? C.INCOME_METHODS : C.EXPENSE_METHODS;
    const schedules = window.cdqState.schedulesCache || [];
    const defaultCur = C.getCurrency();
    C.openModal({
      kicker: "财务记账",
      title: isIncome ? "登记收入" : "记录支出",
      html:
        `<div class="form-grid">` +
        `<div class="field full"><label>${isIncome ? "收入项目" : "支出项目"} *</label><input name="title" maxlength="240" placeholder="例如：品牌专场尾款 / 交通差旅"></div>` +
        `<div class="field"><label>金额 *</label><input name="amount" type="text" inputmode="decimal" placeholder="例如：3200.00"></div>` +
        `<div class="field"><label>币种 *</label><select name="currency">${Object.entries(C.CURRENCY_LABELS)
          .map(([k, v]) => `<option value="${k}" ${k === defaultCur ? "selected" : ""}>${v}</option>`)
          .join("")}</select></div>` +
        `<div class="field"><label>分类 *</label><select name="category">${cats
          .map((c) => `<option value="${C.escapeHtml(c)}">${C.escapeHtml(c)}</option>`)
          .join("")}</select></div>` +
        `<div class="field"><label>方式 *</label><select name="method">${methods
          .map((m) => `<option value="${m}">${C.PAYMENT_METHOD[m]}</option>`)
          .join("")}</select></div>` +
        `<div class="field"><label>${isIncome ? "到账日期" : "支出日期"} *</label><input name="occurred_on" type="date" value="${C.todayCivilDate()}"></div>` +
        `<div class="field"><label>关联档期（可选）</label><select name="schedule_id"><option value="">不关联档期</option>${schedules
          .map((s) => `<option value="${C.escapeHtml(s.id)}">${C.escapeHtml(s.title)}</option>`)
          .join("")}</select></div>` +
        `<div class="field full"><label>备注</label><textarea name="notes" maxlength="5000" placeholder="可补充发票、合作方或说明"></textarea></div>` +
        `</div>`,
      onSave: async (root) => {
        const title = root.querySelector('[name="title"]').value.trim();
        const amount = C.normalizeMoneyInput(root.querySelector('[name="amount"]').value);
        const currency = root.querySelector('[name="currency"]').value;
        const category = root.querySelector('[name="category"]').value;
        const method = root.querySelector('[name="method"]').value;
        const occurred_on = root.querySelector('[name="occurred_on"]').value;
        const schedule_id = root.querySelector('[name="schedule_id"]').value || null;
        const notes = root.querySelector('[name="notes"]').value.trim();
        if (!title) {
          C.toast("请填写项目名称");
          return false;
        }
        if (!amount || !/[1-9]/.test(amount)) {
          C.toast("请填写大于 0 的规范金额（最多两位小数）");
          return false;
        }
        if (!occurred_on) {
          C.toast("请选择日期");
          return false;
        }
        const body = { title, amount, currency, category, method, occurred_on };
        if (schedule_id) body.schedule_id = schedule_id;
        if (notes) body.notes = notes;
        if (isIncome) await api.createIncome(body);
        else await api.createExpense(body);
        C.toast(isIncome ? "收入已入账" : "支出已记录");
        if (onDone) await onDone();
      },
    });
  }

  function openCollectModal(scheduleId, scheduleTitle, currency, defaultAmount, onDone) {
    C.openModal({
      kicker: "档期收款",
      title: `登记收款 · ${scheduleTitle}`,
      html:
        `<div class="form-grid">` +
        `<div class="field"><label>实收金额 *</label><input name="amount" type="text" inputmode="decimal" value="${C.escapeHtml(defaultAmount || "")}" placeholder="例如：5000.00"></div>` +
        `<div class="field"><label>币种 *</label><select name="currency">${Object.entries(C.CURRENCY_LABELS)
          .map(([k, v]) => `<option value="${k}" ${k === (currency || C.getCurrency()) ? "selected" : ""}>${v}</option>`)
          .join("")}</select></div>` +
        `<div class="field"><label>收款阶段 *</label><select name="stage">${Object.entries(C.PAYMENT_STAGE)
          .map(([k, v]) => `<option value="${k}">${v}</option>`)
          .join("")}</select></div>` +
        `<div class="field"><label>收款方式 *</label><select name="method">${C.COLLECT_METHODS.map(
          (m) => `<option value="${m}">${C.PAYMENT_METHOD[m]}</option>`,
        ).join("")}</select></div>` +
        `<div class="field"><label>到账日期 *</label><input name="paid_on" type="date" value="${C.todayCivilDate()}"></div>` +
        `<div class="field full"><label>备注</label><textarea name="notes" maxlength="5000" placeholder="可填写打款流水号或说明"></textarea></div>` +
        `</div>`,
      onSave: async (root) => {
        const amount = C.normalizeMoneyInput(root.querySelector('[name="amount"]').value);
        const cur = root.querySelector('[name="currency"]').value;
        const stage = root.querySelector('[name="stage"]').value;
        const method = root.querySelector('[name="method"]').value;
        const paid_on = root.querySelector('[name="paid_on"]').value;
        const notes = root.querySelector('[name="notes"]').value.trim();
        if (!amount || !/[1-9]/.test(amount)) {
          C.toast("请填写大于 0 的规范金额");
          return false;
        }
        const body = { amount, currency: cur, stage, method, paid_on };
        if (notes) body.notes = notes;
        await api.createSchedulePayment(scheduleId, body);
        C.toast("档期收款已登记");
        if (onDone) await onDone();
      },
    });
  }

  async function openSettlementDetailModal(scheduleId, onChanged) {
    try {
      const { data: st } = await api.scheduleSettlement(scheduleId);
      const paymentsHtml = st.payments.length
        ? st.payments
            .map(
              (p) =>
                `<tr>` +
                `<td>${C.escapeHtml(p.paid_on)}</td>` +
                `<td>${C.escapeHtml(C.PAYMENT_STAGE[p.stage] || p.stage)}</td>` +
                `<td>${C.escapeHtml(C.PAYMENT_METHOD[p.method] || p.method)}</td>` +
                `<td class="amount in">${C.escapeHtml(C.formatMoney(p.amount, p.currency))}</td>` +
                `<td>${p.reversed_at ? C.pill("已冲正", "red") + `<div class="row-sub">${C.escapeHtml(p.reversal_reason || "")}</div>` : C.pill("正常", "green")}</td>` +
                `<td>${
                  p.reversed_at
                    ? "—"
                    : `<button type="button" class="btn sm danger" data-reverse-pay="${C.escapeHtml(p.id)}">冲正</button>`
                }</td>` +
                `</tr>`,
            )
            .join("")
        : `<tr><td colspan="6"><div class="empty">暂无收款记录</div></td></tr>`;

      C.openModal({
        kicker: "档期结算详情",
        title: st.title,
        hideSave: true,
        cancelText: "关闭",
        html:
          `<div class="detail-kv">` +
          `<div><small>客户 / 合作方</small><b>${C.escapeHtml(st.client_name || "未关联")}</b></div>` +
          `<div><small>结算状态</small><b>${C.statusPill(C.SETTLEMENT_STATUS, st.status)}</b></div>` +
          `<div><small>报价 / 应收</small><b>${C.escapeHtml(C.formatMoney(st.receivable ?? st.quote_amount, st.currency))}</b></div>` +
          `<div><small>累计已收</small><b class="amount in">${C.escapeHtml(C.formatMoney(st.received, st.currency))}</b></div>` +
          `<div><small>剩余待收</small><b class="amount out">${C.escapeHtml(C.formatMoney(st.outstanding, st.currency))}</b></div>` +
          `<div><small>结算截止日</small><b>${C.escapeHtml(st.settlement_due || "未设置")}</b></div>` +
          `</div>` +
          `<div class="inline-actions" style="margin-bottom:12px">` +
          `<button type="button" class="btn sm primary" id="st-modal-collect">＋ 登记收款</button>` +
          `</div>` +
          `<div class="table-wrap"><table style="min-width:500px"><thead><tr><th>日期</th><th>阶段</th><th>方式</th><th>金额</th><th>状态</th><th>操作</th></tr></thead><tbody>${paymentsHtml}</tbody></table></div>`,
        onOpen: (root) => {
          const addBtn = root.querySelector("#st-modal-collect");
          if (addBtn) {
            addBtn.onclick = () => {
              openCollectModal(
                st.schedule_id,
                st.title,
                st.currency,
                st.outstanding && Number(st.outstanding) > 0 ? st.outstanding : "",
                async () => {
                  if (onChanged) await onChanged();
                },
              );
            };
          }
          root.querySelectorAll("[data-reverse-pay]").forEach((btn) => {
            btn.onclick = () => {
              const payId = btn.dataset.reversePay;
              C.openModal({
                kicker: "冲正误录收款",
                title: "确认冲正该笔收款",
                saveText: "确认冲正",
                html:
                  `<div class="alert-banner warn"><span>冲正会保留原始流水并生成对冲记录，确保账目可追溯。</span></div>` +
                  `<div class="field"><label>冲正原因 *</label><textarea name="reason" maxlength="500" placeholder="例如：金额录入错误 / 重复记账"></textarea></div>`,
                onSave: async (r2) => {
                  const reason = r2.querySelector('[name="reason"]').value.trim();
                  if (!reason) {
                    C.toast("请填写冲正原因");
                    return false;
                  }
                  await api.reversePayment(payId, reason);
                  C.toast("已冲正该笔收款");
                  if (onChanged) await onChanged();
                },
              });
            };
          });
        },
      });
    } catch (err) {
      C.toast((err && err.message) || "加载结算详情失败");
    }
  }

  function openDeclareDiffModal(group, month, onDone) {
    C.openModal({
      kicker: "月度对账 · 差额核查",
      title: `标记待核差额 · ${group.payer_name}`,
      saveText: "提交差额",
      html:
        `<div class="detail-kv">` +
        `<div><small>对账月份</small><b>${C.escapeHtml(month)}</b></div>` +
        `<div><small>当前系统实收</small><b>${C.escapeHtml(C.formatMoney(group.received, group.currency))}</b></div>` +
        `</div>` +
        `<div class="form-grid">` +
        `<div class="field"><label>差额原因 *</label><select name="reason">${Object.entries(C.DIFF_REASON)
          .map(([k, v]) => `<option value="${k}">${v}</option>`)
          .join("")}</select></div>` +
        `<div class="field"><label>核对后实际金额（${C.escapeHtml(group.currency)}）*</label><input name="actual" type="text" inputmode="decimal" value="${C.escapeHtml(group.received)}" placeholder="例如：12000.00"></div>` +
        `</div>`,
      onSave: async (root) => {
        const reason = root.querySelector('[name="reason"]').value;
        const actual = C.normalizeMoneyInput(root.querySelector('[name="actual"]').value);
        if (actual === null || actual === "") {
          C.toast("请填写合法金额");
          return false;
        }
        await api.declareDifference({
          month,
          payer_id: group.payer_id,
          currency: group.currency,
          version: group.version,
          reason,
          actual,
        });
        C.toast("待核差额已登记");
        if (onDone) await onDone();
      },
    });
  }

  async function renderFinancePage(container, initialSubtab) {
    if (initialSubtab) financeState.subtab = initialSubtab;
    container.innerHTML = `<div class="loading-box">正在同步云端财务数据...</div>`;
    await ensureReferenceData();

    const tabs = [
      ["ledger", "收支流水"],
      ["settlement", "档期结算"],
      ["export", "↓ 账单导出"],
      ["report", "月报统计"],
      ["reconcile", "月度对账"],
      ["categories", "收支分类"],
    ];

    const tabsHtml =
      `<div class="subtabs">` +
      tabs
        .map(
          ([key, label]) =>
            `<button type="button" class="subtab ${financeState.subtab === key ? "active" : ""}" data-fin-tab="${key}">${label}</button>`,
        )
        .join("") +
      `</div>`;

    const rerender = () => renderFinancePage(container);

    try {
      let bodyHtml = "";
      let afterWire = null;

      if (financeState.subtab === "export") {
        if (!financeState.exportPreview && !financeState.exportPreviewError) {
          await loadExportPreview();
        }
        bodyHtml = renderExportStudioHtml();
        afterWire = () => wireExportStudio(rerender);
      } else if (financeState.subtab === "ledger" || financeState.subtab === "settlement") {
        const sumQuery = { from: financeState.ledgerFrom, to: financeState.ledgerTo, page_size: 100 };
        if (financeState.ledgerCurrency) sumQuery.currency = financeState.ledgerCurrency;
        const txQuery = Object.assign({}, sumQuery);
        if (financeState.ledgerKind) txQuery.kind = financeState.ledgerKind;
        if (financeState.ledgerScheduleId) txQuery.schedule_id = financeState.ledgerScheduleId;

        const [sumRes, txRes] = await Promise.all([
          api.accountingSummary(sumQuery),
          api.accountingTransactions(txQuery),
        ]);
        const summary = sumRes.data;
        const tx = txRes.data;
        const primaryTotal = (summary.totals && summary.totals[0]) || {
          currency: C.getCurrency(),
          income: "0.00",
          expense: "0.00",
          net: "0.00",
          outstanding: "0.00",
          income_count: 0,
          expense_count: 0,
        };

        const statsHtml =
          `<div class="grid stats">` +
          C.statCard("区间实收", C.formatMoney(primaryTotal.income, primaryTotal.currency), `${primaryTotal.income_count} 笔收入`, "￥") +
          C.statCard("区间支出", C.formatMoney(primaryTotal.expense, primaryTotal.currency), `${primaryTotal.expense_count} 笔支出`, "↓") +
          C.statCard("净收益", C.formatMoney(primaryTotal.net, primaryTotal.currency), `${financeState.ledgerFrom} ~ ${financeState.ledgerTo}`, "◈") +
          C.statCard("待收尾款", C.formatMoney(primaryTotal.outstanding, primaryTotal.currency), `${summary.pending_payers} 个待结方`, "⏱") +
          `</div>`;

        const multiCurrencyBanner =
          summary.totals && summary.totals.length > 1
            ? `<div class="alert-banner info"><span>多币种汇总：` +
              summary.totals
                .map(
                  (t) =>
                    `${t.currency} 实收 ${C.formatMoney(t.income, t.currency)} / 支出 ${C.formatMoney(t.expense, t.currency)} / 待收 ${C.formatMoney(t.outstanding, t.currency)}`,
                )
                .join(" · ") +
              `</span></div>`
            : "";

        const filterBar =
          `<div class="toolbar">` +
          `<div class="inline-actions">` +
          `<input class="select" type="date" id="fin-from" value="${C.escapeHtml(financeState.ledgerFrom)}">` +
          `<span class="row-sub">至</span>` +
          `<input class="select" type="date" id="fin-to" value="${C.escapeHtml(financeState.ledgerTo)}">` +
          `<select class="select" id="fin-currency"><option value="">全部币种</option>${Object.keys(C.CURRENCY_LABELS)
            .map((k) => `<option value="${k}" ${financeState.ledgerCurrency === k ? "selected" : ""}>${k}</option>`)
            .join("")}</select>` +
          (financeState.subtab === "ledger"
            ? `<select class="select" id="fin-kind"><option value="">全部收支</option><option value="income" ${financeState.ledgerKind === "income" ? "selected" : ""}>仅收入</option><option value="expense" ${financeState.ledgerKind === "expense" ? "selected" : ""}>仅支出</option></select>`
            : "") +
          `</div>` +
          `<div class="inline-actions">` +
          `<button type="button" class="btn secondary" id="fin-go-export">↓ 导出当前账单</button>` +
          `<button type="button" class="btn secondary" id="fin-add-expense">＋ 记录支出</button>` +
          `<button type="button" class="btn primary" id="fin-add-income">＋ 登记收入</button>` +
          `</div></div>`;

        if (financeState.subtab === "ledger") {
          const rows = (tx.items || [])
            .map((t) => {
              const isIn = t.kind === "income";
              return (
                `<tr>` +
                `<td>${C.pill(isIn ? "收入" : "支出", isIn ? "green" : "red")}${t.reversed_at ? ` ${C.pill("已冲正", "yellow")}` : ""}</td>` +
                `<td><strong>${C.escapeHtml(t.title)}</strong>${t.schedule_title ? `<div class="row-sub">档期：${C.escapeHtml(t.schedule_title)}</div>` : ""}${t.notes ? `<div class="row-sub">${C.escapeHtml(t.notes)}</div>` : ""}</td>` +
                `<td>${C.escapeHtml(t.category)}</td>` +
                `<td>${C.escapeHtml(C.PAYMENT_METHOD[t.method] || t.method)}</td>` +
                `<td>${C.escapeHtml(t.occurred_on)}</td>` +
                `<td class="amount ${isIn ? "in" : "out"}">${isIn ? "+" : "-"}${C.escapeHtml(C.formatMoney(t.amount, t.currency))}</td>` +
                `<td>${
                  t.schedule_id
                    ? `<button type="button" class="table-action" data-open-settlement="${C.escapeHtml(t.schedule_id)}">结算明细</button>`
                    : "—"
                }</td>` +
                `</tr>`
              );
            })
            .join("");
          bodyHtml =
            statsHtml +
            multiCurrencyBanner +
            filterBar +
            C.tableHtml(["类型", "项目与关联档期", "分类", "方式", "日期", "金额", "操作"], rows, "该日期范围内暂无收支流水");
        } else {
          const rows = (summary.items || [])
            .map((s) => {
              return (
                `<tr>` +
                `<td><strong>${C.escapeHtml(s.title)}</strong><div class="row-sub">${C.escapeHtml(s.category)} · ${C.escapeHtml(C.formatDateTimeParts(s.start_at).date)}</div></td>` +
                `<td>${C.escapeHtml(s.client_name || "未关联")}</td>` +
                `<td class="amount">${C.escapeHtml(C.formatMoney(s.receivable ?? s.quote_amount, s.currency))}</td>` +
                `<td class="amount in">${C.escapeHtml(C.formatMoney(s.received, s.currency))}</td>` +
                `<td class="amount out">${C.escapeHtml(C.formatMoney(s.outstanding, s.currency))}</td>` +
                `<td>${C.statusPill(C.SETTLEMENT_STATUS, s.status)}${s.progress_percent ? `<div class="row-sub">进度 ${C.escapeHtml(s.progress_percent)}%</div>` : ""}</td>` +
                `<td class="inline-actions">` +
                `<button type="button" class="table-action" data-collect-schedule="${C.escapeHtml(s.schedule_id)}" data-st-title="${C.escapeHtml(s.title)}" data-st-currency="${C.escapeHtml(s.currency)}" data-st-out="${C.escapeHtml(s.outstanding || "")}">登记收款</button>` +
                `<button type="button" class="table-action" data-open-settlement="${C.escapeHtml(s.schedule_id)}">明细/冲正</button>` +
                `</td>` +
                `</tr>`
              );
            })
            .join("");
          bodyHtml =
            statsHtml +
            multiCurrencyBanner +
            filterBar +
            C.tableHtml(["档期", "客户", "应收报价", "已收", "待收", "结算状态", "操作"], rows, "该区间内暂无档期结算记录");
        }

        afterWire = () => {
          const bind = (id, key) => {
            const el = C.$(id);
            if (el) {
              el.onchange = () => {
                financeState[key] = el.value;
                rerender();
              };
            }
          };
          bind("#fin-from", "ledgerFrom");
          bind("#fin-to", "ledgerTo");
          bind("#fin-currency", "ledgerCurrency");
          bind("#fin-kind", "ledgerKind");
          if (C.$("#fin-add-income")) C.$("#fin-add-income").onclick = () => openCashModal("income", rerender);
          if (C.$("#fin-add-expense")) C.$("#fin-add-expense").onclick = () => openCashModal("expense", rerender);
          if (C.$("#fin-go-export")) {
            C.$("#fin-go-export").onclick = () => {
              financeState.exportForm.from = financeState.ledgerFrom;
              financeState.exportForm.to = financeState.ledgerTo;
              financeState.exportForm.currency = financeState.ledgerCurrency;
              financeState.exportForm.kind = financeState.ledgerKind;
              financeState.exportForm.schedule_id = financeState.ledgerScheduleId;
              financeState.exportForm.category = "";
              financeState.exportPreview = null;
              financeState.exportPreviewError = null;
              financeState.subtab = "export";
              rerender();
            };
          }
          C.$$("[data-open-settlement]").forEach((btn) => {
            btn.onclick = () => openSettlementDetailModal(btn.dataset.openSettlement, rerender);
          });
          C.$$("[data-collect-schedule]").forEach((btn) => {
            btn.onclick = () =>
              openCollectModal(
                btn.dataset.collectSchedule,
                btn.dataset.stTitle,
                btn.dataset.stCurrency,
                btn.dataset.stOut && Number(btn.dataset.stOut) > 0 ? btn.dataset.stOut : "",
                rerender,
              );
          });
        };
      } else if (financeState.subtab === "report") {
        const q = { month: financeState.reportMonth };
        if (financeState.reportCurrency) q.currency = financeState.reportCurrency;
        const [mrRes, catRes] = await Promise.all([api.monthlyReport(q), api.categoryStats(q)]);
        const mr = mrRes.data;
        const cs = catRes.data;
        const total = (mr.totals && mr.totals[0]) || {
          currency: financeState.reportCurrency || C.getCurrency(),
          income: "0.00",
          expense: "0.00",
          net: "0.00",
          outstanding: "0.00",
          income_count: 0,
          expense_count: 0,
        };

        const trendItems = (mr.trend || []).filter(
          (t) => !financeState.reportCurrency || t.currency === financeState.reportCurrency,
        );
        const trendHtml = trendItems.length
          ? `<div class="trend-grid">` +
            trendItems
              .slice(-6)
              .map((t) => {
                const pct = Math.max(4, Math.min(100, Number(t.percent) || 0));
                return (
                  `<div class="trend-col">` +
                  `<span class="trend-val">${C.escapeHtml(t.thousands)}</span>` +
                  `<div class="trend-bar" style="height:${pct}%" title="${C.escapeHtml(C.formatMoney(t.amount, t.currency))}"></div>` +
                  `<span class="trend-label">${C.escapeHtml(t.month.slice(5))}月</span>` +
                  `</div>`
                );
              })
              .join("") +
            `</div>`
          : `<div class="empty">近 6 个月暂无实收记录</div>`;

        const renderCatBars = (kind) => {
          const items = (cs.items || []).filter((x) => x.kind === kind);
          if (!items.length) return `<div class="empty">本月暂无${kind === "income" ? "收入" : "支出"}分类数据</div>`;
          return (
            `<div class="bar-list">` +
            items
              .map(
                (it) =>
                  `<div class="bar-item">` +
                  `<div class="bar-meta"><span><b>${C.escapeHtml(it.category)}</b>（${it.count} 笔）</span><span>${C.escapeHtml(C.formatMoney(it.amount, it.currency))} · ${C.escapeHtml(it.percent)}%</span></div>` +
                  `<div class="bar-track"><div class="bar-fill ${kind === "income" ? "green" : "red"}" style="width:${Math.min(100, Number(it.percent) || 0)}%"></div></div>` +
                  `</div>`,
              )
              .join("") +
            `</div>`
          );
        };

        bodyHtml =
          `<div class="toolbar">` +
          `<div class="inline-actions">` +
          `<button type="button" class="btn secondary" id="rep-prev">‹ 上月</button>` +
          `<input class="select" type="month" id="rep-month" value="${C.escapeHtml(financeState.reportMonth)}">` +
          `<button type="button" class="btn secondary" id="rep-next">下月 ›</button>` +
          `<select class="select" id="rep-currency"><option value="">全部币种</option>${Object.keys(C.CURRENCY_LABELS)
            .map((k) => `<option value="${k}" ${financeState.reportCurrency === k ? "selected" : ""}>${k}</option>`)
            .join("")}</select>` +
          `</div>` +
          `<button type="button" class="btn primary" id="rep-export-month">↓ 导出本月账单</button>` +
          `</div>` +
          `<div class="grid stats">` +
          C.statCard("本月实收", C.formatMoney(total.income, total.currency), `${total.income_count} 笔`, "￥") +
          C.statCard("本月支出", C.formatMoney(total.expense, total.currency), `${total.expense_count} 笔`, "↓") +
          C.statCard("本月净额", C.formatMoney(total.net, total.currency), financeState.reportMonth, "◈") +
          C.statCard("本月待收", C.formatMoney(total.outstanding, total.currency), "应收未收余额", "⏱") +
          `</div>` +
          `<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>近 6 个月实收趋势</h3><span class="row-sub">单位：千元</span></div>${trendHtml}</div>` +
          `<div class="two-col">` +
          `<div class="card"><div class="card-head"><h3>收入分类占比</h3></div>${renderCatBars("income")}</div>` +
          `<div class="card"><div class="card-head"><h3>支出分类占比</h3></div>${renderCatBars("expense")}</div>` +
          `</div>`;

        afterWire = () => {
          C.$("#rep-prev").onclick = () => {
            financeState.reportMonth = C.shiftMonth(financeState.reportMonth, -1);
            rerender();
          };
          C.$("#rep-next").onclick = () => {
            financeState.reportMonth = C.shiftMonth(financeState.reportMonth, 1);
            rerender();
          };
          C.$("#rep-month").onchange = (e) => {
            if (e.target.value) {
              financeState.reportMonth = e.target.value;
              rerender();
            }
          };
          C.$("#rep-currency").onchange = (e) => {
            financeState.reportCurrency = e.target.value;
            rerender();
          };
          C.$("#rep-export-month").onclick = () => {
            const range = C.monthRange(financeState.reportMonth);
            financeState.exportForm.from = range.from;
            financeState.exportForm.to = range.to;
            financeState.exportForm.currency = financeState.reportCurrency;
            financeState.exportForm.kind = "";
            financeState.exportForm.schedule_id = "";
            financeState.exportForm.category = "";
            financeState.exportPreview = null;
            financeState.exportPreviewError = null;
            financeState.subtab = "export";
            rerender();
          };
        };
      } else if (financeState.subtab === "reconcile") {
        const q = { month: financeState.reconcileMonth };
        const [recRes, histRes] = await Promise.all([
          api.reconciliation(q),
          api.reconciliationHistory(q),
        ]);
        const rec = recRes.data;
        const history = (histRes.data && histRes.data.items) || [];
        const groups = rec.groups || [];

        const cardsHtml = groups.length
          ? groups
              .map((g, idx) => {
                const lineRows = (g.items || [])
                  .map(
                    (l) =>
                      `<tr><td><strong>${C.escapeHtml(l.title)}</strong><div class="row-sub">${C.escapeHtml(l.category)} · ${C.escapeHtml(C.formatDateTimeParts(l.start_at).date)}</div></td>` +
                      `<td class="amount">${C.escapeHtml(C.formatMoney(l.receivable, g.currency))}</td>` +
                      `<td class="amount in">${C.escapeHtml(C.formatMoney(l.received, g.currency))}</td>` +
                      `<td class="amount out">${C.escapeHtml(C.formatMoney(l.outstanding, g.currency))}</td></tr>`,
                  )
                  .join("");
                return (
                  `<div class="card stack">` +
                  `<div class="card-head">` +
                  `<div><h3 style="margin:0">${C.escapeHtml(g.payer_name)}（${C.escapeHtml(g.currency)}）</h3>` +
                  `<div class="row-sub">应收 ${C.escapeHtml(C.formatMoney(g.receivable, g.currency))} · 已收 ${C.escapeHtml(C.formatMoney(g.received, g.currency))} · 待收 ${C.escapeHtml(C.formatMoney(g.outstanding, g.currency))}</div></div>` +
                  `<div class="inline-actions">${C.statusPill(C.RECON_STATUS, g.status)}` +
                  `<button type="button" class="btn sm secondary" data-rec-diff="${idx}">标记差额</button>` +
                  `<button type="button" class="btn sm primary" data-rec-confirm="${idx}">确认对账快照</button>` +
                  `</div></div>` +
                  (g.difference
                    ? `<div class="alert-banner warn"><span>已登记待核差额（${C.escapeHtml(C.DIFF_REASON[g.difference.reason] || g.difference.reason)}）：核对金额 ${C.escapeHtml(C.formatMoney(g.difference.actual, g.currency))}，差额 ${C.escapeHtml(C.formatMoney(g.difference.delta, g.currency))}</span></div>`
                    : "") +
                  C.tableHtml(["档期项目", "应收", "实收", "待收"], lineRows, "无明细") +
                  `</div>`
                );
              })
              .join("")
          : `<div class="card"><div class="empty"><b>${C.escapeHtml(financeState.reconcileMonth)} 暂无待对账合作方</b>当月有报价或收款的档期会自动按付款方分组生成对账单。</div></div>`;

        const histRows = history
          .map(
            (h) =>
              `<tr><td><strong>${C.escapeHtml(h.statement.payer_name)}</strong></td>` +
              `<td>${C.escapeHtml(h.statement.currency)}</td>` +
              `<td class="amount">${C.escapeHtml(C.formatMoney(h.statement.receivable, h.statement.currency))}</td>` +
              `<td class="amount in">${C.escapeHtml(C.formatMoney(h.statement.received, h.statement.currency))}</td>` +
              `<td>${C.statusPill(C.RECON_STATUS, h.statement.status)}</td>` +
              `<td>${C.escapeHtml(C.formatDateTimeParts(h.created_at).label)}</td></tr>`,
          )
          .join("");

        bodyHtml =
          `<div class="toolbar">` +
          `<div class="inline-actions">` +
          `<button type="button" class="btn secondary" id="rec-prev">‹ 上月</button>` +
          `<input class="select" type="month" id="rec-month" value="${C.escapeHtml(financeState.reconcileMonth)}">` +
          `<button type="button" class="btn secondary" id="rec-next">下月 ›</button>` +
          `</div>` +
          `<span class="row-sub">按合作方核对当月应收与实收，确认后永久冻结快照</span>` +
          `</div>` +
          `<div class="stack">${cardsHtml}` +
          `<div class="card"><div class="card-head"><h3>已确认的对账快照</h3></div>` +
          C.tableHtml(["付款方", "币种", "应收", "实收", "状态", "确认时间"], histRows, "本月暂无已确认的对账快照") +
          `</div></div>`;

        afterWire = () => {
          C.$("#rec-prev").onclick = () => {
            financeState.reconcileMonth = C.shiftMonth(financeState.reconcileMonth, -1);
            rerender();
          };
          C.$("#rec-next").onclick = () => {
            financeState.reconcileMonth = C.shiftMonth(financeState.reconcileMonth, 1);
            rerender();
          };
          C.$("#rec-month").onchange = (e) => {
            if (e.target.value) {
              financeState.reconcileMonth = e.target.value;
              rerender();
            }
          };
          C.$$("[data-rec-confirm]").forEach((btn) => {
            btn.onclick = async () => {
              const g = groups[Number(btn.dataset.recConfirm)];
              if (!g) return;
              btn.disabled = true;
              try {
                await api.confirmReconciliation({
                  month: financeState.reconcileMonth,
                  payer_id: g.payer_id,
                  currency: g.currency,
                  version: g.version,
                });
                C.toast(`已确认「${g.payer_name}」对账快照`);
                rerender();
              } catch (err) {
                C.toast((err && err.message) || "确认快照失败");
                btn.disabled = false;
              }
            };
          });
          C.$$("[data-rec-diff]").forEach((btn) => {
            btn.onclick = () => {
              const g = groups[Number(btn.dataset.recDiff)];
              if (g) openDeclareDiffModal(g, financeState.reconcileMonth, rerender);
            };
          });
        };
      } else if (financeState.subtab === "categories") {
        const catRes = await api.categories();
        const cat = catRes.data;
        window.cdqState.categories = cat;
        const renderCatGroup = (kind, title) => {
          const items = cat[kind] || [];
          return (
            `<div class="card stack">` +
            `<div class="card-head"><h3>${title}</h3><button type="button" class="btn sm secondary" data-add-cat="${kind}">＋ 新增分类</button></div>` +
            `<div class="stack-sm">` +
            items
              .map(
                (row, i) =>
                  `<div class="switch-row">` +
                  `<div><b>${C.escapeHtml(row.name)}</b></div>` +
                  `<div class="inline-actions">` +
                  `<button type="button" class="btn sm secondary" data-cat-up="${kind}:${i}" ${i === 0 ? "disabled" : ""}>↑</button>` +
                  `<button type="button" class="btn sm secondary" data-cat-down="${kind}:${i}" ${i === items.length - 1 ? "disabled" : ""}>↓</button>` +
                  `<label style="display:inline-flex;align-items:center;gap:4px;font-size:12px"><input type="checkbox" data-cat-toggle="${kind}:${i}" ${row.enabled ? "checked" : ""}>启用</label>` +
                  `</div></div>`,
              )
              .join("") +
            `</div></div>`
          );
        };
        bodyHtml =
          `<div class="two-col">` +
          renderCatGroup("income", "收入分类") +
          renderCatGroup("expense", "支出分类") +
          `</div>`;

        const persistCats = async (nextIncome, nextExpense) => {
          const saved = await api.saveCategories({
            revision: cat.revision,
            color: cat.color,
            income: nextIncome.map((r) => ({ id: r.id || null, name: r.name, enabled: Boolean(r.enabled) })),
            expense: nextExpense.map((r) => ({ id: r.id || null, name: r.name, enabled: Boolean(r.enabled) })),
          });
          window.cdqState.categories = saved.data;
          C.toast("收支分类已保存");
          rerender();
        };

        afterWire = () => {
          C.$$("[data-cat-toggle]").forEach((el) => {
            el.onchange = async () => {
              const [kind, idxStr] = el.dataset.catToggle.split(":");
              const inc = cat.income.map((x) => Object.assign({}, x));
              const exp = cat.expense.map((x) => Object.assign({}, x));
              (kind === "income" ? inc : exp)[Number(idxStr)].enabled = el.checked;
              try {
                await persistCats(inc, exp);
              } catch (err) {
                C.toast((err && err.message) || "保存分类失败");
                rerender();
              }
            };
          });
          const swap = (kind, i, j) => async () => {
            const inc = cat.income.map((x) => Object.assign({}, x));
            const exp = cat.expense.map((x) => Object.assign({}, x));
            const list = kind === "income" ? inc : exp;
            const tmp = list[i];
            list[i] = list[j];
            list[j] = tmp;
            try {
              await persistCats(inc, exp);
            } catch (err) {
              C.toast((err && err.message) || "排序保存失败");
            }
          };
          C.$$("[data-cat-up]").forEach((btn) => {
            const [kind, idx] = btn.dataset.catUp.split(":");
            btn.onclick = swap(kind, Number(idx), Number(idx) - 1);
          });
          C.$$("[data-cat-down]").forEach((btn) => {
            const [kind, idx] = btn.dataset.catDown.split(":");
            btn.onclick = swap(kind, Number(idx), Number(idx) + 1);
          });
          C.$$("[data-add-cat]").forEach((btn) => {
            btn.onclick = () => {
              const kind = btn.dataset.addCat;
              C.openModal({
                kicker: "收支分类",
                title: kind === "income" ? "新增收入分类" : "新增支出分类",
                html: `<div class="field"><label>分类名称 *</label><input name="name" maxlength="60" placeholder="例如：商务代言 / 差旅补贴"></div>`,
                onSave: async (root) => {
                  const name = root.querySelector('[name="name"]').value.trim();
                  if (!name) {
                    C.toast("请填写分类名称");
                    return false;
                  }
                  const inc = cat.income.map((x) => Object.assign({}, x));
                  const exp = cat.expense.map((x) => Object.assign({}, x));
                  const list = kind === "income" ? inc : exp;
                  if (list.some((x) => x.name === name)) {
                    C.toast("该分类名称已存在");
                    return false;
                  }
                  list.push({ id: null, name, enabled: true });
                  await persistCats(inc, exp);
                },
              });
            };
          });
        };
      }

      if (!container.isConnected) return;
      container.innerHTML = tabsHtml + bodyHtml;
      C.$$("[data-fin-tab]", container).forEach((btn) => {
        btn.onclick = () => {
          financeState.subtab = btn.dataset.finTab;
          rerender();
        };
      });
      if (afterWire) afterWire();
    } catch (err) {
      if (!container.isConnected) return;
      container.innerHTML = tabsHtml + C.errorBox(err, "fin-retry");
      C.$$("[data-fin-tab]", container).forEach((btn) => {
        btn.onclick = () => {
          financeState.subtab = btn.dataset.finTab;
          rerender();
        };
      });
      if (C.$("#fin-retry")) C.$("#fin-retry").onclick = rerender;
    }
  }

  async function renderExportPage(container) {
    container.innerHTML = `<div class="loading-box">正在加载账单导出统计...</div>`;
    await ensureReferenceData();
    await loadExportPreview();
    const draw = () => {
      if (!container.isConnected) return;
      container.innerHTML = renderExportStudioHtml();
      wireExportStudio(draw);
    };
    draw();
  }

  window.cdqFinance = {
    renderFinancePage,
    renderExportPage,
    openCashModal,
    openCollectModal,
    openSettlementDetailModal,
    setExportMonth: (ym) => {
      const r = C.monthRange(ym);
      financeState.exportForm.from = r.from;
      financeState.exportForm.to = r.to;
      financeState.exportPreview = null;
    },
  };
})();
