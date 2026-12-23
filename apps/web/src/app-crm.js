(function () {
  const C = window.cdqCore;
  const api = window.cdqApi;

  const crmState = {
    todoState: "all",
    todoCategory: "",
    todoPriority: "",
    todoQ: "",
    followupStage: "all",
    followupQ: "",
    clientStatus: "active",
    clientQ: "",
  };

  function openTodoModal(record, onDone) {
    const isEdit = Boolean(record && record.id);
    const dueParts = record && record.due_at ? C.formatDateTimeParts(record.due_at) : { date: "", time: "18:00" };
    C.openModal({
      kicker: "待办事项",
      title: isEdit ? "编辑待办" : "新建待办",
      html:
        `<div class="form-grid">` +
        `<div class="field full"><label>待办标题 *</label><input name="title" maxlength="240" value="${C.escapeHtml((record && record.title) || "")}" placeholder="例如：确认品牌直播脚本"></div>` +
        `<div class="field"><label>分类</label><select name="category">${Object.entries(C.TODO_CATEGORY)
          .map(([k, v]) => `<option value="${k}" ${((record && record.category) || "work") === k ? "selected" : ""}>${v}</option>`)
          .join("")}</select></div>` +
        `<div class="field"><label>优先级</label><select name="priority">${Object.entries(C.TODO_PRIORITY)
          .map(([k, v]) => `<option value="${k}" ${((record && record.priority) || "medium") === k ? "selected" : ""}>${v.label}</option>`)
          .join("")}</select></div>` +
        `<div class="field"><label>截止日期</label><input name="due_date" type="date" value="${C.escapeHtml(dueParts.date)}"></div>` +
        `<div class="field"><label>截止时间</label><input name="due_time" type="time" value="${C.escapeHtml(dueParts.time || "18:00")}"></div>` +
        `<div class="field"><label>提醒设置</label><select name="reminder">` +
        `<option value="none" ${((record && record.reminder) || "none") === "none" ? "selected" : ""}>不提醒</option>` +
        `<option value="30m" ${record && record.reminder === "30m" ? "selected" : ""}>提前 30 分钟</option>` +
        `<option value="1h" ${record && record.reminder === "1h" ? "selected" : ""}>提前 1 小时</option>` +
        `<option value="09:00" ${record && record.reminder === "09:00" ? "selected" : ""}>当日 09:00</option>` +
        `</select></div>` +
        `<div class="field full"><label>备注</label><textarea name="note" maxlength="5000">${C.escapeHtml((record && record.note) || "")}</textarea></div>` +
        `</div>`,
      onSave: async (root) => {
        const title = root.querySelector('[name="title"]').value.trim();
        const category = root.querySelector('[name="category"]').value;
        const priority = root.querySelector('[name="priority"]').value;
        const due_date = root.querySelector('[name="due_date"]').value;
        const due_time = root.querySelector('[name="due_time"]').value || "18:00";
        const reminder = root.querySelector('[name="reminder"]').value;
        const note = root.querySelector('[name="note"]').value;
        if (!title) {
          C.toast("请填写待办标题");
          return false;
        }
        const due_at = due_date ? C.toOffsetIso(due_date, due_time) : null;
        if (reminder !== "none" && !due_at) {
          C.toast("设置提醒时请先选择截止日期");
          return false;
        }
        const body = { title, category, priority, due_at, reminder, note };
        if (isEdit) await api.updateTodo(record.id, body);
        else await api.createTodo(body);
        C.toast(isEdit ? "待办已更新" : "待办已创建");
        if (onDone) await onDone();
      },
    });
  }

  async function renderTodosPage(container) {
    container.innerHTML = `<div class="loading-box">正在加载云端待办...</div>`;
    const rerender = () => renderTodosPage(container);
    const q = { state: crmState.todoState, page: 1, page_size: 100 };
    if (crmState.todoCategory) q.category = crmState.todoCategory;
    if (crmState.todoPriority) q.priority = crmState.todoPriority;
    if (crmState.todoQ) q.q = crmState.todoQ;
    try {
      const res = await api.todos(q);
      const d = res.data;
      const items = d.items || [];
      const pendingIds = items.filter((t) => t.status !== "done").map((t) => t.id);
      window.cdqSchedule.syncBadges({ todos: pendingIds.length });

      const rows = items
        .map((t) => {
          const done = t.status === "done";
          return (
            `<tr>` +
            `<td style="width:44px"><button type="button" class="check ${done ? "done" : ""}" data-todo-toggle="${C.escapeHtml(t.id)}" data-todo-done="${done ? "1" : "0"}" title="${done ? "撤销完成" : "标记完成"}">${done ? "✓" : ""}</button></td>` +
            `<td><strong style="${done ? "text-decoration:line-through;color:var(--muted)" : ""}">${C.escapeHtml(t.title)}</strong>` +
            `${t.note ? `<div class="row-sub">${C.escapeHtml(t.note)}</div>` : ""}` +
            `${t.schedule_title ? `<div class="row-sub">关联档期：${C.escapeHtml(t.schedule_title)}</div>` : ""}</td>` +
            `<td>${C.escapeHtml(C.TODO_CATEGORY[t.category] || t.category)}</td>` +
            `<td>${C.statusPill(C.TODO_PRIORITY, t.priority)}</td>` +
            `<td>${t.due_at ? C.escapeHtml(C.formatDateTimeParts(t.due_at).label) : "未设截止"}${t.state === "overdue" ? ` ${C.pill("已逾期", "red")}` : ""}</td>` +
            `<td class="inline-actions">` +
            `<button type="button" class="table-action" data-todo-edit="${C.escapeHtml(t.id)}">编辑</button>` +
            `<button type="button" class="table-action" style="color:var(--red)" data-todo-del="${C.escapeHtml(t.id)}">删除</button>` +
            `</td></tr>`
          );
        })
        .join("");

      if (!container.isConnected) return;
      container.innerHTML =
        `<div class="grid stats">` +
        C.statCard("当前列表", String(d.total), "已同步云端", "☷") +
        C.statCard("待处理", String(pendingIds.length), "当前筛选未完成", "○") +
        C.statCard("已逾期", String(d.overdue_count), "建议优先处理", "!") +
        C.statCard("已完成", String(d.done_count), "累计完成数", "✓") +
        `</div>` +
        `<div class="toolbar">` +
        `<div class="inline-actions">` +
        `<input class="search" id="todo-q" placeholder="搜索待办..." value="${C.escapeHtml(crmState.todoQ)}">` +
        `<select class="select" id="todo-state">` +
        `<option value="all" ${crmState.todoState === "all" ? "selected" : ""}>全部状态</option>` +
        `<option value="pending" ${crmState.todoState === "pending" ? "selected" : ""}>待办</option>` +
        `<option value="overdue" ${crmState.todoState === "overdue" ? "selected" : ""}>已逾期</option>` +
        `<option value="done" ${crmState.todoState === "done" ? "selected" : ""}>已完成</option>` +
        `</select>` +
        `<select class="select" id="todo-cat"><option value="">全部分类</option>${Object.entries(C.TODO_CATEGORY)
          .map(([k, v]) => `<option value="${k}" ${crmState.todoCategory === k ? "selected" : ""}>${v}</option>`)
          .join("")}</select>` +
        `<select class="select" id="todo-pri"><option value="">全部优先级</option>${Object.entries(C.TODO_PRIORITY)
          .map(([k, v]) => `<option value="${k}" ${crmState.todoPriority === k ? "selected" : ""}>${v.label}</option>`)
          .join("")}</select>` +
        `<button type="button" class="btn secondary" id="todo-filter-btn">筛选</button>` +
        `</div>` +
        `<div class="inline-actions">` +
        (pendingIds.length
          ? `<button type="button" class="btn secondary" id="todo-bulk-done">批量完成（${pendingIds.length}）</button>`
          : "") +
        `<button type="button" class="btn primary" id="todo-add-btn">＋ 新建待办</button>` +
        `</div></div>` +
        C.tableHtml(["", "待办事项", "分类", "优先级", "截止时间", "操作"], rows, "暂无符合条件的待办事项");

      const doFilter = () => {
        crmState.todoQ = C.$("#todo-q").value.trim();
        crmState.todoState = C.$("#todo-state").value;
        crmState.todoCategory = C.$("#todo-cat").value;
        crmState.todoPriority = C.$("#todo-pri").value;
        rerender();
      };
      C.$("#todo-filter-btn").onclick = doFilter;
      C.$("#todo-state").onchange = doFilter;
      C.$("#todo-cat").onchange = doFilter;
      C.$("#todo-pri").onchange = doFilter;
      C.$("#todo-q").onkeydown = (e) => {
        if (e.key === "Enter") doFilter();
      };
      C.$("#todo-add-btn").onclick = () => openTodoModal(null, rerender);
      if (C.$("#todo-bulk-done")) {
        C.$("#todo-bulk-done").onclick = async () => {
          try {
            await api.bulkCompleteTodos(pendingIds.slice(0, 100));
            C.toast("已批量标记完成");
            rerender();
          } catch (err) {
            C.toast((err && err.message) || "批量操作失败");
          }
        };
      }
      C.$$("[data-todo-toggle]", container).forEach((btn) => {
        btn.onclick = async () => {
          try {
            await api.completeTodo(btn.dataset.todoToggle, btn.dataset.todoDone !== "1");
            rerender();
          } catch (err) {
            C.toast((err && err.message) || "更新失败");
          }
        };
      });
      C.$$("[data-todo-edit]", container).forEach((btn) => {
        btn.onclick = () => {
          const found = items.find((x) => x.id === btn.dataset.todoEdit);
          if (found) openTodoModal(found, rerender);
        };
      });
      C.$$("[data-todo-del]", container).forEach((btn) => {
        btn.onclick = async () => {
          try {
            await api.deleteTodo(btn.dataset.todoDel);
            C.toast("待办已删除");
            rerender();
          } catch (err) {
            C.toast((err && err.message) || "删除失败");
          }
        };
      });
    } catch (err) {
      if (!container.isConnected) return;
      container.innerHTML = C.errorBox(err, "todo-retry");
      if (C.$("#todo-retry")) C.$("#todo-retry").onclick = rerender;
    }
  }

  function openFollowupModal(record, onDone) {
    const isEdit = Boolean(record && record.id);
    const nextParts =
      record && record.next_followup_at ? C.formatDateTimeParts(record.next_followup_at) : { date: "", time: "10:00" };
    const clients = window.cdqState.clientsCache || [];
    C.openModal({
      kicker: "商务跟进",
      title: isEdit ? "编辑商务线索" : "新增商务跟进",
      html:
        `<div class="form-grid">` +
        `<div class="field full"><label>合作项目 / 内容 *</label><input name="content" maxlength="200" value="${C.escapeHtml((record && record.content) || "")}" placeholder="例如：夏季新品直播推广合作"></div>` +
        `<div class="field"><label>关联已有客户</label><select name="client_id"><option value="">手动填写</option>${clients
          .map((c) => `<option value="${C.escapeHtml(c.id)}" ${record && record.client_id === c.id ? "selected" : ""}>${C.escapeHtml(c.name)}</option>`)
          .join("")}</select></div>` +
        `<div class="field"><label>客户名称 *</label><input name="client_name" maxlength="160" value="${C.escapeHtml((record && record.client_name) || "")}" placeholder="品牌或制作公司名称"></div>` +
        `<div class="field"><label>跟进阶段</label><select name="stage">` +
        ["initial_contact", "negotiating", "deposit_pending"]
          .map((k) => `<option value="${k}" ${((record && record.stage) || "initial_contact") === k ? "selected" : ""}>${C.FOLLOWUP_STAGE[k].label}</option>`)
          .join("") +
        `</select></div>` +
        `<div class="field"><label>预计报价</label><input name="quote_amount" type="text" inputmode="decimal" value="${C.escapeHtml((record && record.quote_amount) || "")}" placeholder="例如：15000.00"></div>` +
        `<div class="field"><label>币种</label><select name="currency">${Object.entries(C.CURRENCY_LABELS)
          .map(([k, v]) => `<option value="${k}" ${((record && record.currency) || C.getCurrency()) === k ? "selected" : ""}>${v}</option>`)
          .join("")}</select></div>` +
        `<div class="field"><label>下次跟进日期</label><input name="next_date" type="date" value="${C.escapeHtml(nextParts.date)}"></div>` +
        `<div class="field"><label>联系人</label><input name="contact" maxlength="120" value="${C.escapeHtml((record && record.contact) || "")}"></div>` +
        `<div class="field"><label>联系电话</label><input name="phone" maxlength="100" value="${C.escapeHtml((record && record.phone) || "")}"></div>` +
        `<div class="field full"><label>备注</label><textarea name="notes" maxlength="5000">${C.escapeHtml((record && record.notes) || "")}</textarea></div>` +
        `</div>`,
      onOpen: (root) => {
        const sel = root.querySelector('[name="client_id"]');
        const inp = root.querySelector('[name="client_name"]');
        if (sel) {
          sel.onchange = () => {
            const c = clients.find((x) => x.id === sel.value);
            if (c) inp.value = c.name;
          };
        }
      },
      onSave: async (root) => {
        const content = root.querySelector('[name="content"]').value.trim();
        const client_name = root.querySelector('[name="client_name"]').value.trim();
        const client_id = root.querySelector('[name="client_id"]').value || null;
        const stage = root.querySelector('[name="stage"]').value;
        const currency = root.querySelector('[name="currency"]').value;
        const quoteRaw = root.querySelector('[name="quote_amount"]').value.trim();
        const nextDate = root.querySelector('[name="next_date"]').value;
        const contact = root.querySelector('[name="contact"]').value.trim();
        const phone = root.querySelector('[name="phone"]').value.trim();
        const notes = root.querySelector('[name="notes"]').value.trim();
        if (!content || !client_name) {
          C.toast("请填写合作项目和客户名称");
          return false;
        }
        let quote_amount = null;
        if (quoteRaw) {
          quote_amount = C.normalizeMoneyInput(quoteRaw);
          if (quote_amount === null) {
            C.toast("预计报价格式不正确");
            return false;
          }
        }
        const body = {
          client_id,
          client_name,
          content,
          stage,
          quote_amount,
          currency,
          contact,
          phone,
          next_followup_at: nextDate ? C.toOffsetIso(nextDate, "10:00") : null,
          notes,
        };
        if (isEdit) await api.updateFollowup(record.id, body);
        else await api.createFollowup(body);
        C.toast(isEdit ? "线索已更新" : "商务跟进已创建");
        if (onDone) await onDone();
      },
    });
  }

  async function openFollowupDetailModal(id, onChanged) {
    try {
      const { data: f } = await api.followupDetail(id);
      const logsHtml = (f.logs || []).length
        ? `<div class="timeline-list">` +
          f.logs
            .map(
              (l) =>
                `<div class="timeline-item">` +
                `<div><b>${C.escapeHtml(C.FOLLOWUP_METHOD[l.method] || l.method)}</b> · ${C.statusPill(C.FOLLOWUP_STAGE, l.stage_after)} <span class="row-sub">${C.escapeHtml(C.formatDateTimeParts(l.created_at).label)}</span></div>` +
                `<div style="margin-top:4px;font-size:12px">${C.escapeHtml(l.summary)}</div>` +
                `</div>`,
            )
            .join("") +
          `</div>`
        : `<div class="row-sub">暂无跟进记录</div>`;

      C.openModal({
        kicker: "商务跟进详情",
        title: f.content,
        hideSave: true,
        cancelText: "关闭",
        html:
          `<div class="detail-kv">` +
          `<div><small>客户名称</small><b>${C.escapeHtml(f.client_name)}</b></div>` +
          `<div><small>当前阶段</small><b>${C.statusPill(C.FOLLOWUP_STAGE, f.stage)}</b></div>` +
          `<div><small>预计报价</small><b>${f.quote_amount ? C.escapeHtml(C.formatMoney(f.quote_amount, f.currency)) : "未填写"}</b></div>` +
          `<div><small>下次跟进</small><b>${f.next_followup_at ? C.escapeHtml(C.formatDateTimeParts(f.next_followup_at).label) : "未设置"}</b></div>` +
          `</div>` +
          (f.stage !== "converted"
            ? `<div class="card" style="margin-bottom:14px;background:#F9FAFD">` +
              `<div class="form-grid">` +
              `<div class="field"><label>沟通方式</label><select id="fl-method"><option value="wechat">微信沟通</option><option value="phone">电话沟通</option><option value="offline">线下见面</option></select></div>` +
              `<div class="field"><label>跟进后阶段</label><select id="fl-stage">` +
              ["initial_contact", "negotiating", "deposit_pending"]
                .map((k) => `<option value="${k}" ${f.stage === k ? "selected" : ""}>${C.FOLLOWUP_STAGE[k].label}</option>`)
                .join("") +
              `</select></div>` +
              `<div class="field full"><label>跟进纪要 *</label><textarea id="fl-summary" maxlength="2000" placeholder="记录沟通结果、报价反馈或下一步安排"></textarea></div>` +
              `<div class="field"><label>下次跟进日期（可选）</label><input id="fl-next" type="date"></div>` +
              `<div class="field" style="justify-content:flex-end"><button type="button" class="btn primary" id="fl-add-log">＋ 添加跟进记录</button></div>` +
              `</div></div>`
            : "") +
          `<h4 style="margin:0 0 10px;font-size:13px">跟进时间线</h4>` +
          logsHtml,
        onOpen: (root) => {
          const addBtn = root.querySelector("#fl-add-log");
          if (addBtn) {
            addBtn.onclick = async () => {
              const summary = root.querySelector("#fl-summary").value.trim();
              if (!summary) {
                C.toast("请填写跟进纪要");
                return;
              }
              addBtn.disabled = true;
              try {
                const nextDate = root.querySelector("#fl-next").value;
                const body = {
                  method: root.querySelector("#fl-method").value,
                  stage_after: root.querySelector("#fl-stage").value,
                  summary,
                };
                if (nextDate) body.next_followup_at = C.toOffsetIso(nextDate, "10:00");
                await api.addFollowupLog(id, body);
                C.toast("跟进记录已保存");
                if (onChanged) await onChanged();
                openFollowupDetailModal(id, onChanged);
              } catch (err) {
                C.toast((err && err.message) || "保存跟进记录失败");
                addBtn.disabled = false;
              }
            };
          }
        },
      });
    } catch (err) {
      C.toast((err && err.message) || "加载跟进详情失败");
    }
  }

  async function renderFollowupsPage(container) {
    container.innerHTML = `<div class="loading-box">正在加载商务跟进...</div>`;
    const rerender = () => renderFollowupsPage(container);
    const q = { stage: crmState.followupStage, page: 1, page_size: 100 };
    if (crmState.followupQ) q.q = crmState.followupQ;
    try {
      const [res] = await Promise.all([
        api.followups(q),
        window.cdqState.clientsCache.length
          ? Promise.resolve()
          : api
              .clients({ status: "active", page: 1, page_size: 100 })
              .then((r) => {
                window.cdqState.clientsCache = (r.data && r.data.items) || [];
              })
              .catch(() => {}),
      ]);
      const items = (res.data && res.data.items) || [];
      const rows = items
        .map(
          (f) =>
            `<tr>` +
            `<td><strong>${C.escapeHtml(f.content)}</strong><div class="row-sub">记录 ${f.log_count} 条</div></td>` +
            `<td>${C.escapeHtml(f.client_name)}${f.contact ? `<div class="row-sub">${C.escapeHtml(f.contact)} ${C.escapeHtml(f.phone || "")}</div>` : ""}</td>` +
            `<td class="amount">${f.quote_amount ? C.escapeHtml(C.formatMoney(f.quote_amount, f.currency)) : "—"}</td>` +
            `<td>${C.statusPill(C.FOLLOWUP_STAGE, f.stage)}</td>` +
            `<td>${f.next_followup_at ? C.escapeHtml(C.formatDateTimeParts(f.next_followup_at).date) : "—"}</td>` +
            `<td class="inline-actions">` +
            `<button type="button" class="table-action" data-fol-detail="${C.escapeHtml(f.id)}">跟进日志</button>` +
            (f.stage !== "converted"
              ? `<button type="button" class="table-action" data-fol-edit="${C.escapeHtml(f.id)}">编辑</button>` +
                `<button type="button" class="table-action" data-fol-convert="${C.escapeHtml(f.id)}">转档期</button>`
              : "") +
            `<button type="button" class="table-action" style="color:var(--red)" data-fol-del="${C.escapeHtml(f.id)}">删除</button>` +
            `</td></tr>`,
        )
        .join("");

      if (!container.isConnected) return;
      container.innerHTML =
        `<div class="toolbar">` +
        `<div class="inline-actions">` +
        `<input class="search" id="fol-q" placeholder="搜索项目或客户..." value="${C.escapeHtml(crmState.followupQ)}">` +
        `<select class="select" id="fol-stage"><option value="all" ${crmState.followupStage === "all" ? "selected" : ""}>全部阶段</option>${Object.entries(C.FOLLOWUP_STAGE)
          .map(([k, v]) => `<option value="${k}" ${crmState.followupStage === k ? "selected" : ""}>${v.label}</option>`)
          .join("")}</select>` +
        `<button type="button" class="btn secondary" id="fol-filter-btn">筛选</button>` +
        `</div>` +
        `<button type="button" class="btn primary" id="fol-add-btn">＋ 新增商务跟进</button>` +
        `</div>` +
        C.tableHtml(["合作项目", "客户与联系人", "预计报价", "阶段", "下次跟进", "操作"], rows, "暂无商务跟进线索");

      const doFilter = () => {
        crmState.followupQ = C.$("#fol-q").value.trim();
        crmState.followupStage = C.$("#fol-stage").value;
        rerender();
      };
      C.$("#fol-filter-btn").onclick = doFilter;
      C.$("#fol-stage").onchange = doFilter;
      C.$("#fol-q").onkeydown = (e) => {
        if (e.key === "Enter") doFilter();
      };
      C.$("#fol-add-btn").onclick = () => openFollowupModal(null, rerender);
      C.$$("[data-fol-detail]", container).forEach((btn) => {
        btn.onclick = () => openFollowupDetailModal(btn.dataset.folDetail, rerender);
      });
      C.$$("[data-fol-edit]", container).forEach((btn) => {
        btn.onclick = async () => {
          try {
            const detail = (await api.followupDetail(btn.dataset.folEdit)).data;
            openFollowupModal(detail, rerender);
          } catch (err) {
            C.toast((err && err.message) || "加载失败");
          }
        };
      });
      C.$$("[data-fol-convert]", container).forEach((btn) => {
        btn.onclick = async () => {
          try {
            const res = await api.convertFollowupToSchedule(btn.dataset.folConvert);
            const draft = res.data;
            const f = draft.fields || {};
            window.cdqSchedule.openScheduleModal(null, rerender, {
              draft_id: draft.draft_id,
              title: f.title,
              client_id: f.client_id,
              client_name: f.client_name,
              category: f.category,
              quote_amount: f.quote_amount,
              currency: f.currency,
              contact: f.contact,
              phone: f.phone,
              notes: f.notes,
            });
          } catch (err) {
            C.toast((err && err.message) || "转换档期失败");
          }
        };
      });
      C.$$("[data-fol-del]", container).forEach((btn) => {
        btn.onclick = async () => {
          if (!confirm("确定删除该条商务线索吗？")) return;
          try {
            await api.deleteFollowup(btn.dataset.folDel);
            C.toast("线索已删除");
            rerender();
          } catch (err) {
            C.toast((err && err.message) || "删除失败");
          }
        };
      });
    } catch (err) {
      if (!container.isConnected) return;
      container.innerHTML = C.errorBox(err, "fol-retry");
      if (C.$("#fol-retry")) C.$("#fol-retry").onclick = rerender;
    }
  }

  function openClientModal(record, onDone) {
    const isEdit = Boolean(record && record.id);
    C.openModal({
      kicker: "客户与合作方",
      title: isEdit ? `编辑客户 · ${record.name}` : "添加客户",
      html:
        `<div class="form-grid">` +
        `<div class="field full"><label>客户名称 *</label><input name="name" maxlength="160" value="${C.escapeHtml((record && record.name) || "")}" placeholder="品牌方 / 制作公司 / 经纪公司"></div>` +
        `<div class="field"><label>联系人</label><input name="contact" maxlength="120" value="${C.escapeHtml((record && record.contact) || "")}"></div>` +
        `<div class="field"><label>联系电话</label><input name="phone" maxlength="100" value="${C.escapeHtml((record && record.phone) || "")}"></div>` +
        `<div class="field"><label>微信号</label><input name="wechat" maxlength="120" value="${C.escapeHtml((record && record.wechat) || "")}"></div>` +
        `<div class="field"><label>电子邮箱</label><input name="email" type="email" maxlength="254" value="${C.escapeHtml((record && record.email) || "")}"></div>` +
        `<div class="field full"><label>备注</label><textarea name="notes" maxlength="5000">${C.escapeHtml((record && record.notes) || "")}</textarea></div>` +
        `</div>`,
      onSave: async (root) => {
        const name = root.querySelector('[name="name"]').value.trim();
        if (!name) {
          C.toast("请填写客户名称");
          return false;
        }
        const body = {
          name,
          contact: root.querySelector('[name="contact"]').value.trim(),
          phone: root.querySelector('[name="phone"]').value.trim(),
          wechat: root.querySelector('[name="wechat"]').value.trim(),
          email: root.querySelector('[name="email"]').value.trim(),
          notes: root.querySelector('[name="notes"]').value.trim(),
        };
        if (isEdit) await api.updateClient(record.id, body);
        else await api.createClient(body);
        window.cdqState.clientsCache = [];
        C.toast(isEdit ? "客户资料已更新" : "客户已添加");
        if (onDone) await onDone();
      },
    });
  }

  async function openClientDetailModal(id) {
    try {
      const { data: c } = await api.clientDetail(id);
      const quotesHtml = (c.quotes || []).length
        ? c.quotes
            .map(
              (q) =>
                `<div class="summary-row"><span>${C.escapeHtml(q.currency)} 报价 / 已收 / 待收</span><strong>${C.escapeHtml(C.formatMoney(q.quote_amount, q.currency))} / <span class="amount in">${C.escapeHtml(C.formatMoney(q.received, q.currency))}</span> / <span class="amount out">${C.escapeHtml(C.formatMoney(q.outstanding, q.currency))}</span></strong></div>`,
            )
            .join("")
        : `<div class="row-sub">暂无报价与收款汇总</div>`;
      const histRows = (c.history || [])
        .map(
          (h) =>
            `<tr><td><strong>${C.escapeHtml(h.title)}</strong></td><td>${C.escapeHtml(C.formatDateTimeParts(h.start_at).date)}</td><td class="amount">${h.quote_amount ? C.escapeHtml(C.formatMoney(h.quote_amount, h.currency)) : "—"}</td><td>${C.statusPill(C.SCHEDULE_STATUS, h.status)}</td></tr>`,
        )
        .join("");
      C.openModal({
        kicker: "客户档案",
        title: c.name,
        hideSave: true,
        cancelText: "关闭",
        html:
          `<div class="detail-kv">` +
          `<div><small>联系人</small><b>${C.escapeHtml(c.contact || "—")}</b></div>` +
          `<div><small>联系电话</small><b>${C.escapeHtml(c.phone || "—")}</b></div>` +
          `<div><small>微信号</small><b>${C.escapeHtml(c.wechat || "—")}</b></div>` +
          `<div><small>电子邮箱</small><b>${C.escapeHtml(c.email || "—")}</b></div>` +
          `</div>` +
          `<div class="summary-box" style="margin-bottom:14px">${quotesHtml}</div>` +
          `<h4 style="margin:0 0 10px;font-size:13px">历史合作记录（${c.collaboration_count} 次）</h4>` +
          `<div class="table-wrap"><table style="min-width:460px"><thead><tr><th>档期</th><th>日期</th><th>报价</th><th>状态</th></tr></thead><tbody>${histRows || '<tr><td colspan="4"><div class="empty">暂无合作档期</div></td></tr>'}</tbody></table></div>`,
      });
    } catch (err) {
      C.toast((err && err.message) || "加载客户详情失败");
    }
  }

  async function renderClientsPage(container) {
    container.innerHTML = `<div class="loading-box">正在加载客户档案...</div>`;
    const rerender = () => renderClientsPage(container);
    const q = { status: crmState.clientStatus, page: 1, page_size: 100 };
    if (crmState.clientQ) q.q = crmState.clientQ;
    try {
      const res = await api.clients(q);
      const d = res.data;
      const items = d.items || [];
      if (crmState.clientStatus === "active") window.cdqState.clientsCache = items;
      const rows = items
        .map(
          (c) =>
            `<tr>` +
            `<td><strong>${C.escapeHtml(c.name)}</strong></td>` +
            `<td>${C.escapeHtml(c.contact || "—")}</td>` +
            `<td>${C.escapeHtml(c.phone || "—")}</td>` +
            `<td>${c.collaboration_count} 次</td>` +
            `<td>${c.last_cooperation_at ? C.escapeHtml(C.formatDateTimeParts(c.last_cooperation_at).date) : "—"}</td>` +
            `<td class="inline-actions">` +
            `<button type="button" class="table-action" data-cli-detail="${C.escapeHtml(c.id)}">档案详情</button>` +
            `<button type="button" class="table-action" data-cli-edit="${C.escapeHtml(c.id)}">编辑</button>` +
            (c.status === "active"
              ? `<button type="button" class="table-action" style="color:var(--red)" data-cli-archive="${C.escapeHtml(c.id)}">归档</button>`
              : `<button type="button" class="table-action" data-cli-restore="${C.escapeHtml(c.id)}">恢复</button>`) +
            `</td></tr>`,
        )
        .join("");

      if (!container.isConnected) return;
      container.innerHTML =
        `<div class="subtabs">` +
        `<button type="button" class="subtab ${crmState.clientStatus === "active" ? "active" : ""}" data-cli-tab="active">活跃客户（${d.active_count}）</button>` +
        `<button type="button" class="subtab ${crmState.clientStatus === "archived" ? "active" : ""}" data-cli-tab="archived">已归档（${d.archived_count}）</button>` +
        `</div>` +
        `<div class="toolbar">` +
        `<div class="inline-actions">` +
        `<input class="search" id="cli-q" placeholder="搜索客户或联系人..." value="${C.escapeHtml(crmState.clientQ)}">` +
        `<button type="button" class="btn secondary" id="cli-search-btn">搜索</button>` +
        `</div>` +
        `<button type="button" class="btn primary" id="cli-add-btn">＋ 添加客户</button>` +
        `</div>` +
        C.tableHtml(["客户名称", "联系人", "联系电话", "合作次数", "最近合作", "操作"], rows, "暂无客户资料");

      C.$$("[data-cli-tab]", container).forEach((btn) => {
        btn.onclick = () => {
          crmState.clientStatus = btn.dataset.cliTab;
          rerender();
        };
      });
      const doSearch = () => {
        crmState.clientQ = C.$("#cli-q").value.trim();
        rerender();
      };
      C.$("#cli-search-btn").onclick = doSearch;
      C.$("#cli-q").onkeydown = (e) => {
        if (e.key === "Enter") doSearch();
      };
      C.$("#cli-add-btn").onclick = () => openClientModal(null, rerender);
      C.$$("[data-cli-detail]", container).forEach((btn) => {
        btn.onclick = () => openClientDetailModal(btn.dataset.cliDetail);
      });
      C.$$("[data-cli-edit]", container).forEach((btn) => {
        btn.onclick = async () => {
          try {
            const detail = (await api.clientDetail(btn.dataset.cliEdit)).data;
            openClientModal(detail, rerender);
          } catch (err) {
            C.toast((err && err.message) || "加载客户失败");
          }
        };
      });
      C.$$("[data-cli-archive]", container).forEach((btn) => {
        btn.onclick = async () => {
          try {
            await api.archiveClient(btn.dataset.cliArchive);
            C.toast("客户已归档");
            rerender();
          } catch (err) {
            C.toast((err && err.message) || "归档失败");
          }
        };
      });
      C.$$("[data-cli-restore]", container).forEach((btn) => {
        btn.onclick = async () => {
          try {
            await api.restoreClient(btn.dataset.cliRestore);
            C.toast("客户已恢复");
            rerender();
          } catch (err) {
            C.toast((err && err.message) || "恢复失败");
          }
        };
      });
    } catch (err) {
      if (!container.isConnected) return;
      container.innerHTML = C.errorBox(err, "cli-retry");
      if (C.$("#cli-retry")) C.$("#cli-retry").onclick = rerender;
    }
  }

  window.cdqCrm = {
    renderTodosPage,
    renderFollowupsPage,
    renderClientsPage,
    openTodoModal,
    openFollowupModal,
    openClientModal,
  };
})();
