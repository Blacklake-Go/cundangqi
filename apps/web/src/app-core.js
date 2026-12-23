(function () {
  const $ = (s, root) => (root || document).querySelector(s);
  const $$ = (s, root) => Array.from((root || document).querySelectorAll(s));

  const CURRENCY_SYMBOL = { CNY: "¥", USD: "$", HKD: "HK$" };
  const CURRENCY_LABELS = { CNY: "人民币 (CNY)", USD: "美元 (USD)", HKD: "港币 (HKD)" };
  const SCHEDULE_STATUS = {
    confirmed: { label: "已定档", cls: "green" },
    pending: { label: "待确认", cls: "yellow" },
    completed: { label: "已完成", cls: "blue" },
    cancelled: { label: "已取消", cls: "red" },
  };
  const SETTLEMENT_STATUS = {
    unpriced: { label: "未报价", cls: "" },
    unpaid: { label: "待收款", cls: "yellow" },
    partial: { label: "部分已收", cls: "blue" },
    overdue: { label: "已逾期", cls: "red" },
    paid: { label: "已结清", cls: "green" },
    cancelled: { label: "已取消", cls: "red" },
  };
  const PAYMENT_STAGE = {
    deposit: "定金",
    installment: "分期款",
    final: "尾款",
    other: "其他收款",
  };
  const PAYMENT_METHOD = {
    bank: "银行转账",
    wechat: "微信",
    alipay: "支付宝",
    platform: "平台结算",
    credit_card: "信用卡",
    agency: "机构/经纪结算",
  };
  const INCOME_METHODS = ["bank", "wechat", "alipay", "agency"];
  const EXPENSE_METHODS = ["bank", "wechat", "alipay", "credit_card"];
  const COLLECT_METHODS = ["bank", "wechat", "alipay", "platform"];
  const DEFAULT_INCOME_CATEGORIES = [
    "尾款结算",
    "合作定金",
    "通告全款",
    "直播坑位/佣金",
    "肖像/版权费",
  ];
  const DEFAULT_EXPENSE_CATEGORIES = [
    "交通差旅",
    "妆造服装",
    "设备器材",
    "助理/团队分成",
    "商务招待",
  ];
  const SCHEDULE_CATEGORIES = [
    "直播专场",
    "影视拍摄",
    "商业活动",
    "平面拍摄",
    "主持演出",
    "短视频合作",
    "其他合作",
  ];
  const PRICING_MODES = {
    per_event: "按场计价",
    daily: "按天计价",
    hourly: "按小时计价",
  };
  const TODO_CATEGORY = { notice: "通告", work: "工作", life: "生活" };
  const TODO_PRIORITY = {
    high: { label: "高", cls: "red" },
    medium: { label: "中", cls: "yellow" },
    normal: { label: "普通", cls: "" },
  };
  const FOLLOWUP_STAGE = {
    initial_contact: { label: "初次接触", cls: "" },
    negotiating: { label: "沟通报价中", cls: "blue" },
    deposit_pending: { label: "待付定金", cls: "yellow" },
    converted: { label: "已转档期", cls: "green" },
  };
  const FOLLOWUP_METHOD = {
    created: "创建线索",
    wechat: "微信沟通",
    phone: "电话沟通",
    offline: "线下见面",
  };
  const DIFF_REASON = {
    tax: "税费扣缴",
    commission: "佣金 / 抽成",
    overtime: "超时 / 增项",
    instalment: "分期结算",
  };
  const RECON_STATUS = {
    pending: { label: "待确认", cls: "yellow" },
    diff: { label: "存在待核差额", cls: "red" },
    settled: { label: "已结清", cls: "green" },
  };
  const ROLE_NAMES = {
    streamer: "主播",
    host: "主持",
    actor: "演员 / 艺人",
    model: "平面模特",
    creator: "自媒体",
  };
  const TIMEZONE_OFFSETS = {
    "Asia/Shanghai": "+08:00",
    "Asia/Tokyo": "+09:00",
    UTC: "Z",
  };
  const PROVIDER_NAMES = {
    phone: "手机号",
    wechat: "微信",
    apple: "Apple ID",
    google: "Google",
    qq: "QQ",
    x: "X",
    douyin: "抖音",
    bilibili: "哔哩哔哩",
    tiktok: "TikTok",
  };
  const PRIVACY_STATUS = {
    pending: { label: "审核处理中", cls: "yellow" },
    approved: { label: "已批准", cls: "green" },
    rejected: { label: "已驳回", cls: "red" },
    cancelled: { label: "已撤回", cls: "" },
    completed: { label: "已完成", cls: "blue" },
  };
  const AVATAR_SOURCE_LABELS = {
    user_upload: "个人上传",
    third_party_wechat: "三方登录授权（微信）",
    third_party_google: "三方登录授权（Google）",
    third_party_apple: "三方登录授权（Apple）",
    third_party_qq: "三方登录授权（QQ）",
    third_party_x: "三方登录授权（X）",
    third_party_douyin: "三方登录授权（抖音）",
    third_party_bilibili: "三方登录授权（哔哩哔哩）",
    third_party_tiktok: "三方登录授权（TikTok）",
  };

  function escapeHtml(value) {
    if (value == null || value === "") return "";
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getTimezone() {
    const pref = window.cdqState && window.cdqState.preferences;
    const prof = window.cdqRemoteProfile;
    const tz = (pref && pref.timezone) || (prof && prof.timezone) || "Asia/Shanghai";
    return TIMEZONE_OFFSETS[tz] ? tz : "Asia/Shanghai";
  }

  function getCurrency() {
    const pref = window.cdqState && window.cdqState.preferences;
    const prof = window.cdqRemoteProfile;
    const cur = (pref && pref.currency) || (prof && prof.currency) || "CNY";
    return CURRENCY_SYMBOL[cur] ? cur : "CNY";
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function todayCivilDate() {
    const tz = getTimezone();
    try {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(new Date());
      const y = parts.find((p) => p.type === "year").value;
      const m = parts.find((p) => p.type === "month").value;
      const d = parts.find((p) => p.type === "day").value;
      return `${y}-${m}-${d}`;
    } catch {
      const now = new Date();
      return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
    }
  }

  function monthRange(ym) {
    const [yStr, mStr] = (ym || todayCivilDate().slice(0, 7)).split("-");
    const y = Number(yStr);
    const m = Number(mStr);
    const lastDay = new Date(y, m, 0).getDate();
    return {
      month: `${yStr}-${mStr}`,
      from: `${yStr}-${mStr}-01`,
      to: `${yStr}-${mStr}-${pad2(lastDay)}`,
    };
  }

  function shiftMonth(ym, delta) {
    const [y, m] = ym.split("-").map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
  }

  function shiftDate(dateStr, deltaDays) {
    const [y, m, d] = dateStr.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
    return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
  }

  function toOffsetIso(dateStr, timeStr) {
    const tz = getTimezone();
    const offset = TIMEZONE_OFFSETS[tz] || "+08:00";
    const t = (timeStr || "00:00").length === 5 ? timeStr + ":00" : timeStr || "00:00:00";
    return `${dateStr}T${t}${offset}`;
  }

  function formatDateTimeParts(isoStr) {
    if (!isoStr) return { date: "", time: "", label: "—" };
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return { date: "", time: "", label: String(isoStr) };
    const tz = getTimezone();
    try {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).formatToParts(d);
      const get = (t) => (parts.find((p) => p.type === t) || {}).value || "00";
      const date = `${get("year")}-${get("month")}-${get("day")}`;
      const hour = get("hour") === "24" ? "00" : get("hour");
      const time = `${hour}:${get("minute")}`;
      return { date, time, label: `${date} ${time}` };
    } catch {
      const date = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
      const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
      return { date, time, label: `${date} ${time}` };
    }
  }

  function formatMoney(amountStr, currency) {
    if (amountStr == null || amountStr === "") return "—";
    const sym = CURRENCY_SYMBOL[currency || getCurrency()] || "¥";
    const s = String(amountStr).trim();
    const neg = s.startsWith("-");
    const raw = neg ? s.slice(1) : s;
    const [intPart, decPart] = raw.split(".");
    const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    const dec = (decPart || "00").padEnd(2, "0").slice(0, 2);
    return `${neg ? "-" : ""}${sym}${formattedInt}.${dec}`;
  }

  function normalizeMoneyInput(val) {
    const trimmed = String(val == null ? "" : val).trim();
    if (!trimmed) return "";
    if (!/^(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/.test(trimmed)) return null;
    return trimmed;
  }

  function pill(label, cls) {
    return `<span class="pill ${escapeHtml(cls || "")}">${escapeHtml(label)}</span>`;
  }

  function statusPill(map, key) {
    const item = map[key] || { label: key || "—", cls: "" };
    return pill(item.label, item.cls);
  }

  function statCard(label, value, foot, icon) {
    return `<div class="card"><div class="stat-top"><span>${escapeHtml(label)}</span><span class="stat-icon">${escapeHtml(icon || "")}</span></div><div class="stat-value">${escapeHtml(value)}</div><div class="stat-foot">${escapeHtml(foot || "")}</div></div>`;
  }

  function tableHtml(headers, rowsHtml, emptyText) {
    const body =
      rowsHtml && rowsHtml.trim()
        ? rowsHtml
        : `<tr><td colspan="${headers.length}"><div class="empty">${escapeHtml(emptyText || "暂无数据")}</div></td></tr>`;
    return `<div class="table-wrap"><table><thead><tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>`;
  }

  let toastTimer = null;
  function toast(text) {
    const el = $("#toast");
    if (!el) return;
    el.textContent = text;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }

  function errorBox(err, retryId) {
    const msg = (err && err.message) || "加载失败，请稍后重试";
    const reqId = err && err.requestId ? `（请求追踪：${escapeHtml(err.requestId)}）` : "";
    return `<div class="alert-banner danger"><span>${escapeHtml(msg)}${reqId}</span>${
      retryId ? `<button class="btn sm secondary" type="button" id="${escapeHtml(retryId)}">重试</button>` : ""
    }</div>`;
  }

  function openModal(opts) {
    const backdrop = $("#modal-backdrop");
    const titleEl = $("#modal-title");
    const kickerEl = $("#modal-kicker");
    const bodyEl = $("#modal-body");
    const footerEl = $("#modal-footer");
    const saveBtn = $("#modal-save");
    const cancelBtn = $("#modal-cancel");
    if (!backdrop) return;
    kickerEl.textContent = opts.kicker || "操作";
    titleEl.textContent = opts.title || "";
    bodyEl.innerHTML = opts.html || "";
    if (opts.hideFooter) {
      footerEl.style.display = "none";
    } else {
      footerEl.style.display = "flex";
      saveBtn.style.display = opts.hideSave ? "none" : "";
      saveBtn.textContent = opts.saveText || "保存";
      saveBtn.disabled = false;
      cancelBtn.textContent = opts.cancelText || "取消";
    }
    backdrop.hidden = false;
    saveBtn.onclick = async () => {
      if (!opts.onSave) {
        closeModal();
        return;
      }
      saveBtn.disabled = true;
      const prevText = saveBtn.textContent;
      saveBtn.textContent = "提交中...";
      try {
        const result = await opts.onSave(bodyEl);
        if (result !== false) closeModal();
      } catch (err) {
        toast((err && err.message) || "操作失败");
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = prevText;
      }
    };
    if (typeof opts.onOpen === "function") {
      opts.onOpen(bodyEl);
    }
    setTimeout(() => {
      const first = bodyEl.querySelector("input:not([type=hidden]):not([readonly]), select, textarea");
      if (first) first.focus();
    }, 30);
  }

  function closeModal() {
    const backdrop = $("#modal-backdrop");
    if (backdrop) backdrop.hidden = true;
  }

  function isSafeAvatarSrc(url) {
    return (
      typeof url === "string" &&
      (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(url) ||
        /^https:\/\/\S+$/.test(url))
    );
  }

  function compressAvatarFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("读取图片失败"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("仅支持 PNG、JPEG 或 WebP 图片"));
        img.onload = () => {
          const size = 256;
          const canvas = document.createElement("canvas");
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext("2d");
          if (!ctx) return reject(new Error("浏览器不支持图片处理"));
          const side = Math.min(img.width, img.height);
          const sx = (img.width - side) / 2;
          const sy = (img.height - side) / 2;
          ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
          for (const quality of [0.85, 0.72, 0.58, 0.45]) {
            const dataUrl = canvas.toDataURL("image/jpeg", quality);
            if (dataUrl.length <= 85000) return resolve(dataUrl);
          }
          reject(new Error("头像体积过大，请换一张更小的图片"));
        };
        img.src = String(reader.result || "");
      };
      reader.readAsDataURL(file);
    });
  }

  window.cdqState = {
    page: "overview",
    preferences: null,
    categories: null,
    schedulesCache: null,
    clientsCache: [],
    exportHistory: [],
    unreadReminders: 0,
  };

  window.cdqCore = {
    $,
    $$,
    CURRENCY_SYMBOL,
    CURRENCY_LABELS,
    SCHEDULE_STATUS,
    SETTLEMENT_STATUS,
    PAYMENT_STAGE,
    PAYMENT_METHOD,
    INCOME_METHODS,
    EXPENSE_METHODS,
    COLLECT_METHODS,
    DEFAULT_INCOME_CATEGORIES,
    DEFAULT_EXPENSE_CATEGORIES,
    SCHEDULE_CATEGORIES,
    PRICING_MODES,
    TODO_CATEGORY,
    TODO_PRIORITY,
    FOLLOWUP_STAGE,
    FOLLOWUP_METHOD,
    DIFF_REASON,
    RECON_STATUS,
    ROLE_NAMES,
    TIMEZONE_OFFSETS,
    PROVIDER_NAMES,
    PRIVACY_STATUS,
    AVATAR_SOURCE_LABELS,
    escapeHtml,
    getTimezone,
    getCurrency,
    todayCivilDate,
    monthRange,
    shiftMonth,
    shiftDate,
    toOffsetIso,
    formatDateTimeParts,
    formatMoney,
    normalizeMoneyInput,
    pill,
    statusPill,
    statCard,
    tableHtml,
    toast,
    errorBox,
    openModal,
    closeModal,
    isSafeAvatarSrc,
    compressAvatarFile,
  };
})();
