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

  try {
    if (!window.cdqApi.getToken() && !window.cdqApi.getRefreshToken()) {
      throw new Error("Login required");
    }
    if (!window.cdqApi.getToken()) {
      const refreshed = await window.cdqApi.refreshSession();
      if (!refreshed) throw new Error("Login required");
    }
    const { data } = await window.cdqApi.me();
    if (data.channel !== "web" || !data.id) throw new Error("Web login required");
    window.cdqCurrentUser = data;
    window.cdqWorkspaceStorageKey = "cundangqi-web-data:" + data.id;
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
    const script = document.createElement("script");
    script.src = "/src/app.js?v=20261214-avatar";
    script.addEventListener("load", () => { document.body.hidden = false; }, { once: true });
    script.addEventListener("error", () => { document.body.hidden = false; }, { once: true });
    document.body.append(script);
  } catch {
    window.cdqApi?.clearSession?.();
    window.location.replace("/login");
  }
})();
