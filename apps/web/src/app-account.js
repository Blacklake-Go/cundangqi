(function () {
  const C = window.cdqCore;
  const api = window.cdqApi;

  const accountState = {
    profileTab: "info",
  };

  function avatarSourceText(profile) {
    if (!profile || !profile.avatar_url) return "未设置";
    return C.AVATAR_SOURCE_LABELS[profile.avatar_source] || "三方登录授权";
  }

  async function renderRemindersPage(container) {
    container.innerHTML = `<div class="loading-box">正在加载提醒中心...</div>`;
    const rerender = () => renderRemindersPage(container);
    try {
      const res = await api.reminders();
      const d = res.data;
      const items = d.items || [];
      const settings = d.settings || { schedule: true, todo: true, collection: true, settlement: true };
      window.cdqSchedule.syncBadges({ unread: d.unread || 0 });

      const kindNames = {
        schedule: "档期提醒",
        todo: "待办提醒",
        followup: "跟进提醒",
        collection: "收款提醒",
        settlement: "结算提醒",
      };
      const rows = items
        .map(
          (it) =>
            `<li class="reminder-item"><div>` +
            `<strong>${C.escapeHtml(it.title)}</strong>` +
            `<div class="row-sub">${C.escapeHtml(kindNames[it.kind] || it.kind)} · ${C.escapeHtml(C.formatDateTimeParts(it.due_at).label)}</div>` +
            (it.location ? `<div class="row-sub">地点：${C.escapeHtml(it.location)}</div>` : "") +
            (it.amount ? `<div class="row-sub">金额：${C.escapeHtml(C.formatMoney(it.amount, it.currency || C.getCurrency()))}</div>` : "") +
            `</div><div class="inline-actions">${it.read ? C.pill("已读", "") : C.pill("未读", "blue")}${
              it.read
                ? ""
                : `<button type="button" class="table-action" data-rem-read="${C.escapeHtml(it.id)}">标为已读</button>`
            }</div></li>`,
        )
        .join("");

      if (!container.isConnected) return;
      container.innerHTML =
        `<div class="reminders-layout">` +
        `<div class="card stack">` +
        `<div class="card-head"><h3>站内提醒（${d.unread || 0} 条未读）</h3>` +
        `<button type="button" class="btn sm secondary" id="rem-read-all" ${(d.unread || 0) === 0 ? "disabled" : ""}>全部标为已读</button></div>` +
        (rows ? `<ul class="reminder-list">${rows}</ul>` : `<div class="empty">暂无提醒消息</div>`) +
        `</div>` +
        `<div class="card stack">` +
        `<div class="card-head"><h3>提醒开关设置</h3></div>` +
        `<div>` +
        [
          ["schedule", "档期开始提醒", "已定档/待确认档期临近时触发站内提醒"],
          ["todo", "待办截止提醒", "设置提醒时间的待办临近截止时通知"],
          ["collection", "收款与跟进提醒", "商务跟进和应收款项到达节点时提醒"],
          ["settlement", "结算到期提醒", "档期结算截止日前自动提醒核对尾款"],
        ]
          .map(
            ([k, title, sub]) =>
              `<div class="switch-row">` +
              `<div><b>${title}</b><div class="row-sub">${sub}</div></div>` +
              `<input type="checkbox" aria-label="${title}" data-rem-set="${k}" ${settings[k] ? "checked" : ""}>` +
              `</div>`,
          )
          .join("") +
        `</div>` +
        `<button type="button" class="btn primary" id="rem-save-settings">保存提醒设置</button>` +
        `</div></div>`;

      if (C.$("#rem-read-all")) {
        C.$("#rem-read-all").onclick = async () => {
          try {
            await api.readAllReminders();
            C.toast("已全部标为已读");
            rerender();
          } catch (err) {
            C.toast((err && err.message) || "操作失败");
          }
        };
      }
      C.$$("[data-rem-read]", container).forEach((btn) => {
        btn.onclick = async () => {
          try {
            await api.readReminder(btn.dataset.remRead);
            rerender();
          } catch (err) {
            C.toast((err && err.message) || "操作失败");
          }
        };
      });
      if (C.$("#rem-save-settings")) {
        C.$("#rem-save-settings").onclick = async () => {
          const body = {
            schedule: Boolean(C.$('[data-rem-set="schedule"]').checked),
            todo: Boolean(C.$('[data-rem-set="todo"]').checked),
            collection: Boolean(C.$('[data-rem-set="collection"]').checked),
            settlement: Boolean(C.$('[data-rem-set="settlement"]').checked),
          };
          try {
            await api.saveReminderSettings(body);
            C.toast("提醒设置已同步");
            rerender();
          } catch (err) {
            C.toast((err && err.message) || "保存失败");
          }
        };
      }
    } catch (err) {
      if (!container.isConnected) return;
      container.innerHTML = C.errorBox(err, "rem-retry");
      if (C.$("#rem-retry")) C.$("#rem-retry").onclick = rerender;
    }
  }

  function parseMeasure(raw) {
    const v = String(raw || "").trim();
    if (!v) return null;
    if (!/^(?:[1-9]\d{0,2})(?:\.\d{1,2})?$/.test(v)) return undefined;
    return v;
  }

  async function renderProfilePage(container, initialTab) {
    if (initialTab) accountState.profileTab = initialTab;
    container.innerHTML = `<div class="loading-box">正在加载个人中心...</div>`;
    const rerender = () => renderProfilePage(container);

    const tabsHtml =
      `<div class="subtabs">` +
      [
        ["info", "专业资料与头像"],
        ["preferences", "默认偏好"],
        ["identities", "账号与登录方式"],
        ["privacy", "隐私与个人数据导出"],
      ]
        .map(
          ([k, l]) =>
            `<button type="button" class="subtab ${accountState.profileTab === k ? "active" : ""}" data-prof-tab="${k}">${l}</button>`,
        )
        .join("") +
      `</div>`;

    try {
      let bodyHtml = "";
      let afterWire = null;

      if (accountState.profileTab === "info") {
        const res = await api.profileDetails();
        const profile = res.data;
        if (window.cdqApplyWorkspaceProfile) {
          window.cdqApplyWorkspaceProfile(
            profile,
            window.cdqCurrentUser && window.cdqCurrentUser.channel_account_code,
          );
        }
        const fullName = profile.full_name || profile.nickname || "";
        const stageName = profile.stage_name || "";
        const initial = Array.from(fullName || stageName || "档")[0] || "档";
        const avatarHtml = C.isSafeAvatarSrc(profile.avatar_url)
          ? `<img src="${C.escapeHtml(profile.avatar_url)}" alt="用户头像" referrerpolicy="no-referrer" style="width:100%;height:100%;object-fit:cover;border-radius:9999px;display:block;">`
          : C.escapeHtml(initial);
        const roles = Array.isArray(profile.roles) ? profile.roles : [];
        const contact = profile.contact || { phone: "", email: "" };
        const body = profile.body || {
          height: null,
          weight: null,
          shoe: null,
          bust: null,
          waist: null,
          hips: null,
          clothing: null,
          styling: "",
          skills: "",
        };

        bodyHtml =
          `<div class="grid profile-grid">` +
          `<div class="card profile-card">` +
          `<div class="profile-big" id="profile-avatar-preview">${avatarHtml}</div>` +
          `<h3>${C.escapeHtml(fullName || stageName || "未设置姓名")}</h3>` +
          `<p>头像来源：${C.escapeHtml(avatarSourceText(profile))}</p>` +
          `<p>已验证手机：${C.escapeHtml(profile.phone_masked || "未绑定")}</p>` +
          `<input type="file" id="profile-avatar-input" accept="image/png,image/jpeg,image/webp" hidden>` +
          `<button type="button" class="btn secondary" id="profile-avatar-btn" style="margin-top:8px">更换头像</button>` +
          `</div>` +
          `<form id="remote-profile-form" class="card stack">` +
          `<div class="card-head"><h3>基本与专业资料</h3><button type="submit" class="btn primary" id="profile-save-btn">保存资料</button></div>` +
          `<div class="form-grid">` +
          `<div class="field"><label for="pf-full-name">姓名</label><input id="pf-full-name" name="full_name" maxlength="80" placeholder="请输入姓名" value="${C.escapeHtml(fullName)}"></div>` +
          `<div class="field"><label for="pf-stage-name">艺名 / 昵称</label><input id="pf-stage-name" name="stage_name" maxlength="100" placeholder="请输入艺名或昵称" value="${C.escapeHtml(stageName)}"></div>` +
          `<div class="field"><label for="pf-phone">商务联系电话</label><input id="pf-phone" name="contact_phone" maxlength="40" value="${C.escapeHtml(contact.phone || "")}" placeholder="对外合作电话"></div>` +
          `<div class="field"><label for="pf-email">商务联系邮箱</label><input id="pf-email" name="contact_email" type="email" maxlength="254" value="${C.escapeHtml(contact.email || "")}" placeholder="name@example.com"></div>` +
          `<div class="field"><label for="pf-currency">常用币种</label><select id="pf-currency" name="currency">${Object.entries(C.CURRENCY_LABELS)
            .map(([k, v]) => `<option value="${k}" ${profile.currency === k ? "selected" : ""}>${v}</option>`)
            .join("")}</select></div>` +
          `<div class="field"><label for="pf-tz">工作时区</label><select id="pf-tz" name="timezone">` +
          `<option value="Asia/Shanghai" ${profile.timezone === "Asia/Shanghai" ? "selected" : ""}>中国标准时间 (Asia/Shanghai)</option>` +
          `<option value="Asia/Tokyo" ${profile.timezone === "Asia/Tokyo" ? "selected" : ""}>日本标准时间 (Asia/Tokyo)</option>` +
          `<option value="UTC" ${profile.timezone === "UTC" ? "selected" : ""}>协调世界时 (UTC)</option>` +
          `</select></div>` +
          `<div class="field full"><label>职业角色（多选）</label><div class="tag-list">${Object.entries(C.ROLE_NAMES)
            .map(
              ([k, label]) =>
                `<label class="role-check"><input type="checkbox" name="roles" value="${k}" ${roles.includes(k) ? "checked" : ""}>${label}</label>`,
            )
            .join("")}</div></div>` +
          `</div>` +
          `<div class="card-head" style="margin-top:8px"><h3>形象与特长参数（可选）</h3></div>` +
          `<div class="form-grid">` +
          `<div class="field"><label>身高 (cm)</label><input name="b_height" value="${C.escapeHtml(body.height || "")}" placeholder="例如：168"></div>` +
          `<div class="field"><label>体重 (kg)</label><input name="b_weight" value="${C.escapeHtml(body.weight || "")}" placeholder="例如：48"></div>` +
          `<div class="field"><label>鞋码</label><input name="b_shoe" value="${C.escapeHtml(body.shoe || "")}" placeholder="例如：37"></div>` +
          `<div class="field"><label>服装尺码</label><select name="b_clothing"><option value="">未填写</option>${["XS", "S", "M", "L"]
            .map((sz) => `<option value="${sz}" ${body.clothing === sz ? "selected" : ""}>${sz}</option>`)
            .join("")}</select></div>` +
          `<div class="field"><label>胸围 / 腰围 / 臀围 (cm)</label><div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px"><input name="b_bust" value="${C.escapeHtml(body.bust || "")}" placeholder="胸"><input name="b_waist" value="${C.escapeHtml(body.waist || "")}" placeholder="腰"><input name="b_hips" value="${C.escapeHtml(body.hips || "")}" placeholder="臀"></div></div>` +
          `<div class="field"><label>造型风格</label><input name="b_styling" maxlength="500" value="${C.escapeHtml(body.styling || "")}" placeholder="例如：轻奢 / 商务 / 复古"></div>` +
          `<div class="field full"><label>特长与技能</label><textarea name="b_skills" maxlength="500" placeholder="例如：双语主持、美妆带货、才艺展示">${C.escapeHtml(body.skills || "")}</textarea></div>` +
          `</div>` +
          `<p class="row-sub" style="margin:0">资料实时写入统一用户数据库，并在 App、小程序、Web 端同步生效。</p>` +
          `</form></div>`;

        afterWire = () => {
          const avatarBtn = C.$("#profile-avatar-btn");
          const avatarInput = C.$("#profile-avatar-input");
          if (avatarBtn && avatarInput) {
            avatarBtn.onclick = () => avatarInput.click();
            avatarInput.onchange = async (e) => {
              const file = e.target.files && e.target.files[0];
              if (!file) return;
              avatarBtn.disabled = true;
              avatarBtn.textContent = "上传中...";
              try {
                const dataUrl = await C.compressAvatarFile(file);
                const updated = await api.updateProfile({
                  avatar_url: dataUrl,
                  avatar_source: "user_upload",
                });
                if (updated && updated.data && window.cdqApplyWorkspaceProfile) {
                  window.cdqApplyWorkspaceProfile(
                    updated.data,
                    window.cdqCurrentUser && window.cdqCurrentUser.channel_account_code,
                  );
                }
                C.toast("头像已更新");
                rerender();
              } catch (err) {
                C.toast((err && err.message) || "头像更新失败");
                avatarBtn.disabled = false;
                avatarBtn.textContent = "更换头像";
              } finally {
                e.target.value = "";
              }
            };
          }
          const form = C.$("#remote-profile-form");
          if (form) {
            form.onsubmit = async (e) => {
              e.preventDefault();
              const saveBtn = C.$("#profile-save-btn");
              const full_name = (C.$("#pf-full-name").value || "").trim() || null;
              const stage_name = (C.$("#pf-stage-name").value || "").trim() || null;
              const currency = C.$("#pf-currency").value;
              const timezone = C.$("#pf-tz").value;
              const selectedRoles = C.$$('input[name="roles"]:checked', form).map((i) => i.value);
              const contactObj = {
                phone: (C.$("#pf-phone").value || "").trim(),
                email: (C.$("#pf-email").value || "").trim(),
              };
              const bFields = {
                height: parseMeasure(form.querySelector('[name="b_height"]').value),
                weight: parseMeasure(form.querySelector('[name="b_weight"]').value),
                shoe: parseMeasure(form.querySelector('[name="b_shoe"]').value),
                bust: parseMeasure(form.querySelector('[name="b_bust"]').value),
                waist: parseMeasure(form.querySelector('[name="b_waist"]').value),
                hips: parseMeasure(form.querySelector('[name="b_hips"]').value),
              };
              if (Object.values(bFields).some((v) => v === undefined)) {
                C.toast("身材/鞋码数值格式不正确（需为正数，最多两位小数）");
                return;
              }
              const clothing = form.querySelector('[name="b_clothing"]').value || null;
              const styling = (form.querySelector('[name="b_styling"]').value || "").trim();
              const skills = (form.querySelector('[name="b_skills"]').value || "").trim();
              const hasBody =
                Object.values(bFields).some((v) => v !== null) ||
                Boolean(clothing) ||
                Boolean(styling) ||
                Boolean(skills);
              const payload = {
                full_name,
                stage_name,
                currency,
                timezone,
                roles: selectedRoles,
                contact: contactObj,
                body: hasBody ? Object.assign({}, bFields, { clothing, styling, skills }) : null,
              };
              saveBtn.disabled = true;
              saveBtn.textContent = "保存中...";
              try {
                const updated = await api.updateProfile(payload);
                if (updated && updated.data && window.cdqApplyWorkspaceProfile) {
                  window.cdqApplyWorkspaceProfile(
                    updated.data,
                    window.cdqCurrentUser && window.cdqCurrentUser.channel_account_code,
                  );
                }
                C.toast("专业资料已保存");
                rerender();
              } catch (err) {
                C.toast((err && err.message) || "资料保存失败");
                saveBtn.disabled = false;
                saveBtn.textContent = "保存资料";
              }
            };
          }
        };
      } else if (accountState.profileTab === "preferences") {
        const res = await api.preferences();
        const p = res.data;
        window.cdqState.preferences = p;
        bodyHtml =
          `<form id="pref-form" class="card stack" style="max-width:720px">` +
          `<div class="card-head"><h3>默认工作偏好</h3><button type="submit" class="btn primary" id="pref-save-btn">保存偏好</button></div>` +
          `<div class="form-grid">` +
          `<div class="field"><label>默认币种</label><select name="currency">${Object.entries(C.CURRENCY_LABELS)
            .map(([k, v]) => `<option value="${k}" ${p.currency === k ? "selected" : ""}>${v}</option>`)
            .join("")}</select></div>` +
          `<div class="field"><label>默认时区</label><select name="timezone">` +
          `<option value="Asia/Shanghai" ${p.timezone === "Asia/Shanghai" ? "selected" : ""}>Asia/Shanghai (UTC+8)</option>` +
          `<option value="Asia/Tokyo" ${p.timezone === "Asia/Tokyo" ? "selected" : ""}>Asia/Tokyo (UTC+9)</option>` +
          `<option value="UTC" ${p.timezone === "UTC" ? "selected" : ""}>UTC</option>` +
          `</select></div>` +
          `<div class="field"><label>周视图起始日</label><select name="week_start">` +
          `<option value="1" ${p.week_start === 1 ? "selected" : ""}>周一作为每周第一天</option>` +
          `<option value="0" ${p.week_start === 0 ? "selected" : ""}>周日作为每周第一天</option>` +
          `</select></div>` +
          `<div class="field"><label>新建档期默认状态</label><select name="schedule_status">` +
          `<option value="pending" ${p.schedule_status === "pending" ? "selected" : ""}>待确认</option>` +
          `<option value="confirmed" ${p.schedule_status === "confirmed" ? "selected" : ""}>已定档</option>` +
          `<option value="available" ${p.schedule_status === "available" ? "selected" : ""}>可约状态</option>` +
          `</select></div>` +
          `<div class="field"><label>日期显示格式</label><select name="date_display">` +
          `<option value="YYYY-MM-DD" ${p.date_display === "YYYY-MM-DD" ? "selected" : ""}>YYYY-MM-DD</option>` +
          `<option value="MM月DD日" ${p.date_display === "MM月DD日" ? "selected" : ""}>MM月DD日</option>` +
          `<option value="YYYY/MM/DD" ${p.date_display === "YYYY/MM/DD" ? "selected" : ""}>YYYY/MM/DD</option>` +
          `</select></div>` +
          `</div></form>`;
        afterWire = () => {
          C.$("#pref-form").onsubmit = async (e) => {
            e.preventDefault();
            const f = e.target;
            const body = {
              currency: f.currency.value,
              timezone: f.timezone.value,
              week_start: Number(f.week_start.value) === 0 ? 0 : 1,
              schedule_status: f.schedule_status.value,
              date_display: f.date_display.value,
            };
            try {
              const saved = await api.savePreferences(body);
              window.cdqState.preferences = saved.data;
              C.toast("偏好设置已同步至全端");
              rerender();
            } catch (err) {
              C.toast((err && err.message) || "保存偏好失败");
            }
          };
        };
      } else if (accountState.profileTab === "identities") {
        const res = await api.identities();
        const list = res.data || [];
        const rows = list
          .map(
            (id) =>
              `<tr><td><strong>${C.escapeHtml(C.PROVIDER_NAMES[id.provider] || id.provider)}</strong></td>` +
              `<td>${C.escapeHtml(id.identifier || "已授权绑定")}</td>` +
              `<td>${C.escapeHtml(C.formatDateTimeParts(id.verified_at).label)}</td>` +
              `<td>${C.pill("已验证", "green")}</td></tr>`,
          )
          .join("");
        bodyHtml =
          `<div class="card stack">` +
          `<div class="card-head"><h3>已验证登录方式与统一账户</h3><span class="row-sub">账号标识：${C.escapeHtml((window.cdqCurrentUser && window.cdqCurrentUser.channel_account_code) || "—")}</span></div>` +
          `<div class="alert-banner info"><span>您在 Web、iOS/Android App 与微信小程序使用同一统一用户 ID，档期、客户与账单数据实时互通。</span></div>` +
          C.tableHtml(["登录渠道", "绑定标识", "验证时间", "状态"], rows, "暂无已绑定登录方式") +
          `</div>`;
      } else {
        const res = await api.privacyRequests();
        const list = res.data || [];
        const rows = list
          .map((r) => {
            const isExport = r.kind === "export";
            const actions = [];
            if (isExport && r.status === "approved") {
              actions.push(
                `<button type="button" class="btn sm primary" data-priv-dl="${C.escapeHtml(r.id)}">↓ 授权并下载 ZIP</button>`,
              );
            }
            if (r.status === "pending" || (!isExport && r.status === "approved")) {
              actions.push(
                `<button type="button" class="btn sm secondary" data-priv-cancel="${C.escapeHtml(r.id)}">撤回申请</button>`,
              );
            }
            return (
              `<tr>` +
              `<td><strong>${isExport ? "个人全量数据包导出（ZIP）" : "账号注销与匿名化"}</strong></td>` +
              `<td>${C.statusPill(C.PRIVACY_STATUS, r.status)}</td>` +
              `<td>${C.escapeHtml(C.formatDateTimeParts(r.created_at).label)}</td>` +
              `<td class="inline-actions">${actions.join("") || "—"}</td></tr>`
            );
          })
          .join("");

        bodyHtml =
          `<div class="stack">` +
          `<div class="two-col">` +
          `<div class="card stack">` +
          `<div class="card-head"><h3>个人数据导出包（ZIP）</h3></div>` +
          `<p class="row-sub" style="margin:0;line-height:1.6">申请导出个人资料、渠道绑定、登录会话与全部档期明细（打包为 JSON + CSV 的 ZIP 压缩包）。审核通过后可在此页面获取一次性下载授权并领取文件。日常财务对账建议直接使用「账单导出」即时导出 Excel/CSV。</p>` +
          `<div class="inline-actions">` +
          `<button type="button" class="btn primary" id="priv-req-export">提交个人数据包导出申请</button>` +
          `<button type="button" class="btn secondary" id="priv-go-bill-export">前往即时账单导出 →</button>` +
          `</div></div>` +
          `<div class="card stack">` +
          `<div class="card-head"><h3>账号注销申请</h3></div>` +
          `<p class="row-sub" style="margin:0;line-height:1.6">提交注销申请后将进入审核与 15 天冷静期。在冷静期结束自动匿名化前，您随时可以在下方列表一键撤回注销申请。</p>` +
          `<div><button type="button" class="btn danger" id="priv-req-deletion">申请注销账号</button></div>` +
          `</div></div>` +
          `<div class="card">` +
          `<div class="card-head"><h3>我的隐私与数据申请记录</h3></div>` +
          C.tableHtml(["申请类型", "当前状态", "提交时间", "操作"], rows, "暂无隐私或数据导出申请记录") +
          `</div></div>`;

        afterWire = () => {
          if (C.$("#priv-go-bill-export")) {
            C.$("#priv-go-bill-export").onclick = () => window.cdqApp.nav("export");
          }
          if (C.$("#priv-req-export")) {
            C.$("#priv-req-export").onclick = async () => {
              try {
                await api.createPrivacyRequest("export");
                C.toast("已提交个人数据包导出申请");
                rerender();
              } catch (err) {
                C.toast((err && err.message) || "提交申请失败");
              }
            };
          }
          if (C.$("#priv-req-deletion")) {
            C.$("#priv-req-deletion").onclick = async () => {
              if (!confirm("确认提交账号注销申请吗？审核通过后设有 15 天冷静期，期间可随时撤回。")) {
                return;
              }
              try {
                await api.createPrivacyRequest("deletion");
                C.toast("已提交账号注销申请");
                rerender();
              } catch (err) {
                C.toast((err && err.message) || "提交注销申请失败");
              }
            };
          }
          C.$$("[data-priv-cancel]", container).forEach((btn) => {
            btn.onclick = async () => {
              try {
                await api.cancelPrivacyRequest(btn.dataset.privCancel);
                C.toast("申请已撤回");
                rerender();
              } catch (err) {
                C.toast((err && err.message) || "撤回失败");
              }
            };
          });
          C.$$("[data-priv-dl]", container).forEach((btn) => {
            btn.onclick = async () => {
              const id = btn.dataset.privDl;
              btn.disabled = true;
              try {
                const grantRes = await api.grantPersonalExport(id);
                const token = grantRes.data && grantRes.data.token;
                if (!token) throw new Error("未能获取单次下载授权");
                const dl = await api.downloadPersonalExport(id, token);
                C.toast(`已下载 ${dl.filename}`);
                rerender();
              } catch (err) {
                C.toast((err && err.message) || "下载个人数据包失败");
                btn.disabled = false;
              }
            };
          });
        };
      }

      if (!container.isConnected) return;
      container.innerHTML = tabsHtml + bodyHtml;
      C.$$("[data-prof-tab]", container).forEach((btn) => {
        btn.onclick = () => {
          accountState.profileTab = btn.dataset.profTab;
          rerender();
        };
      });
      if (afterWire) afterWire();
    } catch (err) {
      if (!container.isConnected) return;
      container.innerHTML = tabsHtml + C.errorBox(err, "prof-retry");
      C.$$("[data-prof-tab]", container).forEach((btn) => {
        btn.onclick = () => {
          accountState.profileTab = btn.dataset.profTab;
          rerender();
        };
      });
      if (C.$("#prof-retry")) C.$("#prof-retry").onclick = rerender;
    }
  }

  window.cdqAccount = {
    renderRemindersPage,
    renderProfilePage,
  };
})();
