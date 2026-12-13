(async function () {
  try {
    if (!window.cdqApi.getToken()) throw new Error("Login required");
    const { data } = await window.cdqApi.me();
    if (data.channel !== "web" || !data.id) throw new Error("Web login required");
    window.cdqWorkspaceStorageKey = "cundangqi-web-data:" + data.id;
    const script = document.createElement("script");
    script.src = "/src/app.js?v=account";
    script.addEventListener("load", () => { document.body.hidden = false; }, { once: true });
    script.addEventListener("error", () => { document.body.hidden = false; }, { once: true });
    document.body.append(script);
  } catch {
    window.cdqApi?.setToken("");
    window.location.replace("/auth/login/");
  }
})();
