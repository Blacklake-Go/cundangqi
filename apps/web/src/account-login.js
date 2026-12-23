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
  let smsStatus = null;
  let qrSession = null;
  let qrPollTimer = null;
  let qrCountdownTimer = null;
  let qrActive = false;
  let qrCreating = false;
  const QQ_SDK_URL = "https://res.connect.qq.com/jssdk/index.js";
  let qqSdkPromise = null;
  let qqLoginInstance = null;
  let qqSdkFlow = 0;
  let qqLoadTimer = null;
  let qqLoginTrigger = null;

  function phoneNumber() {
    clearFieldError("phone");
    const raw = phoneInput.value.trim().replace(/[\s-]/g, "");
    const normalized = raw.startsWith("+8860") ? "+886" + raw.slice(5) : raw;
    const e164 = normalized.startsWith("+") ? normalized : "+86" + normalized;
    const regions = Array.isArray(smsStatus?.regions) && smsStatus.regions.length ? smsStatus.regions : null;
    const domesticOnly = Boolean(regions && regions.length === 1 && regions[0] === "+86");
    if (domesticOnly && !/^\+861[3-9]\d{9}$/.test(e164)) {
      setFieldError("phone", "当前仅支持中国大陆 11 位手机号");
      return null;
    }
    if (
      !/^\+(?:861[3-9]\d{9}|85[23]\d{8}|8869\d{8}|1[2-9]\d{9})$/.test(e164) ||
      raw === phoneInput.defaultValue.trim()
    ) {
      setFieldError("phone", "请输入有效的手机号（支持大陆 11 位或含国际区号）");
      return null;
    }
    if (regions && !regions.some((prefix) => e164.startsWith(prefix))) {
      setFieldError("phone", "当前暂未开通该地区短信验证码登录");
      return null;
    }
    return e164;
  }

  function maskPhone(phone) {
    return phone.startsWith("+86") && phone.length === 14
      ? phone.slice(3, 6) + "****" + phone.slice(-4)
      : "****" + phone.slice(-4);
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

  function qqModalOpen() {
    const modal = field("qq-login-modal");
    return Boolean(modal && !modal.classList.contains("hidden"));
  }

  function setQqLoading(visible, text) {
    const loading = field("qq-login-loading");
    const loadingText = field("qq-login-loading-text");
    if (!loading) return;
    loading.classList.toggle("hidden", !visible);
    loading.classList.toggle("flex", visible);
    if (visible && text && loadingText) loadingText.textContent = text;
  }

  function setQqError(message) {
    const error = field("qq-login-error");
    const errorText = field("qq-login-error-text");
    if (!error) return;
    if (message) {
      if (errorText) errorText.textContent = message;
      error.classList.remove("hidden");
      error.classList.add("flex");
      setQqLoading(false);
    } else {
      error.classList.add("hidden");
      error.classList.remove("flex");
    }
  }

  function stopQqSdk() {
    if (qqLoadTimer) {
      clearTimeout(qqLoadTimer);
      qqLoadTimer = null;
    }
    if (qqLoginInstance) {
      try {
        qqLoginInstance.destroy();
      } catch {
        // Ignore cleanup errors from an already destroyed SDK instance.
      }
      qqLoginInstance = null;
    }
    const widget = field("qq-login-widget");
    if (widget) widget.replaceChildren();
  }

  function loadQqSdk() {
    if (window.QQLogin) return Promise.resolve(window.QQLogin);
    if (qqSdkPromise) return qqSdkPromise;
    qqSdkPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = QQ_SDK_URL;
      script.async = true;
      script.defer = true;
      script.dataset.qqLoginSdk = "1";
      script.onload = () => {
        if (window.QQLogin) resolve(window.QQLogin);
        else reject(new Error("QQ 登录组件未就绪"));
      };
      script.onerror = () => {
        script.remove();
        reject(new Error("QQ 登录组件加载失败"));
      };
      document.head.appendChild(script);
    }).catch((error) => {
      qqSdkPromise = null;
      throw error;
    });
    return qqSdkPromise;
  }

  function qqSdkLanguage() {
    const lang = (document.documentElement.lang || "zh-CN").toLowerCase();
    if (lang.startsWith("zh-tw")) return "zh_TW";
    if (lang.startsWith("zh")) return "zh_CN";
    return "en_US";
  }

  function mountQqSdk(QQLogin, session, flow) {
    const widget = field("qq-login-widget");
    if (!widget) throw new Error("QQ 登录容器不可用");
    let revealed = false;
    const reveal = () => {
      if (flow !== qqSdkFlow || !qqModalOpen()) return;
      if (qqLoadTimer) {
        clearTimeout(qqLoadTimer);
        qqLoadTimer = null;
      }
      revealed = true;
      setQqError(null);
      qqLoginInstance?.show();
      setQqLoading(false);
    };
    qqLoginInstance = QQLogin.init({
      appid: session.appid,
      redirect_uri: session.redirect_uri,
      element: widget,
      state: session.state,
      scope:
        Array.isArray(session.scope) && session.scope.length
          ? session.scope
          : ["get_user_info"],
      response_type: "code",
      redirect_type: "parent",
      lang: qqSdkLanguage(),
      color_theme: "light",
      onMessage(event, payload) {
        if (flow !== qqSdkFlow) return;
        if (event === "app:page_loaded" || event === "app:page_ready") {
          reveal();
        } else if (event === "app:page_error") {
          const reason = payload && payload.reason;
          setQqError(
            reason === "invalid_config"
              ? "QQ 登录配置无效，请刷新页面重试"
              : reason === "qr_load_failed"
                ? "QQ 登录二维码加载失败，请重试"
                : "QQ 登录组件异常，请重试",
          );
        } else if (event === "login:success") {
          if (qqLoadTimer) {
            clearTimeout(qqLoadTimer);
            qqLoadTimer = null;
          }
          setQqError(null);
          setQqLoading(true, "登录成功，正在返回存档期…");
        }
      },
    });
    qqLoadTimer = setTimeout(() => {
      if (flow !== qqSdkFlow || revealed || !qqModalOpen()) return;
      setQqError("QQ 登录加载超时，请重试");
    }, 15000);
  }

  async function startQqSdk() {
    const flow = ++qqSdkFlow;
    stopQqSdk();
    setQqError(null);
    setQqLoading(true, "正在加载 QQ 登录…");
    try {
      const { data: legalDocuments } = await legal();
      const [QQLogin, response] = await Promise.all([
        loadQqSdk(),
        window.cdqApi.request("/auth/social/qq/sdk-session", {
          method: "POST",
          token: "",
          body: {
            installation_id: installation(),
            terms: legalDocuments.terms.id,
            privacy: legalDocuments.privacy.id,
            next: "/workspace/",
          },
        }),
      ]);
      if (flow !== qqSdkFlow || !qqModalOpen()) return;
      const session = response && response.data;
      if (
        !session ||
        session.provider !== "qq" ||
        !session.appid ||
        !session.redirect_uri ||
        !session.state
      ) {
        throw new Error("QQ 登录会话无法确认");
      }
      mountQqSdk(QQLogin, session, flow);
    } catch (error) {
      if (flow !== qqSdkFlow || !qqModalOpen()) return;
      if (error.code === "CONSENT_OUTDATED") legalRequest = undefined;
      setQqError(error.message || "QQ 登录加载失败，请重试");
    }
  }

  function openQqSdkLogin() {
    if (!agreed()) return;
    if (window.matchMedia && window.matchMedia("(max-width: 640px)").matches) {
      void redirectSocialLogin("qq");
      return;
    }
    const modal = field("qq-login-modal");
    if (!modal) {
      void redirectSocialLogin("qq");
      return;
    }
    qqLoginTrigger = document.activeElement;
    modal.classList.remove("hidden");
    modal.classList.add("flex");
    document.body.style.overflow = "hidden";
    const closeButton = modal.querySelector('button[aria-label="关闭"]');
    if (closeButton) closeButton.focus();
    void startQqSdk();
  }

  function closeQqSdkLogin() {
    const modal = field("qq-login-modal");
    if (!modal || modal.classList.contains("hidden")) return;
    qqSdkFlow += 1;
    stopQqSdk();
    setQqError(null);
    modal.classList.add("hidden");
    modal.classList.remove("flex");
    document.body.style.overflow = "";
    if (qqLoginTrigger && typeof qqLoginTrigger.focus === "function") {
      qqLoginTrigger.focus();
    }
    qqLoginTrigger = null;
  }

  function retryQqSdkLogin() {
    if (!qqModalOpen()) {
      openQqSdkLogin();
      return;
    }
    void startQqSdk();
  }

  function fallbackQqSdkLogin() {
    if (!agreed()) return;
    closeQqSdkLogin();
    void redirectSocialLogin("qq");
  }

  function setQrUi(state, text, imageUrl) {
    const img = field("wechat-qr-img");
    const placeholder = field("wechat-qr-placeholder");
    const placeholderText = field("wechat-qr-placeholder-text");
    const overlay = field("wechat-qr-overlay");
    const overlayIcon = field("wechat-qr-overlay-icon");
    const overlayText = field("wechat-qr-overlay-text");
    const status = field("wechat-qr-status");
    const countdownEl = field("wechat-qr-countdown");
    if (!img || !placeholder || !overlay || !status) return;

    if (state === "loading") {
      img.hidden = true;
      placeholder.hidden = false;
      overlay.hidden = true;
      if (placeholderText) placeholderText.textContent = text || "加载中…";
      status.textContent = "";
      if (countdownEl) countdownEl.textContent = "";
    } else if (state === "ready") {
      if (imageUrl) img.src = imageUrl;
      img.hidden = false;
      placeholder.hidden = true;
      overlay.hidden = true;
      status.textContent = text || "在「存档期」小程序中确认登录";
    } else if (state === "scanned") {
      img.hidden = false;
      placeholder.hidden = true;
      overlay.hidden = false;
      if (overlayIcon) {
        overlayIcon.textContent = "smartphone";
        overlayIcon.className = "material-symbols-outlined text-[36px] text-success";
      }
      if (overlayText) overlayText.textContent = "请在手机上确认";
      status.textContent = "已扫码";
    } else if (state === "authenticated") {
      img.hidden = false;
      placeholder.hidden = true;
      overlay.hidden = false;
      if (overlayIcon) {
        overlayIcon.textContent = "verified";
        overlayIcon.className = "material-symbols-outlined text-[36px] text-success";
      }
      if (overlayText) overlayText.textContent = "登录成功";
      status.textContent = "正在进入工作台…";
      if (countdownEl) countdownEl.textContent = "";
    } else if (state === "cancelled") {
      img.hidden = false;
      placeholder.hidden = true;
      overlay.hidden = false;
      if (overlayIcon) {
        overlayIcon.textContent = "cancel";
        overlayIcon.className = "material-symbols-outlined text-[36px] text-warning";
      }
      if (overlayText) overlayText.textContent = "已取消登录";
      status.textContent = text || "点击刷新重新获取二维码";
      if (countdownEl) countdownEl.textContent = "";
    } else if (state === "expired" || state === "error") {
      const expired = state === "expired";
      img.hidden = !expired;
      placeholder.hidden = expired;
      overlay.hidden = !expired;
      if (!expired && placeholderText) {
        placeholderText.textContent = text || "加载失败";
      }
      if (expired) {
        if (overlayIcon) {
          overlayIcon.textContent = "schedule";
          overlayIcon.className = "material-symbols-outlined text-[36px] text-warning";
        }
        if (overlayText) overlayText.textContent = "二维码已过期";
      }
      status.textContent = text || (expired ? "点击刷新重新获取" : "点击刷新重试");
      if (countdownEl) countdownEl.textContent = "";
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
      el.textContent = remaining > 0 ? mm + ":" + ss + " 后失效" : "";
      if (remaining <= 0) {
        qrActive = false;
        qrSession = null;
        stopQrTimers();
        setQrUi("expired");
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
        qrActive = false;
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
        qrActive = false;
        qrSession = null;
        setQrUi("cancelled");
        return;
      }
      if (data.status === "expired") {
        stopQrTimers();
        qrActive = false;
        qrSession = null;
        setQrUi("expired");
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
        qrActive = false;
        qrSession = null;
        setQrUi("expired");
        return;
      }
      qrPollTimer = setTimeout(pollQrOnce, 3000);
    }
  }

  function providerSvg(id) {
    const map = {
      wechat:
        '<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="#07C160" aria-hidden="true"><path d="M8.691 2.188C3.891 2.188 0 5.476 0 9.53c0 2.212 1.17 4.203 3.002 5.55a.59.59 0 0 1 .213.665l-.39 1.48c-.019.07-.048.141-.048.213 0 .163.13.295.29.295a.326.326 0 0 0 .167-.054l1.903-1.114a.864.864 0 0 1 .717-.098 10.16 10.16 0 0 0 2.837.403c.276 0 .543-.027.811-.05-.857-2.578.157-4.972 1.932-6.446 1.703-1.415 3.882-1.98 5.853-1.838-.576-3.583-4.196-6.348-8.596-6.348zM5.785 5.991c.642 0 1.162.529 1.162 1.18a1.17 1.17 0 0 1-1.162 1.178A1.17 1.17 0 0 1 4.623 7.17c0-.651.52-1.18 1.162-1.18zm5.813 0c.642 0 1.162.529 1.162 1.18a1.17 1.17 0 0 1-1.162 1.178 1.17 1.17 0 0 1-1.162-1.178c0-.651.52-1.18 1.162-1.18zm5.34 2.867c-1.797-.052-3.746.512-5.28 1.786-1.72 1.428-2.687 3.72-1.78 6.22.942 2.453 3.666 4.229 6.884 4.229.826 0 1.622-.12 2.361-.336a.722.722 0 0 1 .598.082l1.584.926a.272.272 0 0 0 .14.047c.134 0 .24-.111.24-.247 0-.06-.023-.12-.038-.177l-.327-1.233a.582.582 0 0 1-.023-.156.49.49 0 0 1 .201-.398C23.024 18.48 24 16.82 24 14.98c0-3.21-2.931-5.837-6.656-6.088V8.89c-.135-.01-.27-.027-.407-.03zm-2.53 3.274c.535 0 .969.44.969.982a.976.976 0 0 1-.969.983.976.976 0 0 1-.969-.983c0-.542.434-.982.97-.982zm4.844 0c.535 0 .969.44.969.982a.976.976 0 0 1-.969.983.976.976 0 0 1-.969-.983c0-.542.434-.982.969-.982z"/></svg>',
      qq: '<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="#111827" aria-hidden="true"><path d="M21.395 15.035a40 40 0 0 0-.803-2.264l-1.079-2.695c.001-.032.014-.562.014-.836C19.526 4.632 17.351 0 12 0S4.474 4.632 4.474 9.241c0 .274.013.804.014.836l-1.08 2.695a39 39 0 0 0-.802 2.264c-1.021 3.283-.69 4.643-.438 4.673.54.065 2.103-2.472 2.103-2.472 0 1.469.756 3.387 2.394 4.771-.612.188-1.363.479-1.845.835-.434.32-.379.646-.301.778.343.578 5.883.369 7.482.189 1.6.18 7.14.389 7.483-.189.078-.132.132-.458-.301-.778-.483-.356-1.233-.646-1.846-.836 1.637-1.384 2.393-3.302 2.393-4.771 0 0 1.563 2.537 2.103 2.472.251-.03.581-1.39-.438-4.673"/></svg>',
      douyin:
        '<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true"><path fill="#25F4EE" transform="translate(-.6 -.2)" d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z"/><path fill="#FE2C55" transform="translate(.6 .2)" d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z"/><path fill="#111827" d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z"/></svg>',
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
    const providers = data.providers || [];
    const requested = new Map([["qq", "QQ 登录"], ["douyin", "抖音登录"]]);
    for (const [id, name] of requested) {
      const provider = providers.find((entry) => entry.id === id);
      items.push({ ...provider, id, name, kind: "oauth", disabled: !provider });
    }
    for (const provider of providers) {
      if (!requested.has(provider.id) && provider.id !== "wechat" && provider.id !== "wechat_miniprogram") {
        items.push({ ...provider, kind: "oauth" });
      }
    }
    if (providers.some((entry) => entry.id === "qq")) {
      void loadQqSdk().catch(() => undefined);
    }
    section.classList.remove("hidden");
    container.replaceChildren();
    for (const item of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.disabled = Boolean(item.disabled);
      btn.className =
        "h-10 min-w-0 px-gutter-sm rounded-btn bg-surface-container hover:bg-[#E8EAF2] text-on-surface font-label text-label-sm inline-flex items-center justify-center gap-1.5 transition-colors duration-state-change disabled:cursor-not-allowed disabled:opacity-60";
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
      if (item.disabled) {
        const status = document.createElement("span");
        status.className = "text-xs text-on-surface-variant";
        status.textContent = "暂未开放";
        btn.append(status);
      }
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

  async function redirectSocialLogin(providerId) {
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
        window.cdqApi.baseUrl +
          "/auth/social/" +
          encodeURIComponent(providerId) +
          "/start?" +
          params.toString(),
      );
    } catch (error) {
      showToast(error.message || "无法发起第三方授权");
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

  field("agree-terms")?.addEventListener("change", () => {
    if (!agreed()) {
      window.cdqWebLogin?.stopWechatQr();
      return;
    }
    if (!field("panel-wechat").classList.contains("hidden") && !qrActive) {
      void window.cdqWebLogin?.startWechatQr();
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
      if (smsStatus && !smsStatus.enabled) {
        setFieldError("phone", "短信登录暂未在后台启用，请使用其他方式登录");
        return;
      }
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
        showToast("验证码已发送至 " + maskPhone(phone));
      } catch (error) {
        if (error.code === "CONSENT_OUTDATED") legalRequest = undefined;
        sendButton.disabled = false;
        showToast(error.message || "短信服务暂不可用");
      }
    },
    async submit() {
      if (submitButton.disabled) return;
      if (smsStatus && !smsStatus.enabled) {
        setFieldError("code", "短信登录暂未在后台启用，请使用其他方式登录");
        return;
      }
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
      setQrUi("loading");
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
        setQrUi("error", error.message);
      } finally {
        qrCreating = false;
      }
    },
    async startSocialLogin(providerId) {
      if (providerId === "qq") {
        openQqSdkLogin();
        return;
      }
      await redirectSocialLogin(providerId);
    },
    closeQqLogin: closeQqSdkLogin,
    retryQqLogin: retryQqSdkLogin,
    fallbackQqLogin: fallbackQqSdkLogin,
    async loadSocialProviders() {
      renderSocialButtons({ wechatQrEnabled: true });
      try {
        const { data } = await window.cdqApi.request("/auth/social/providers", {
          method: "GET",
          token: "",
        });
        if (data) renderSocialButtons(data);
      } catch {
        // Leave the requested channels disabled until their availability is known.
      }
    },
    async loadSmsStatus() {
      try {
        const { data } = await window.cdqApi.request("/auth/phone/status", {
          method: "GET",
          token: "",
        });
        if (data && typeof data.enabled === "boolean") {
          smsStatus = {
            enabled: data.enabled,
            regions: Array.isArray(data.regions) ? data.regions : [],
          };
          if (!data.enabled) {
            sendButton.disabled = true;
            submitButton.disabled = true;
            setFieldError("phone", "短信登录暂未在后台启用，请使用微信或 QQ 登录");
          } else {
            sendButton.disabled = false;
            submitButton.disabled = false;
            clearFieldError("phone");
            if (smsStatus.regions.length === 1 && smsStatus.regions[0] === "+86" && phoneInput) {
              phoneInput.placeholder = "请输入 11 位大陆手机号";
            }
          }
        }
      } catch {
        // Keep default controls if status probe is temporarily unreachable.
      }
    },
  };

  void handleOAuthReturn();
  void redirectIfAuthenticated();
  void window.cdqWebLogin.loadSocialProviders();
  void window.cdqWebLogin.loadSmsStatus();
})();
