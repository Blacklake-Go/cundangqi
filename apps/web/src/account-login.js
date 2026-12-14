(function () {
  const field = (id) => document.getElementById(id);
  const phoneInput = field("login-phone");
  const sendButton = field("send-code-btn");
  const submitButton = field("panel-phone").querySelector('[type="submit"]');
  const installationKey = "cdq_web_installation_v1";
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  let challenge;
  let legalRequest;
  let legalDisplay = 0;
  let qrSession = null;
  let qrPollTimer = null;
  let qrCountdownTimer = null;
  let qrActive = false;
  let qrCreating = false;

  function phoneNumber() {
    clearFieldError("phone");
    const value = phoneInput.value.trim();
    if (!/^1[3-9]\d{9}$/.test(value) || value === phoneInput.defaultValue.trim()) {
      setFieldError("phone", "请输入你的 11 位手机号码");
      return null;
    }
    return "+86" + value;
  }

  function agreed() {
    const accepted = field("agree-terms").checked;
    field("auth-error").classList.toggle("hidden", accepted);
    return accepted;
  }

  function installation() {
    const saved = localStorage.getItem(installationKey);
    if (saved && uuid.test(saved)) return saved;
    const value = crypto.randomUUID();
    localStorage.setItem(installationKey, value);
    return value;
  }

  function legal() {
    legalRequest ??= window.cdqApi.legalCurrent().catch((error) => {
      legalRequest = undefined;
      throw error;
    });
    return legalRequest;
  }

  function countdown(seconds, label) {
    const deadline = Date.now() + seconds * 1000;
    function update() {
      const remaining = Math.ceil((deadline - Date.now()) / 1000);
      sendButton.textContent = remaining > 0 ? remaining + "s 后重发" : label;
      if (remaining > 0) setTimeout(update, 1000);
      else sendButton.disabled = false;
    }
    update();
  }

  function stopQrTimers() {
    if (qrPollTimer) {
      clearTimeout(qrPollTimer);
      qrPollTimer = null;
    }
    if (qrCountdownTimer) {
      clearInterval(qrCountdownTimer);
      qrCountdownTimer = null;
    }
  }

  function setQrUi(state, text, imageUrl) {
    const img = field("wechat-qr-img");
    const placeholder = field("wechat-qr-placeholder");
    const placeholderText = field("wechat-qr-placeholder-text");
    const overlay = field("wechat-qr-overlay");
    const overlayIcon = field("wechat-qr-overlay-icon");
    const overlayText = field("wechat-qr-overlay-text");
    const status = field("wechat-qr-status");
    if (!img || !placeholder || !overlay || !status) return;

    if (state === "loading") {
      img.hidden = true;
      placeholder.hidden = false;
      overlay.hidden = true;
      if (placeholderText) placeholderText.textContent = text || "正在生成小程序码...";
      status.textContent = "请稍候，正在向微信获取一次性登录小程序码";
    } else if (state === "ready") {
      if (imageUrl) img.src = imageUrl;
      img.hidden = false;
      placeholder.hidden = true;
      overlay.hidden = true;
      status.textContent = text || "请使用微信扫一扫小程序码，在「存档期」小程序中确认登录";
    } else if (state === "scanned") {
      img.hidden = false;
      placeholder.hidden = true;
      overlay.hidden = false;
      if (overlayIcon) {
        overlayIcon.textContent = "smartphone";
        overlayIcon.className = "material-symbols-outlined text-[36px] text-success";
      }
      if (overlayText) overlayText.textContent = "已扫码，请在小程序中确认登录";
      status.textContent = "已识别到您的扫码，请在微信中点击「确认登录」";
    } else if (state === "authenticated") {
      img.hidden = false;
      placeholder.hidden = true;
      overlay.hidden = false;
      if (overlayIcon) {
        overlayIcon.textContent = "verified";
        overlayIcon.className = "material-symbols-outlined text-[36px] text-success";
      }
      if (overlayText) overlayText.textContent = "授权成功，正在进入...";
      status.textContent = "登录成功，正在跳转到工作台...";
    } else if (state === "cancelled") {
      img.hidden = false;
      placeholder.hidden = true;
      overlay.hidden = false;
      if (overlayIcon) {
        overlayIcon.textContent = "cancel";
        overlayIcon.className = "material-symbols-outlined text-[36px] text-warning";
      }
      if (overlayText) overlayText.textContent = "已在小程序端取消登录";
      status.textContent = text || "小程序端已取消登录，请点击下方刷新重新扫码";
    } else if (state === "expired" || state === "error") {
      img.hidden = state === "error";
      placeholder.hidden = state !== "error";
      overlay.hidden = state === "error";
      if (state === "error" && placeholderText) {
        placeholderText.textContent = text || "小程序码加载失败";
      } else {
        if (overlayIcon) {
          overlayIcon.textContent = "schedule";
          overlayIcon.className = "material-symbols-outlined text-[36px] text-warning";
        }
        if (overlayText) overlayText.textContent = "小程序码已过期，请点击下方刷新";
      }
      status.textContent = text || "小程序码已过期，请刷新重新扫码";
    }
  }

  function startQrCountdown(expiresAtIso) {
    const el = field("wechat-qr-countdown");
    if (!el) return;
    const deadline = Date.parse(expiresAtIso);
    function render() {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      const mm = String(Math.floor(remaining / 60)).padStart(2, "0");
      const ss = String(remaining % 60).padStart(2, "0");
      el.textContent = remaining > 0 ? "有效时间 · " + mm + ":" + ss : "小程序码已过期";
      if (remaining <= 0) {
        stopQrTimers();
        setQrUi("expired", "小程序码已过期，请点击刷新获取新码");
      }
    }
    render();
    qrCountdownTimer = setInterval(render, 1000);
  }

  async function pollQrOnce() {
    if (!qrActive || !qrSession) return;
    if (document.visibilityState === "hidden") return;
    const current = qrSession;
    try {
      const { data } = await window.cdqApi.request("/auth/wechat-qr/poll", {
        method: "POST",
        token: "",
        body: {
          session_id: current.session_id,
          poll_token: current.poll_token,
          installation_id: installation(),
        },
      });
      if (!qrActive || qrSession !== current) return;
      if (data.status === "authenticated" && typeof data.access_token === "string") {
        stopQrTimers();
        qrSession = null;
        window.cdqApi.setSession(data.access_token, data.refresh_token || "");
        if (window.cdqApi.getToken() !== data.access_token) {
          throw new Error("无法在当前浏览器保存登录状态");
        }
        setQrUi("authenticated");
        showToast("微信扫码登录成功，正在进入...");
        setTimeout(() => window.location.assign("/workspace/"), 500);
        return;
      }
      if (data.status === "cancelled") {
        stopQrTimers();
        qrSession = null;
        setQrUi("cancelled", "小程序端已取消登录，请点击下方刷新重新扫码");
        const countdownEl = field("wechat-qr-countdown");
        if (countdownEl) countdownEl.textContent = "已取消授权";
        return;
      }
      if (data.status === "expired") {
        stopQrTimers();
        qrSession = null;
        setQrUi("expired", "小程序码已过期，请点击刷新获取新码");
        return;
      }
      if (data.status === "scanned") {
        setQrUi("scanned");
      }
      qrPollTimer = setTimeout(pollQrOnce, current.poll_interval_ms || 2000);
    } catch (error) {
      if (!qrActive || qrSession !== current) return;
      if (error.status === 404 || error.status === 410) {
        stopQrTimers();
        qrSession = null;
        setQrUi("expired", error.message || "小程序码已失效，请刷新");
        return;
      }
      qrPollTimer = setTimeout(pollQrOnce, 3000);
    }
  }

  function providerSvg(id) {
    const map = {
      wechat: '<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="#07C160" aria-hidden="true"><path d="M9.2 3C4.7 3 1 6.1 1 10c0 2.2 1.2 4.1 3 5.4.2.1.3.4.2.6l-.6 2.1c-.1.3.2.6.5.4l2.5-1.3c.2-.1.5-.1.7 0 .9.3 1.9.4 2.9.4.3 0 .7 0 1-.1-.3-.8-.4-1.6-.4-2.4 0-4 3.6-7.3 8.1-7.3.4 0 .7 0 1.1.1C18.8 6.4 14.5 3 9.2 3z"/><path d="M16 8.5c-3.9 0-7 2.6-7 5.8s3.1 5.8 7 5.8c.8 0 1.6-.1 2.3-.3.2-.1.5 0 .7.1l1.9 1c.3.1.5-.1.4-.4l-.5-1.7c0-.2.1-.5.3-.6 1.4-1.1 2.2-2.5 2.2-4 0-3.1-3.2-5.7-7.3-5.7z"/></svg>',
      qq: '<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="#18181B" aria-hidden="true"><path d="M12 2C7.58 2 4 5.58 4 10c0 2.2.89 4.19 2.33 5.64-.18.84-.71 2.35-1.74 3.28-.21.19-.11.54.17.58 1.15.17 2.65-.05 3.82-.9.45.14.92.22 1.42.22.5 0 .97-.08 1.42-.22 1.17.85 2.67 1.07 3.82.9.28-.04.38-.39.17-.58-1.03-.93-1.56-2.44-1.74-3.28C19.11 14.19 20 12.2 20 10c0-4.42-3.58-8-8-8z"/></svg>',
      douyin: '<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16.6 5.82s.51.5 0 0A4.28 4.28 0 0 1 15.54 3h-3.09v12.4a2.59 2.59 0 0 1-2.59 2.5c-1.42 0-2.6-1.16-2.6-2.6 0-1.72 1.66-3.01 3.37-2.48V9.66c-3.45-.46-6.47 2.22-6.47 5.64 0 3.33 2.76 5.7 5.69 5.7 3.14 0 5.69-2.55 5.69-5.7V9.01a7.35 7.35 0 0 0 4.3 1.38V7.3s-1.88.09-3.24-1.48z"/></svg>',
      bilibili: '<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="#00A1D6" aria-hidden="true"><rect x="2.5" y="4.5" width="19" height="15" rx="3.5"/><rect x="4.5" y="6.5" width="15" height="11" rx="2" fill="#FFF"/><ellipse cx="9" cy="11.5" rx="1.2" ry="1.6" fill="#00A1D6"/><ellipse cx="15" cy="11.5" rx="1.2" ry="1.6" fill="#00A1D6"/></svg>',
      google: '<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.66-5.17 3.66-9.17z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.33 24 12 24z"/><path fill="#FBBC05" d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.14-1.55.38-2.27V6.58H1.25C.45 8.16 0 9.97 0 12s.45 3.84 1.25 5.42l4.03-3.15z"/><path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98z"/></svg>',
      x: '<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>',
      tiktok: '<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16.5 3.9c.3 1.6 1.4 2.8 3.0 3.2v2.4c-1.2 0-2.3-.4-3.2-1.1v5.9c0 3.1-2.5 5.6-5.6 5.6-2.5 0-4.6-1.6-5.3-3.9-.2-.6-.2-1.3-.1-2 .7-2.6 3.1-4.4 5.8-4.2v2.4c-1.6-.2-3 .8-3.3 2.4-.2.8.1 1.7.7 2.3.6.6 1.5.8 2.4.5.8-.3 1.4-1.1 1.5-2V3.9h3.1z"/></svg>',
    };
    return map[id] || "";
  }

  function renderSocialButtons(data) {
    const container = field("social-login-buttons");
    const section = field("social-login-section");
    if (!container || !section) return;
    const items = [];
    if (data.wechatQrEnabled) {
      items.push({ kind: "wechat_qr", id: "wechat", name: "微信扫码登录" });
    }
    for (const p of data.providers || []) {
      items.push({ kind: "oauth", ...p });
    }
    if (!items.length) {
      section.classList.add("hidden");
      return;
    }
    section.classList.remove("hidden");
    container.className = items.length === 1 ? "grid grid-cols-1 gap-gutter-sm" : "grid grid-cols-2 gap-gutter-sm";
    container.replaceChildren();
    for (const item of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className =
        "h-10 px-gutter-md rounded-btn border border-border bg-surface-container-low hover:bg-surface-container text-on-surface font-label text-label-sm inline-flex items-center justify-center gap-gutter-sm transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";
      if (item.iconLightUrl) {
        const img = document.createElement("img");
        img.src = item.iconLightUrl;
        img.alt = "";
        img.className = "w-4 h-4 object-contain shrink-0";
        btn.append(img);
      } else {
        const wrap = document.createElement("span");
        wrap.className = "inline-flex items-center justify-center";
        wrap.innerHTML = providerSvg(item.icon || item.id);
        btn.append(wrap);
      }
      const label = document.createElement("span");
      label.textContent = item.name;
      btn.append(label);
      btn.addEventListener("click", () => {
        if (item.kind === "wechat_qr") {
          switchAuthTab("wechat");
        } else {
          void window.cdqWebLogin.startSocialLogin(item.id);
        }
      });
      container.append(btn);
    }
  }

  async function handleOAuthReturn() {
    const params = new URLSearchParams(window.location.search);
    const socialError = params.get("social_error");
    const socialTicket = params.get("social_ticket");
    const nextPath = params.get("next") || "/workspace/";
    if (socialError) {
      showToast(socialError);
      history.replaceState(null, "", "/login");
      return;
    }
    if (!socialTicket) return;
    history.replaceState(null, "", "/login");
    try {
      const { data } = await window.cdqApi.request("/auth/social/exchange", {
        method: "POST",
        token: "",
        body: { ticket: socialTicket, installation_id: installation() },
      });
      if (data?.user?.channel !== "web" || typeof data.access_token !== "string") {
        throw new Error("登录回执无法确认");
      }
      window.cdqApi.setSession(data.access_token, data.refresh_token || "");
      showToast("第三方登录成功，正在进入...");
      setTimeout(() => window.location.assign(nextPath.startsWith("/") && !nextPath.startsWith("//") ? nextPath : "/workspace/"), 400);
    } catch (error) {
      showToast(error.message || "第三方登录票据已失效，请重试");
    }
  }

  async function redirectIfAuthenticated() {
    const params = new URLSearchParams(window.location.search);
    if (params.has("social_ticket") || params.has("social_error")) return;
    if (!window.cdqApi.getToken() && !window.cdqApi.getRefreshToken()) return;
    try {
      const { data } = await window.cdqApi.me();
      if (data?.channel === "web" && data.id) {
        window.location.replace("/workspace/");
      }
    } catch {
      // Session invalid or expired; stay on login page
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (!qrActive || !qrSession) return;
    if (document.visibilityState === "hidden") {
      if (qrPollTimer) {
        clearTimeout(qrPollTimer);
        qrPollTimer = null;
      }
    } else if (Date.parse(qrSession.expires_at) > Date.now()) {
      if (!qrPollTimer) void pollQrOnce();
    }
  });

  window.cdqWebLogin = {
    async showLegal(kind, target) {
      const display = ++legalDisplay;
      try {
        const { data } = await legal();
        if (display === legalDisplay) target.textContent = data[kind].content;
      } catch (error) {
        if (display === legalDisplay) target.textContent = error.message || "协议暂不可用";
      }
    },
    async sendCode() {
      if (sendButton.disabled) return;
      const phone = phoneNumber();
      if (!phone || !agreed()) return;
      const label = sendButton.textContent;
      sendButton.disabled = true;
      challenge = undefined;
      try {
        const { data: legalDocuments } = await legal();
        if (!agreed()) {
          sendButton.disabled = false;
          return;
        }
        const input = {
          phone,
          installation_id: installation(),
          channel: "web",
          consent: { terms: legalDocuments.terms.id, privacy: legalDocuments.privacy.id, agreed: true },
        };
        const { data } = await window.cdqApi.request("/auth/phone/send-code", {
          method: "POST", body: input, token: "",
        });
        if (!uuid.test(data?.challenge_id) || !Number.isInteger(data.retry_after) || data.retry_after <= 0) {
          throw new Error("短信回执无法确认");
        }
        challenge = { ...input, challenge_id: data.challenge_id };
        countdown(data.retry_after, label);
        const localPhone = phone.slice(3);
        showToast("验证码已发送至 " + localPhone.slice(0, 3) + "****" + localPhone.slice(-4));
      } catch (error) {
        if (error.code === "CONSENT_OUTDATED") legalRequest = undefined;
        sendButton.disabled = false;
        showToast(error.message || "短信服务暂不可用");
      }
    },
    async submit() {
      if (submitButton.disabled) return;
      const phone = phoneNumber();
      clearFieldError("code");
      if (!phone || !agreed()) return;
      const otp = field("login-code").value.trim();
      if (!/^\d{6}$/.test(otp)) {
        setFieldError("code", "请输入收到的 6 位数字验证码");
        return;
      }
      if (!challenge || challenge.phone !== phone) {
        setFieldError("code", "请先为当前手机号获取验证码");
        return;
      }
      submitButton.disabled = true;
      try {
        const { data } = await window.cdqApi.request("/auth/phone/verify", {
          method: "POST", body: { ...challenge, otp }, token: "",
        });
        if (data?.user?.channel !== "web" || typeof data.access_token !== "string") {
          throw new Error("登录回执无法确认");
        }
        window.cdqApi.setSession(data.access_token, data.refresh_token || "");
        if (window.cdqApi.getToken() !== data.access_token) throw new Error("无法在当前浏览器保存登录状态");
        showToast("登录成功，正在进入...");
        setTimeout(() => window.location.assign("/workspace/"), 600);
      } catch (error) {
        if (error.code === "CONSENT_OUTDATED") {
          legalRequest = undefined;
          challenge = undefined;
        }
        submitButton.disabled = false;
        setFieldError("code", error.message || "登录服务暂不可用");
      }
    },
    stopWechatQr() {
      qrActive = false;
      stopQrTimers();
    },
    async startWechatQr(forceRefresh) {
      if (!agreed()) return;
      qrActive = true;
      if (qrSession && !forceRefresh && Date.parse(qrSession.expires_at) > Date.now() + 5000) {
        setQrUi("ready", undefined, qrSession.qr_image_data_url);
        stopQrTimers();
        startQrCountdown(qrSession.expires_at);
        qrPollTimer = setTimeout(pollQrOnce, qrSession.poll_interval_ms || 2000);
        return;
      }
      if (qrCreating) return;
      qrCreating = true;
      stopQrTimers();
      qrSession = null;
      setQrUi("loading", "正在生成小程序码...");
      const countdownEl = field("wechat-qr-countdown");
      if (countdownEl) countdownEl.textContent = "";
      try {
        const { data: legalDocuments } = await legal();
        const { data } = await window.cdqApi.request("/auth/wechat-qr/create", {
          method: "POST",
          token: "",
          body: {
            installation_id: installation(),
            consent: {
              terms: legalDocuments.terms.id,
              privacy: legalDocuments.privacy.id,
              agreed: true,
            },
          },
        });
        if (!qrActive) return;
        qrSession = data;
        setQrUi("ready", undefined, data.qr_image_data_url);
        startQrCountdown(data.expires_at);
        qrPollTimer = setTimeout(pollQrOnce, data.poll_interval_ms || 2000);
      } catch (error) {
        if (error.code === "CONSENT_OUTDATED") legalRequest = undefined;
        setQrUi("error", error.message || "小程序码生成失败，请点击下方重试");
      } finally {
        qrCreating = false;
      }
    },
    async startSocialLogin(providerId) {
      if (!agreed()) return;
      try {
        const { data: legalDocuments } = await legal();
        const params = new URLSearchParams({
          installation_id: installation(),
          terms: legalDocuments.terms.id,
          privacy: legalDocuments.privacy.id,
          next: "/workspace/",
        });
        window.location.assign(
          window.cdqApi.baseUrl + "/auth/social/" + encodeURIComponent(providerId) + "/start?" + params.toString(),
        );
      } catch (error) {
        showToast(error.message || "无法发起第三方授权");
      }
    },
    async loadSocialProviders() {
      try {
        const { data } = await window.cdqApi.request("/auth/social/providers", {
          method: "GET",
          token: "",
        });
        if (data) renderSocialButtons(data);
      } catch {
        // Keep default WeChat QR entry if provider list endpoint is temporarily unreachable
      }
    },
  };

  void handleOAuthReturn();
  void redirectIfAuthenticated();
  void window.cdqWebLogin.loadSocialProviders();
})();
