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
        window.cdqApi.setToken(data.access_token);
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
  };
})();
