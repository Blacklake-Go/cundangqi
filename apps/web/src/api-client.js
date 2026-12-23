(function () {
  const cfg = window.__CDQ_CONFIG__ || { API_BASE_URL: "/api/v1/client" };
  const baseUrl = String(cfg.API_BASE_URL || "/api/v1/client").replace(/\/+$/, "");
  const clientVersion = String(cfg.CLIENT_VERSION || "1.0.0").trim() || "1.0.0";
  const tokenKey = "cdq_client_access_token_v1";
  const refreshKey = "cdq_client_refresh_token_v1";
  let refreshing = null;

  function readStorage(key) {
    try {
      const fromLocal = localStorage.getItem(key);
      if (fromLocal) return fromLocal;
      const fromSession = sessionStorage.getItem(key);
      if (fromSession) {
        localStorage.setItem(key, fromSession);
        sessionStorage.removeItem(key);
        return fromSession;
      }
      return "";
    } catch {
      return "";
    }
  }

  function writeStorage(key, value) {
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    } catch {
      // ignore storage errors in restricted browser modes
    }
  }

  function getToken() {
    return readStorage(tokenKey);
  }

  function setToken(token) {
    writeStorage(tokenKey, token);
  }

  function getRefreshToken() {
    return readStorage(refreshKey);
  }

  function setSession(accessToken, refreshToken) {
    writeStorage(tokenKey, accessToken || "");
    writeStorage(refreshKey, refreshToken || "");
  }

  function clearSession() {
    writeStorage(tokenKey, "");
    writeStorage(refreshKey, "");
  }

  function newIdempotencyKey() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      const r = (Math.random() * 16) | 0;
      const v = c === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function queryString(params) {
    if (!params) return "";
    const sp = new URLSearchParams();
    Object.entries(params).forEach(function ([k, v]) {
      if (v !== undefined && v !== null && v !== "") {
        sp.append(k, String(v));
      }
    });
    const q = sp.toString();
    return q ? "?" + q : "";
  }

  function parseFilename(disposition, fallback) {
    if (disposition) {
      const utf8Match = disposition.match(/filename\*=UTF-8''([^;\s]+)/i);
      if (utf8Match && utf8Match[1]) {
        try {
          return decodeURIComponent(utf8Match[1]);
        } catch {
          // ignore malformed encoding
        }
      }
      const match = disposition.match(/filename="?([^";]+)"?/i);
      if (match && match[1]) return match[1];
    }
    return fallback;
  }

  async function refreshSession() {
    if (refreshing) return refreshing;
    const refreshToken = getRefreshToken();
    if (!refreshToken) return false;
    refreshing = (async () => {
      try {
        const res = await fetch(baseUrl + "/auth/refresh", {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "Idempotency-Key": newIdempotencyKey(),
          },
          body: JSON.stringify({ refresh_token: refreshToken }),
        });
        const payload = await res.json().catch(() => null);
        const data = payload && payload.data;
        if (!res.ok || !data || typeof data.access_token !== "string") {
          clearSession();
          return false;
        }
        setSession(data.access_token, data.refresh_token || refreshToken);
        return true;
      } catch {
        return false;
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  }

  async function request(path, options) {
    const opts = options || {};
    const method = (opts.method || "GET").toUpperCase();
    const usesImplicitAuth = opts.token === undefined;
    const requestHeaders = Object.assign({ Accept: "application/json" }, opts.headers || {});
    if (method !== "GET" && method !== "HEAD" && !requestHeaders["Idempotency-Key"]) {
      requestHeaders["Idempotency-Key"] = newIdempotencyKey();
    }
    const run = async (allowRefresh) => {
      const headers = { ...requestHeaders };
      if (!headers["X-Client-Version"]) headers["X-Client-Version"] = clientVersion;
      const token = usesImplicitAuth ? getToken() : opts.token;
      if (token) headers.Authorization = "Bearer " + token;
      if (opts.body !== undefined) headers["Content-Type"] = "application/json";
      const res = await fetch(baseUrl + path, {
        method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });
      if (
        res.status === 401 &&
        allowRefresh &&
        usesImplicitAuth &&
        path !== "/auth/refresh" &&
        path !== "/auth/logout" &&
        getRefreshToken()
      ) {
        const ok = await refreshSession();
        if (ok) return run(false);
      }
      return res;
    };
    const res = await run(true);
    const payload = await res.json().catch(() => null);
    if (!res.ok) {
      const err = new Error(
        (payload && payload.error && payload.error.message) ||
          "请求失败 (" + res.status + ")",
      );
      err.status = res.status;
      err.code = payload && payload.error && payload.error.code;
      err.requestId = (payload && payload.request_id) || res.headers.get("X-Request-Id");
      throw err;
    }
    return payload;
  }

  async function downloadBinary(path, options) {
    const opts = options || {};
    const fallbackName = opts.fallbackName || "download.bin";
    const run = async (allowRefresh) => {
      const headers = Object.assign({ Accept: "*/*" }, opts.headers || {});
      if (!headers["X-Client-Version"]) headers["X-Client-Version"] = clientVersion;
      const token = getToken();
      if (token) headers.Authorization = "Bearer " + token;
      const res = await fetch(baseUrl + path, {
        method: "GET",
        headers,
      });
      if (res.status === 401 && allowRefresh && getRefreshToken()) {
        const ok = await refreshSession();
        if (ok) return run(false);
      }
      return res;
    };
    const res = await run(true);
    if (!res.ok) {
      const payload = await res.json().catch(() => null);
      const err = new Error(
        (payload && payload.error && payload.error.message) ||
          "文件下载失败 (" + res.status + ")",
      );
      err.status = res.status;
      err.code = payload && payload.error && payload.error.code;
      err.requestId = (payload && payload.request_id) || res.headers.get("X-Request-Id");
      throw err;
    }
    const blob = await res.blob();
    const type = blob.type.split(";")[0];
    if (!blob.size || (opts.contentType && type !== opts.contentType)) {
      throw new Error("服务器未返回有效的下载文件，请重试");
    }
    const filename = parseFilename(res.headers.get("Content-Disposition"), fallbackName);
    const objectUrl = URL.createObjectURL(blob);
    try {
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = filename;
      link.style.display = "none";
      document.body.appendChild(link);
      link.click();
      link.remove();
    } finally {
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    }
    return { filename, size: blob.size, type: blob.type };
  }

  async function logout() {
    const token = getToken();
    try {
      if (token) {
        await request("/auth/logout", { method: "POST", body: {} });
      }
    } catch {
      // Always clear local session even if server session already expired
    } finally {
      clearSession();
    }
  }

  window.cdqApi = {
    baseUrl,
    clientVersion,
    getToken,
    setToken,
    getRefreshToken,
    setSession,
    clearSession,
    refreshSession,
    logout,
    request,
    downloadBinary,
    queryString,
    legalCurrent: () => request("/legal/current"),
    releaseConfig: (version) =>
      request("/release-config?version=" + encodeURIComponent(version || clientVersion)),
    me: () => request("/auth/me"),
    profile: () => request("/profile?account=2"),
    profileDetails: () => request("/profile/professional?extended=1"),
    updateProfile: (body) => request("/profile/professional?extended=1", { method: "PATCH", body }),
    preferences: () => request("/profile/preferences"),
    savePreferences: (body) => request("/profile/preferences", { method: "POST", body }),
    identities: () => request("/account/identities"),

    // Privacy & Personal Data Export
    privacyRequests: () => request("/privacy/requests"),
    createPrivacyRequest: (kind) =>
      request("/privacy/requests", { method: "POST", body: { kind } }),
    cancelPrivacyRequest: (id) =>
      request("/privacy/requests/" + encodeURIComponent(id) + "/cancel", {
        method: "POST",
        body: {},
      }),
    grantPersonalExport: (id) =>
      request("/privacy/exports/" + encodeURIComponent(id) + "/grant", {
        method: "POST",
        body: {},
      }),
    downloadPersonalExport: (id, exportToken) =>
      downloadBinary("/privacy/exports/" + encodeURIComponent(id) + "/file", {
        headers: { "X-Export-Token": exportToken },
        fallbackName: "personal-data.zip",
        contentType: "application/zip",
      }),

    // Reminders
    reminders: () => request("/reminders"),
    saveReminderSettings: (body) =>
      request("/reminders/settings", { method: "POST", body }),
    readReminder: (id) =>
      request("/reminders/" + encodeURIComponent(id) + "/read", {
        method: "POST",
        body: {},
      }),
    readAllReminders: () =>
      request("/reminders/read-all", { method: "POST", body: {} }),

    // Schedules, Conflicts, Availability, Vacations
    schedules: (params) => request("/schedules" + queryString(params)),
    schedule: (id) => request("/schedules/" + encodeURIComponent(id)),
    createSchedule: (body) => request("/schedules", { method: "POST", body }),
    updateSchedule: (id, body) =>
      request("/schedules/" + encodeURIComponent(id), { method: "PATCH", body }),
    cancelSchedule: (id) =>
      request("/schedules/" + encodeURIComponent(id) + "/cancel", {
        method: "POST",
        body: {},
      }),
    deleteSchedule: (id) =>
      request("/schedules/" + encodeURIComponent(id), {
        method: "DELETE",
        body: {},
      }),
    scheduleHistory: (id) =>
      request("/schedules/" + encodeURIComponent(id) + "/history"),
    checkConflicts: (body) =>
      request("/schedules/check-conflicts", { method: "POST", body }),
    conflictOverview: () => request("/schedules/conflicts"),
    quoteSchedule: (body) =>
      request("/schedules/quote", { method: "POST", body }),

    availabilities: (params) => request("/availability" + queryString(params)),
    createAvailability: (body) =>
      request("/availability", { method: "POST", body }),
    createAvailabilityRange: (body) =>
      request("/availability/range", { method: "POST", body }),
    deleteAvailability: (id) =>
      request("/availability/" + encodeURIComponent(id), {
        method: "DELETE",
        body: {},
      }),

    vacations: (params) => request("/vacations" + queryString(params)),
    createVacation: (body) => request("/vacations", { method: "POST", body }),
    deleteVacation: (id) =>
      request("/vacations/" + encodeURIComponent(id), {
        method: "DELETE",
        body: {},
      }),

    // Calendar
    calendar: (view, date) =>
      request("/calendar/" + encodeURIComponent(view) + queryString({ date })),
    calendarDate: (date) =>
      request("/calendar/date/" + encodeURIComponent(date)),

    // Todos
    todos: (params) => request("/todos" + queryString(params)),
    createTodo: (body) => request("/todos", { method: "POST", body }),
    updateTodo: (id, body) =>
      request("/todos/" + encodeURIComponent(id), { method: "PATCH", body }),
    completeTodo: (id, completed) =>
      request("/todos/" + encodeURIComponent(id) + "/complete", {
        method: "POST",
        body: { completed: Boolean(completed) },
      }),
    bulkCompleteTodos: (ids) =>
      request("/todos/bulk-complete", { method: "POST", body: { ids } }),
    deleteTodo: (id) =>
      request("/todos/" + encodeURIComponent(id), {
        method: "DELETE",
        body: {},
      }),

    // Clients & Followups
    clients: (params) => request("/clients" + queryString(params)),
    clientDetail: (id) => request("/clients/" + encodeURIComponent(id)),
    createClient: (body) => request("/clients", { method: "POST", body }),
    updateClient: (id, body) =>
      request("/clients/" + encodeURIComponent(id), { method: "PATCH", body }),
    archiveClient: (id) =>
      request("/clients/" + encodeURIComponent(id), {
        method: "DELETE",
        body: {},
      }),
    restoreClient: (id) =>
      request("/clients/" + encodeURIComponent(id) + "/restore", {
        method: "POST",
        body: {},
      }),

    followups: (params) => request("/followups" + queryString(params)),
    followupDetail: (id) => request("/followups/" + encodeURIComponent(id)),
    createFollowup: (body) => request("/followups", { method: "POST", body }),
    updateFollowup: (id, body) =>
      request("/followups/" + encodeURIComponent(id), { method: "PATCH", body }),
    deleteFollowup: (id) =>
      request("/followups/" + encodeURIComponent(id), {
        method: "DELETE",
        body: {},
      }),
    addFollowupLog: (id, body) =>
      request("/followups/" + encodeURIComponent(id) + "/logs", {
        method: "POST",
        body,
      }),
    convertFollowupToSchedule: (id) =>
      request("/followups/" + encodeURIComponent(id) + "/convert-to-schedule", {
        method: "POST",
        body: {},
      }),

    // Accounting, Settlement, Exports, Reports, Reconciliation, Categories
    accountingSummary: (params) =>
      request("/accounting/summary" + queryString(params)),
    accountingTransactions: (params) =>
      request("/accounting/transactions" + queryString(params)),
    createIncome: (body) =>
      request("/accounting/income", { method: "POST", body }),
    createExpense: (body) =>
      request("/accounting/expense", { method: "POST", body }),
    scheduleSettlement: (id) =>
      request("/schedules/" + encodeURIComponent(id) + "/settlement"),
    schedulePayments: (id) =>
      request("/schedules/" + encodeURIComponent(id) + "/payments"),
    createSchedulePayment: (id, body) =>
      request("/schedules/" + encodeURIComponent(id) + "/payments", {
        method: "POST",
        body,
      }),
    reversePayment: (id, reason) =>
      request("/payments/" + encodeURIComponent(id) + "/reverse", {
        method: "POST",
        body: { reason },
      }),
    createAccountingExport: (body) =>
      request("/accounting/exports", { method: "POST", body }),
    accountingExportStatus: (id) =>
      request("/accounting/exports/" + encodeURIComponent(id)),
    downloadAccountingExport: (id, format) =>
      downloadBinary("/accounting/exports/" + encodeURIComponent(id) + "/file", {
        fallbackName: "statement-" + id + "." + (format === "csv" ? "csv" : "xlsx"),
        contentType: format === "csv"
          ? "text/csv"
          : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
    monthlyReport: (params) =>
      request("/accounting/monthly-report" + queryString(params)),
    categoryStats: (params) =>
      request("/accounting/category-stats" + queryString(params)),
    reconciliation: (params) =>
      request("/accounting/reconciliation" + queryString(params)),
    reconciliationHistory: (params) =>
      request("/accounting/reconciliation/history" + queryString(params)),
    confirmReconciliation: (body) =>
      request("/accounting/reconciliation/confirm", { method: "POST", body }),
    declareDifference: (body) =>
      request("/accounting/reconciliation/differences", { method: "POST", body }),
    categories: () => request("/accounting/categories"),
    saveCategories: (body) =>
      request("/accounting/categories", { method: "POST", body }),
  };
})();
