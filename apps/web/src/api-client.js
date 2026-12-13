(function () {
  const cfg = window.__CDQ_CONFIG__ || { API_BASE_URL: "/api/v1/client" };
  const baseUrl = String(cfg.API_BASE_URL || "/api/v1/client").replace(/\/+$/, "");
  const tokenKey = "cdq_client_access_token_v1";

  function getToken() {
    try {
      return sessionStorage.getItem(tokenKey) || "";
    } catch {
      return "";
    }
  }

  function setToken(token) {
    try {
      if (token) sessionStorage.setItem(tokenKey, token);
      else sessionStorage.removeItem(tokenKey);
    } catch {
      // ignore storage errors in restricted browser modes
    }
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

  async function request(path, options) {
    const opts = options || {};
    const method = (opts.method || "GET").toUpperCase();
    const headers = Object.assign({ Accept: "application/json" }, opts.headers || {});
    const token = opts.token !== undefined ? opts.token : getToken();
    if (token) headers.Authorization = "Bearer " + token;
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    if (method !== "GET" && method !== "HEAD" && !headers["Idempotency-Key"]) {
      headers["Idempotency-Key"] = newIdempotencyKey();
    }
    const res = await fetch(baseUrl + path, {
      method,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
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

  window.cdqApi = {
    baseUrl,
    getToken,
    setToken,
    request,
    legalCurrent: () => request("/legal/current"),
    me: () => request("/auth/me"),
    identities: () => request("/account/identities"),
    schedules: (params) =>
      request("/schedules" + (params ? "?" + new URLSearchParams(params).toString() : "")),
    createSchedule: (body) => request("/schedules", { method: "POST", body }),
    todos: (params) =>
      request("/todos" + (params ? "?" + new URLSearchParams(params).toString() : "")),
    createTodo: (body) => request("/todos", { method: "POST", body }),
    accountingSummary: (params) =>
      request(
        "/accounting/summary" + (params ? "?" + new URLSearchParams(params).toString() : ""),
      ),
  };
})();
