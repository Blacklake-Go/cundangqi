(async function () {
  function isSafeAvatar(url) {
    return (
      typeof url === "string" &&
      (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(url) ||
        /^https:\/\/\S+$/.test(url))
    );
  }
  function applyWorkspaceProfile(profile, fallbackCode) {
    if (!profile) return;
    window.cdqRemoteProfile = { ...(window.cdqRemoteProfile || {}), ...profile };
    const merged = window.cdqRemoteProfile;
    const displayName =
      merged.full_name || merged.nickname || merged.stage_name || fallbackCode || "已登录账户";
    document.querySelectorAll("[data-workspace-user-name]").forEach((el) => {
      el.textContent = displayName;
    });
    const avatarUrl = merged.avatar_url;
    document.querySelectorAll("[data-workspace-user-avatar]").forEach((el) => {
      if (isSafeAvatar(avatarUrl)) {
        const img = document.createElement("img");
        img.src = avatarUrl;
        img.alt = displayName;
        img.referrerPolicy = "no-referrer";
        img.style.cssText = "width:100%;height:100%;object-fit:cover;border-radius:9999px;display:block;";
        el.replaceChildren(img);
      } else {
        el.textContent = Array.from(displayName)[0] || "档";
      }
    });
    const accountCodeEl = document.getElementById("workspace-account-code");
    if (accountCodeEl) {
      accountCodeEl.textContent =
        merged.phone_masked || fallbackCode || accountCodeEl.textContent;
    }
  }
  window.cdqApplyWorkspaceProfile = applyWorkspaceProfile;

  function formatRecoveryTime(iso) {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    return "预计恢复时间：" + date.toLocaleString("zh-CN", { hour12: false });
  }

  function showReleaseGate(title, message, recoveryIso, allowRefresh) {
    const overlay = document.createElement("div");
    overlay.setAttribute("role", "alertdialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.style.cssText =
      "position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(15,23,42,0.88);color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;";
    const card = document.createElement("div");
    card.style.cssText =
      "max-width:460px;width:100%;background:#1e293b;border:1px solid rgba(148,163,184,0.28);border-radius:16px;padding:28px;box-shadow:0 24px 64px rgba(0,0,0,0.45);";
    const heading = document.createElement("h2");
    heading.textContent = title;
    heading.style.cssText = "margin:0 0 12px;font-size:20px;font-weight:600;color:#ffffff;";
    const body = document.createElement("p");
    body.textContent = message;
    body.style.cssText = "margin:0 0 12px;font-size:14px;line-height:1.7;color:#cbd5e1;white-space:pre-line;";
    card.append(heading, body);
    const recoveryText = formatRecoveryTime(recoveryIso);
    if (recoveryText) {
      const rec = document.createElement("p");
      rec.textContent = recoveryText;
      rec.style.cssText = "margin:0 0 20px;font-size:13px;color:#94a3b8;";
      card.append(rec);
    }
    if (allowRefresh) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "刷新重试";
      btn.style.cssText =
        "height:38px;padding:0 18px;border:none;border-radius:10px;background:#2563eb;color:#ffffff;font-size:14px;font-weight:500;cursor:pointer;";
      btn.addEventListener("click", () => window.location.reload());
      card.append(btn);
    }
    overlay.append(card);
    document.body.append(overlay);
    document.body.hidden = false;
  }

  function showMaintenanceBanner(message, recoveryIso) {
    const banner = document.createElement("div");
    banner.setAttribute("role", "status");
    banner.style.cssText =
      "position:sticky;top:0;z-index:900;padding:10px 16px;background:#fef3c7;color:#92400e;border-bottom:1px solid #f59e0b;font-size:13px;display:flex;align-items:center;justify-content:space-between;gap:12px;";
    const text = document.createElement("span");
    const recoveryText = formatRecoveryTime(recoveryIso);
    text.textContent =
      "系统维护公告：" +
      (message || "系统正在维护，当前会话仍可继续访问。") +
      (recoveryText ? "（" + recoveryText + "）" : "");
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "知道了";
    close.style.cssText =
      "border:1px solid #d97706;background:transparent;color:#92400e;border-radius:6px;padding:2px 10px;font-size:12px;cursor:pointer;";
    close.addEventListener("click", () => banner.remove());
    banner.append(text, close);
    document.body.prepend(banner);
  }

  try {
    if (!window.cdqApi.getToken() && !window.cdqApi.getRefreshToken()) {
      throw new Error("Login required");
    }
    if (!window.cdqApi.getToken()) {
      const refreshed = await window.cdqApi.refreshSession();
      if (!refreshed) throw new Error("Login required");
    }
    try {
      const relRes = await window.cdqApi.releaseConfig();
      const release = relRes && relRes.data;
      if (release?.app === "web") {
        window.cdqReleaseConfig = release;
        if (release.upgradeRequired) {
          showReleaseGate(
            "请刷新以获取最新版本",
            "当前网页版本（" +
              (release.version || window.cdqApi.clientVersion) +
              "）低于最低可用版本（" +
              (release.minimumVersion || "") +
              "），请刷新页面更新后再继续使用。",
            null,
            true,
          );
          return;
        }
        if (release.maintenance && release.maintenance.active) {
          if (!release.maintenance.allowExistingSessions) {
            showReleaseGate(
              "系统维护中",
              release.maintenance.notice || "存档期正在例行维护升级，请稍后再试。",
              release.maintenance.expectedRecoveryAt,
              true,
            );
            return;
          }
          showMaintenanceBanner(
            release.maintenance.notice,
            release.maintenance.expectedRecoveryAt,
          );
        }
      }
    } catch {
      // Keep workspace accessible if release-config is temporarily degraded
    }
    const { data } = await window.cdqApi.me();
    if (data.channel !== "web" || !data.id) throw new Error("Web login required");
    window.cdqCurrentUser = data;
    try {
      const profRes = await window.cdqApi.profile();
      if (profRes && profRes.data) {
        applyWorkspaceProfile(profRes.data, data.channel_account_code);
      }
    } catch {
      // Keep workspace accessible even if profile fetch is temporarily unavailable
    }
    const logoutBtn = document.getElementById("workspace-logout-btn");
    if (logoutBtn) {
      logoutBtn.addEventListener("click", async () => {
        logoutBtn.disabled = true;
        await window.cdqApi.logout();
        window.location.replace("/login");
      });
    }
    const scripts = [
      "/src/app-core.js?v=20261215-parity",
      "/src/app-finance.js?v=20261215-parity",
      "/src/app-schedule.js?v=20261215-parity",
      "/src/app-crm.js?v=20261215-parity",
      "/src/app-account.js?v=web-01-r2",
      "/src/app.js?v=20261215-parity",
    ];
    const loadScript = (src) =>
      new Promise((resolve) => {
        const script = document.createElement("script");
        script.src = src;
        script.addEventListener("load", () => resolve(), { once: true });
        script.addEventListener("error", () => resolve(), { once: true });
        document.body.append(script);
      });
    for (const src of scripts) {
      await loadScript(src);
    }
    document.body.hidden = false;
  } catch {
    window.cdqApi?.clearSession?.();
    window.location.replace("/login");
  }
})();
