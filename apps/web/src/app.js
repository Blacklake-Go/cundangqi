(function () {
  const C = window.cdqCore;
  const api = window.cdqApi;

  const PAGE_META = {
    overview: {
      title: "工作概览",
      subtitle: "把每一次合作安排得井井有条，与 App / 小程序实时云端同步。",
    },
    schedules: {
      title: "档期管理",
      subtitle: "集中管理合作档期、服务端冲突检测、可约时段与休假安排。",
    },
    calendar: {
      title: "日历视图",
      subtitle: "支持月、周、日视图切换，点击任意日期查看当日档期与待办。",
    },
    todos: {
      title: "待办事项",
      subtitle: "按状态、分类与优先级跟进日常事务，支持批量完成。",
    },
    followups: {
      title: "商务跟进",
      subtitle: "记录商机阶段与每次沟通时间线，一键转为正式档期。",
    },
    clients: {
      title: "客户与合作方",
      subtitle: "维护品牌与制作方档案、历史合作记录及收款汇总。",
    },
    finance: {
      title: "财务记账",
      subtitle: "收支流水、档期结算与冲正、账单导出、月报统计、月度对账与分类管理。",
    },
    export: {
      title: "账单导出",
      subtitle: "按日期、类型、币种、分类与档期筛选，即时生成 Excel (.xlsx) 双表或 CSV 账单。",
    },
    reminders: {
      title: "提醒中心",
      subtitle: "查看档期、待办、收款与结算站内提醒，管理提醒开关。",
    },
    profile: {
      title: "个人中心",
      subtitle: "同步专业资料与头像、默认工作偏好、登录方式及个人数据包（ZIP）导出。",
    },
  };

  async function nav(page, subtab) {
    const target = Object.hasOwn(PAGE_META, page) ? page : "overview";
    window.cdqState.page = target;

    C.$$(".nav-item").forEach((b) =>
      b.classList.toggle("active", b.dataset.page === target),
    );
    const meta = PAGE_META[target];
    if (C.$("#crumb-current")) C.$("#crumb-current").textContent = meta.title;
    if (C.$("#page-title")) C.$("#page-title").textContent = meta.title;
    if (C.$("#page-subtitle")) C.$("#page-subtitle").textContent = meta.subtitle;

    if (window.location.hash !== "#" + target) {
      try {
        history.replaceState(null, "", "#" + target);
      } catch {
        // ignore in restricted contexts
      }
    }

    const previous = C.$("#page-content");
    if (!previous) return;
    const container = previous.cloneNode(false);
    previous.replaceWith(container);

    const run = async () => {
      if (target === "overview") return window.cdqSchedule.renderOverviewPage(container);
      if (target === "schedules") return window.cdqSchedule.renderSchedulesPage(container);
      if (target === "calendar") return window.cdqSchedule.renderCalendarPage(container);
      if (target === "todos") return window.cdqCrm.renderTodosPage(container);
      if (target === "followups") return window.cdqCrm.renderFollowupsPage(container);
      if (target === "clients") return window.cdqCrm.renderClientsPage(container);
      if (target === "finance") return window.cdqFinance.renderFinancePage(container, subtab);
      if (target === "export") return window.cdqFinance.renderExportPage(container);
      if (target === "reminders") return window.cdqAccount.renderRemindersPage(container);
      if (target === "profile") return window.cdqAccount.renderProfilePage(container, subtab);
    };

    await run();
  }

  function openQuickAdd() {
    const current = window.cdqState.page;
    const refresh = () => nav(window.cdqState.page);
    if (current === "todos") return window.cdqCrm.openTodoModal(null, refresh);
    if (current === "clients") return window.cdqCrm.openClientModal(null, refresh);
    if (current === "followups") return window.cdqCrm.openFollowupModal(null, refresh);
    if (current === "finance") return window.cdqFinance.openCashModal("income", refresh);
    return window.cdqSchedule.openScheduleModal(null, refresh);
  }

  function wireShell() {
    if (C.$("#modal-close")) C.$("#modal-close").onclick = C.closeModal;
    if (C.$("#modal-cancel")) C.$("#modal-cancel").onclick = C.closeModal;
    if (C.$("#modal-backdrop")) {
      C.$("#modal-backdrop").onclick = (e) => {
        if (e.target.id === "modal-backdrop") C.closeModal();
      };
    }
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") C.closeModal();
    });

    if (C.$("#nav")) {
      C.$("#nav").onclick = (e) => {
        const b = e.target.closest("[data-page]");
        if (b) nav(b.dataset.page);
      };
    }
    if (C.$("#quick-add")) C.$("#quick-add").onclick = openQuickAdd;
    if (C.$("#export-btn")) C.$("#export-btn").onclick = () => nav("export");
    if (C.$("#help-export-link")) {
      C.$("#help-export-link").onclick = (e) => {
        e.preventDefault();
        nav("export");
      };
    }
    if (C.$("#topbar-reminders-btn")) {
      C.$("#topbar-reminders-btn").onclick = () => nav("reminders");
    }
    if (C.$("#topbar-profile-btn")) {
      C.$("#topbar-profile-btn").onclick = () => nav("profile");
    }

    const todayStr = C.todayCivilDate();
    if (C.$("#today-label")) C.$("#today-label").textContent = todayStr;
    if (C.$("#eyebrow")) {
      C.$("#eyebrow").textContent = new Date().toLocaleDateString("en-US", {
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
      }).toUpperCase();
    }
    const statusEl = C.$("#api-status-label");
    if (statusEl) {
      statusEl.textContent = `统一用户 API：${api.baseUrl} · 云端实时同步`;
    }
  }

  async function boot() {
    wireShell();
    try {
      const prefRes = await api.preferences();
      if (prefRes && prefRes.data) window.cdqState.preferences = prefRes.data;
    } catch {
      // fallback to defaults if preferences unavailable
    }
    const hashPage = (window.location.hash || "").replace(/^#/, "").trim();
    await nav(hashPage);
  }

  window.cdqApp = { nav, boot };
  boot();
})();
