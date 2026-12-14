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
    const run = async (allowRefresh) => {
      const headers = Object.assign({ Accept: "application/json" }, opts.headers || {});
      if (!headers["X-Client-Version"]) headers["X-Client-Version"] = clientVersion;
      const token = usesImplicitAuth ? getToken() : opts.token;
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
    legalCurrent: () => request("/legal/current"),
    releaseConfig: (version) =>
      request("/release-config?version=" + encodeURIComponent(version || clientVersion)),
    me: () => request("/auth/me"),
    profile: () => request("/profile?account=2"),
    profileDetails: () => request("/profile/professional?extended=1"),
    updateProfile: (body) => request("/profile/professional?extended=1", { method: "PATCH", body }),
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
