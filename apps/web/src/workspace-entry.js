(async function () {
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
    const accountCodeEl = document.getElementById("workspace-account-code");
    if (accountCodeEl && data.channel_account_code) {
      accountCodeEl.textContent = data.channel_account_code;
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
    script.src = "/src/app.js?v=account";
    script.addEventListener("load", () => { document.body.hidden = false; }, { once: true });
    script.addEventListener("error", () => { document.body.hidden = false; }, { once: true });
    document.body.append(script);
  } catch {
    window.cdqApi?.clearSession?.();
    window.location.replace("/login");
  }
})();
