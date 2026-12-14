const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const today=new Date(); const iso=d=>{const x=new Date(d);return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`};
const money=n=>'¥'+Number(n||0).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
const seed={
 schedules:[
 {id:1,title:'品牌春季新品直播',type:'直播',client:'星河传媒',date:iso(new Date(today.getFullYear(),today.getMonth(),today.getDate()+1)),start:'14:00',end:'16:00',place:'上海 · 徐汇',fee:8500,status:'已定档',note:'品牌新品专场'},
 {id:2,title:'都市轻喜剧拍摄',type:'影视拍摄',client:'光影制作',date:iso(new Date(today.getFullYear(),today.getMonth(),today.getDate()+2)),start:'09:00',end:'18:00',place:'上海 · 松江',fee:12000,status:'待确认',note:''},
 {id:3,title:'美妆品牌短视频',type:'短视频',client:'初见品牌',date:iso(new Date(today.getFullYear(),today.getMonth(),today.getDate()+4)),start:'10:00',end:'12:00',place:'杭州',fee:5000,status:'已定档',note:''}],
 todos:[{id:1,title:'确认星河传媒直播脚本',due:iso(today),priority:'高',done:false},{id:2,title:'向光影制作发送档期报价',due:iso(new Date(today.getTime()+86400000)),priority:'中',done:false},{id:3,title:'整理上周拍摄发票',due:iso(new Date(today.getTime()+86400000*2)),priority:'低',done:true}],
 clients:[{id:1,name:'星河传媒',contact:'陈女士',phone:'138****2801',type:'品牌方',count:4,amount:28600},{id:2,name:'光影制作',contact:'王先生',phone:'139****5120',type:'制作公司',count:2,amount:18000},{id:3,name:'初见品牌',contact:'刘女士',phone:'136****0912',type:'品牌方',count:3,amount:15200}],
 followups:[{id:1,title:'夏季新品推广合作',client:'星河传媒',contact:'陈女士',stage:'报价中',next:iso(new Date(today.getTime()+86400000)),amount:15000},{id:2,title:'短剧角色邀约',client:'光影制作',contact:'王先生',stage:'待回复',next:iso(new Date(today.getTime()+2*86400000)),amount:20000}],
 transactions:[{id:1,type:'收入',title:'品牌直播合作尾款',client:'星河传媒',date:iso(today),amount:8500,category:'商务合作'},{id:2,type:'支出',title:'妆造及交通费用',client:'',date:iso(today),amount:680,category:'工作支出'},{id:3,type:'收入',title:'短视频合作定金',client:'初见品牌',date:iso(new Date(today.getTime()-86400000*3)),amount:2500,category:'商务合作'}],
 profile:{name:'林小姐',role:'主播 / 演员',city:'上海',phone:'138****2801',email:'lin@example.com',bio:'专注品牌直播、短视频与影视表演。'}
};
const storageKey = window.cdqWorkspaceStorageKey || 'cundangqi-web-data';
let data;try{data=JSON.parse(localStorage.getItem(storageKey))||seed}catch{data=seed}
const persist=()=>localStorage.setItem(storageKey,JSON.stringify(data));
let page='overview',calMonth=new Date(today.getFullYear(),today.getMonth(),1),modalKind='';
const pageNames={overview:'工作概览',schedules:'档期管理',calendar:'日历视图',todos:'待办事项',followups:'商务跟进',clients:'客户与合作方',finance:'财务记账',profile:'个人资料'};
function toast(t){const el=$('#toast');el.textContent=t;el.classList.add('show');setTimeout(()=>el.classList.remove('show'),2200)}
function nav(p){page=p;$$('.nav-item').forEach(b=>b.classList.toggle('active',b.dataset.page===p));$('#crumb-current').textContent=pageNames[p];$('#page-title').textContent=pageNames[p];$('#page-subtitle').textContent=({overview:'把每一次合作安排得井井有条。',schedules:'集中管理合作档期，快速录入并及时发现时间冲突。',calendar:'按月查看档期、待办与重要安排。',todos:'跟进每一项工作，让重要事项不再遗漏。',followups:'记录商务线索与沟通进展，把意向转化为正式合作。',clients:'维护合作方资料，查看合作历史。',finance:'清晰掌握收入、支出与待收款。',profile:'维护你的公开资料与职业信息。'})[p];render()}
function stat(label,value,foot,icon){return `<div class="card"><div class="stat-top"><span>${label}</span><span class="stat-icon">${icon}</span></div><div class="stat-value">${value}</div><div class="stat-foot">${foot}</div></div>`}
function table(headers,rows){return `<div class="table-wrap"><table><thead><tr>${headers.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows||''}</tbody></table></div>`}
function pill(s){let c=({'已定档':'green','待确认':'yellow','已取消':'red','已完成':'green','待回复':'yellow','报价中':'blue','已签约':'green','高':'red','中':'yellow','低':''})[s]||'';return `<span class="pill ${c}">${s}</span>`}
function scheduleRows(items){return items.map(s=>`<div class="schedule-row"><div class="time">${s.start}<br><span style="color:#A0A6B6">${s.end}</span></div><div class="timeline ${s.status==='待确认'?'orange':''}"></div><div><div class="row-title">${s.title}</div><div class="row-sub">${s.client} · ${s.place||'地点待定'}</div></div>${pill(s.status)}</div>`).join('')}
function renderOverview(){let monthIncome=data.transactions.filter(t=>t.type==='收入'&&t.date.slice(0,7)===iso(today).slice(0,7)).reduce((a,b)=>a+b.amount,0),pending=data.schedules.filter(s=>s.status==='待确认').length;let upcoming=[...data.schedules].sort((a,b)=>(a.date+a.start).localeCompare(b.date+b.start)).slice(0,4);return `<div class="grid stats">${stat('本月合作档期',data.schedules.filter(s=>s.date.slice(0,7)===iso(today).slice(0,7)).length,'较上月持续更新','▣')}${stat('待确认档期',pending,'需要及时跟进','◷')}${stat('本月已收款',money(monthIncome),'<span class="positive">按已登记收入统计</span>','￥')}${stat('待办事项',data.todos.filter(t=>!t.done).length,'尚未完成','☷')}</div><div class="grid overview-grid"><div class="card"><div class="card-head"><h3>近期档期</h3><button class="text-link" data-go="schedules">查看全部 →</button></div>${upcoming.length?scheduleRows(upcoming):'<div class="empty">暂无档期</div>'}</div><div class="card"><div class="card-head"><h3>待办提醒</h3><button class="text-link" data-go="todos">全部待办 →</button></div>${data.todos.filter(t=>!t.done).slice(0,5).map(t=>`<div class="todo-item"><button class="check" data-check="${t.id}"></button><div><div class="todo-text">${t.title}</div><div class="todo-meta">截止 ${t.due} · ${pill(t.priority)}</div></div></div>`).join('')||'<div class="empty">当前没有待办事项</div>'}</div></div><div class="grid split"><div class="card"><div class="card-head"><h3>商务动态</h3><button class="text-link" data-go="followups">查看跟进 →</button></div>${data.followups.slice(0,3).map(f=>`<div class="mini-stat"><span>${f.title} · ${f.client}</span>${pill(f.stage)}</div>`).join('')}</div><div class="card"><div class="card-head"><h3>本月收支概览</h3><button class="text-link" data-go="finance">财务明细 →</button></div><div class="mini-stat"><span>收入</span><strong class="positive">${money(monthIncome)}</strong></div><div class="mini-stat"><span>支出</span><strong>${money(data.transactions.filter(t=>t.type==='支出'&&t.date.slice(0,7)===iso(today).slice(0,7)).reduce((a,b)=>a+b.amount,0))}</strong></div></div></div>`}
function renderSchedules(){let rows=data.schedules.map(s=>`<tr><td><strong>${s.title}</strong><div class="row-sub">${s.type}</div></td><td>${s.client}</td><td>${s.date}<div class="row-sub">${s.start}–${s.end}</div></td><td>${s.place||'—'}</td><td class="amount">${money(s.fee)}</td><td>${pill(s.status)}</td><td><button class="table-action" data-edit-schedule="${s.id}">编辑</button></td></tr>`).join('');return `<div class="toolbar"><input class="search" id="table-search" placeholder="搜索档期名称、客户"><select class="select" id="status-filter"><option value="">全部状态</option><option>已定档</option><option>待确认</option><option>已取消</option></select><span style="margin-left:auto;color:var(--muted);font-size:11px">共 ${data.schedules.length} 条档期</span><button class="btn primary" data-add="schedule">＋ 新建档期</button></div><div id="schedule-table">${table(['档期 / 类型','客户','日期 / 时间','地点','合作报价','状态','操作'],rows)}</div>`}
function renderTodos(){return `<div class="toolbar"><button class="btn primary" data-add="todo">＋ 新建待办</button><span style="color:var(--muted);font-size:11px">${data.todos.filter(t=>!t.done).length} 项待完成</span></div><div class="card">${data.todos.map(t=>`<div class="todo-item"><button class="check ${t.done?'done':''}" data-check="${t.id}">${t.done?'✓':''}</button><div style="flex:1"><div class="todo-text" style="${t.done?'text-decoration:line-through;color:#A0A6B6':''}">${t.title}</div><div class="todo-meta">截止 ${t.due} · 优先级 ${pill(t.priority)}</div></div><button class="table-action" data-delete-todo="${t.id}">删除</button></div>`).join('')||'<div class="empty">暂无待办事项</div>'}</div>`}
function renderClients(){return `<div class="toolbar"><input class="search" id="client-search" placeholder="搜索客户名称或联系人"><button class="btn primary" data-add="client">＋ 添加客户</button></div><div id="client-table">${table(['客户名称','客户类型','联系人','联系电话','合作次数','累计合作金额','操作'],data.clients.map(c=>`<tr><td><strong>${c.name}</strong></td><td>${c.type}</td><td>${c.contact}</td><td>${c.phone}</td><td>${c.count}</td><td class="amount">${money(c.amount)}</td><td><button class="table-action" data-edit-client="${c.id}">编辑</button></td></tr>`).join(''))}</div>`}
function renderFollowups(){return `<div class="toolbar"><input class="search" id="follow-search" placeholder="搜索商务线索"><button class="btn primary" data-add="followup">＋ 新增商务跟进</button></div>${table(['合作项目','客户','联系人','预计金额','当前阶段','下次跟进','操作'],data.followups.map(f=>`<tr><td><strong>${f.title}</strong></td><td>${f.client}</td><td>${f.contact}</td><td class="amount">${money(f.amount)}</td><td>${pill(f.stage)}</td><td>${f.next}</td><td><button class="table-action" data-convert="${f.id}">转为档期</button></td></tr>`).join(''))}`}
function renderFinance(){let inc=data.transactions.filter(t=>t.type==='收入').reduce((a,b)=>a+b.amount,0),out=data.transactions.filter(t=>t.type==='支出').reduce((a,b)=>a+b.amount,0);return `<div class="grid stats">${stat('累计收入',money(inc),'已登记收入流水','↗')}${stat('累计支出',money(out),'已登记支出流水','↘')}${stat('净收支',money(inc-out),'收入减去支出','￥')}${stat('流水笔数',data.transactions.length,'全部已登记流水','▤')}</div><div class="toolbar"><button class="btn primary" data-add="income">＋ 记一笔收入</button><button class="btn secondary" data-add="expense">＋ 记录支出</button></div>${table(['收支项目','类型','关联客户','日期','分类','金额'],data.transactions.slice().sort((a,b)=>b.date.localeCompare(a.date)).map(t=>`<tr><td><strong>${t.title}</strong></td><td>${pill(t.type)}</td><td>${t.client||'—'}</td><td>${t.date}</td><td>${t.category}</td><td class="amount ${t.type==='收入'?'in':'out'}">${t.type==='收入'?'+':'−'}${money(t.amount)}</td></tr>`).join(''))}<p class="row-sub" style="margin:12px 2px">提示：此处收入为手动登记流水；合作报价、应收金额与实际到账必须分别管理，不能将报价视为实收。</p>`}
function renderCalendar(){let y=calMonth.getFullYear(),m=calMonth.getMonth(),first=new Date(y,m,1),offset=first.getDay(),days=new Date(y,m+1,0).getDate(),prev=new Date(y,m,0).getDate(),cells=[];for(let i=0;i<42;i++){let d=i-offset+1,dt=d<1?new Date(y,m-1,prev+d):d>days?new Date(y,m+1,d-days):new Date(y,m,d),key=iso(dt),outside=d<1||d>days,items=data.schedules.filter(s=>s.date===key);cells.push(`<div class="cal-cell ${outside?'muted':''} ${key===iso(today)?'today':''}" data-date="${key}"><div class="cal-num">${dt.getDate()}</div>${items.slice(0,2).map(s=>`<div class="cal-event ${s.status==='待确认'?'green':''}">${s.start} ${s.title}</div>`).join('')}</div>`)}return `<div class="toolbar"><div class="calendar-tools"><button class="btn secondary" id="cal-prev">‹</button><span class="calendar-title">${y}年${m+1}月</span><button class="btn secondary" id="cal-next">›</button><button class="btn secondary" id="cal-today">今天</button></div><button class="btn primary" data-add="schedule" style="margin-left:auto">＋ 新建档期</button></div><div class="calendar-grid">${['日','一','二','三','四','五','六'].map(d=>`<div class="cal-day-name">周${d}</div>`).join('')}${cells.join('')}</div>`}
const AVATAR_SOURCE_LABELS = {
  user_upload: '用户主动更换',
  third_party_wechat: '三方登录授权（微信）',
  third_party_google: '三方登录授权（Google）',
  third_party_apple: '三方登录授权（Apple）',
  third_party_qq: '三方登录授权（QQ）',
  third_party_x: '三方登录授权（X）',
  third_party_douyin: '三方登录授权（抖音）',
  third_party_bilibili: '三方登录授权（哔哩哔哩）',
  third_party_tiktok: '三方登录授权（TikTok）',
};
function isSafeAvatarSrc(url) {
  return (
    typeof url === 'string' &&
    (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(url) ||
      /^https:\/\/\S+$/.test(url))
  );
}
function avatarSourceText(profile) {
  if (!profile || !profile.avatar_url) return '未设置';
  return AVATAR_SOURCE_LABELS[profile.avatar_source] || '三方登录授权';
}
function escapeHtml(value) {
  const element = document.createElement('span');
  element.textContent = value == null || value === '' ? '' : String(value);
  return element.innerHTML;
}
function compressAvatarFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('仅支持 PNG、JPEG 或 WebP 图片'));
      img.onload = () => {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('浏览器不支持图片处理'));
        const side = Math.min(img.width, img.height);
        const sx = (img.width - side) / 2;
        const sy = (img.height - side) / 2;
        ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
        for (const quality of [0.85, 0.72, 0.58, 0.45]) {
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          if (dataUrl.length <= 85000) return resolve(dataUrl);
        }
        reject(new Error('头像体积过大，请换一张更小的图片'));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}
function renderProfile() {
  const profile = window.cdqRemoteProfile;
  if (!profile) return '<div class="empty">暂时无法读取账户资料，请刷新重试。</div>';
  const fullName = profile.full_name || profile.nickname || '';
  const stageName = profile.stage_name || '';
  const initial = Array.from(fullName || stageName || '档')[0] || '档';
  const avatarHtml = isSafeAvatarSrc(profile.avatar_url)
    ? '<img src="' + escapeHtml(profile.avatar_url) + '" alt="用户头像" referrerpolicy="no-referrer" style="width:100%;height:100%;object-fit:cover;border-radius:9999px;display:block;">'
    : escapeHtml(initial);
  return (
    '<div class="grid profile-grid">' +
      '<div class="card profile-card">' +
        '<div class="profile-big" id="profile-avatar-preview">' + avatarHtml + '</div>' +
        '<h3>' + escapeHtml(fullName || stageName || '未设置姓名') + '</h3>' +
        '<p>头像来源：' + escapeHtml(avatarSourceText(profile)) + '</p>' +
        '<input type="file" id="profile-avatar-input" accept="image/png,image/jpeg,image/webp" hidden>' +
        '<button type="button" class="btn secondary" id="profile-avatar-btn" style="margin-top:8px">更换头像</button>' +
      '</div>' +
      '<div class="card">' +
        '<div class="card-head"><h3>基本资料</h3></div>' +
        '<form id="remote-profile-form" class="form-grid">' +
          '<div class="field"><label for="pf-full-name">姓名</label><input id="pf-full-name" name="full_name" maxlength="80" placeholder="请输入姓名" value="' + escapeHtml(fullName) + '"></div>' +
          '<div class="field"><label for="pf-stage-name">艺名/昵称</label><input id="pf-stage-name" name="stage_name" maxlength="100" placeholder="请输入艺名或昵称" value="' + escapeHtml(stageName) + '"></div>' +
          '<div class="field"><label>已验证手机号</label><input readonly value="' + escapeHtml(profile.phone_masked || '未绑定') + '"></div>' +
          '<div class="field"><label>头像来源</label><input readonly value="' + escapeHtml(avatarSourceText(profile)) + '"></div>' +
          '<div class="field full" style="flex-direction:row;justify-content:flex-end;gap:8px">' +
            '<button type="submit" class="btn primary" id="profile-save-btn">保存资料</button>' +
          '</div>' +
        '</form>' +
        '<p class="row-sub" style="margin-top:12px">资料将实时写入统一用户数据库，并在多端与管理后台同步生效。</p>' +
      '</div>' +
    '</div>'
  );
}
function render(){const content={overview:renderOverview,schedules:renderSchedules,todos:renderTodos,clients:renderClients,followups:renderFollowups,finance:renderFinance,calendar:renderCalendar,profile:renderProfile}[page]();$('#page-content').innerHTML=content;$('#nav-schedule-count').textContent=data.schedules.length;wirePage()}
function wirePage(){ $$('[data-go]').forEach(b=>b.onclick=()=>nav(b.dataset.go));$$('[data-add]').forEach(b=>b.onclick=()=>openModal(b.dataset.add));$$('[data-check]').forEach(b=>b.onclick=()=>{let t=data.todos.find(x=>x.id==b.dataset.check);t.done=!t.done;persist();render()});$$('[data-delete-todo]').forEach(b=>b.onclick=()=>{data.todos=data.todos.filter(x=>x.id!=b.dataset.deleteTodo);persist();render();toast('待办已删除')});$$('[data-edit-schedule]').forEach(b=>b.onclick=()=>openModal('schedule',data.schedules.find(x=>x.id==b.dataset.editSchedule)));$$('[data-edit-client]').forEach(b=>b.onclick=()=>openModal('client',data.clients.find(x=>x.id==b.dataset.editClient)));$$('[data-convert]').forEach(b=>b.onclick=()=>{let f=data.followups.find(x=>x.id==b.dataset.convert);openModal('schedule',{title:f.title,type:'商务合作',client:f.client,date:f.next,start:'09:00',end:'10:00',fee:f.amount,status:'待确认',note:'由商务跟进转入'})});$$('[data-edit-profile]').forEach(b=>b.onclick=()=>openModal('profile',data.profile));if($('#profile-avatar-btn')&&$('#profile-avatar-input')){$('#profile-avatar-btn').onclick=()=>$('#profile-avatar-input').click();$('#profile-avatar-input').onchange=async e=>{const file=e.target.files&&e.target.files[0];if(!file)return;const btn=$('#profile-avatar-btn');btn.disabled=true;btn.textContent='上传中...';try{const dataUrl=await compressAvatarFile(file);const res=await window.cdqApi.updateProfile({avatar_url:dataUrl});if(res&&res.data&&window.cdqApplyWorkspaceProfile){window.cdqApplyWorkspaceProfile(res.data,window.cdqCurrentUser&&window.cdqCurrentUser.channel_account_code)}render();toast('头像已更新')}catch(err){toast((err&&err.message)||'头像更新失败')}finally{if($('#profile-avatar-btn')){$('#profile-avatar-btn').disabled=false;$('#profile-avatar-btn').textContent='更换头像'}e.target.value=''}}}if($('#remote-profile-form')){$('#remote-profile-form').onsubmit=async e=>{e.preventDefault();const btn=$('#profile-save-btn');const fullName=($('#pf-full-name')?.value||'').trim();const stageName=($('#pf-stage-name')?.value||'').trim();btn.disabled=true;btn.textContent='保存中...';try{const res=await window.cdqApi.updateProfile({full_name:fullName||null,stage_name:stageName||null});if(res&&res.data&&window.cdqApplyWorkspaceProfile){window.cdqApplyWorkspaceProfile(res.data,window.cdqCurrentUser&&window.cdqCurrentUser.channel_account_code)}render();toast('资料已保存到账户数据库')}catch(err){toast((err&&err.message)||'资料保存失败')}finally{if($('#profile-save-btn')){$('#profile-save-btn').disabled=false;$('#profile-save-btn').textContent='保存资料'}}}}if($('#table-search')){$('#table-search').oninput=filterSchedules;$('#status-filter').onchange=filterSchedules}if($('#client-search'))$('#client-search').oninput=e=>{$$('#client-table tbody tr').forEach(r=>r.hidden=!r.innerText.toLowerCase().includes(e.target.value.toLowerCase()))};if($('#follow-search'))$('#follow-search').oninput=e=>{$$('#page-content tbody tr').forEach(r=>r.hidden=!r.innerText.toLowerCase().includes(e.target.value.toLowerCase()))};if($('#cal-prev'))$('#cal-prev').onclick=()=>{calMonth.setMonth(calMonth.getMonth()-1);render()};if($('#cal-next'))$('#cal-next').onclick=()=>{calMonth.setMonth(calMonth.getMonth()+1);render()};if($('#cal-today'))$('#cal-today').onclick=()=>{calMonth=new Date(today.getFullYear(),today.getMonth(),1);render()};$$('[data-date]').forEach(el=>el.onclick=()=>{let day=el.dataset.date,arr=data.schedules.filter(s=>s.date===day);toast(arr.length?`${day} · ${arr.map(s=>s.title).join('、')}`:`${day} 暂无档期`)})}
function filterSchedules(){let q=$('#table-search').value.toLowerCase(),s=$('#status-filter').value;let rows=data.schedules.filter(x=>(x.title+x.client).toLowerCase().includes(q)&&(!s||x.status===s)).map(x=>`<tr><td><strong>${x.title}</strong><div class="row-sub">${x.type}</div></td><td>${x.client}</td><td>${x.date}<div class="row-sub">${x.start}–${x.end}</div></td><td>${x.place||'—'}</td><td class="amount">${money(x.fee)}</td><td>${pill(x.status)}</td><td><button class="table-action" data-edit-schedule="${x.id}">编辑</button></td></tr>`).join('');$('#schedule-table').innerHTML=table(['档期 / 类型','客户','日期 / 时间','地点','合作报价','状态','操作'],rows);wirePage()}
const fields={
 schedule:[['title','档期名称','text',true],['type','合作类型','select',['直播','影视拍摄','短视频','商业活动','平面拍摄','其他']],['client','客户 / 合作方','text'],['date','合作日期','date',true],['start','开始时间','time',true],['end','结束时间','time',true],['place','合作地点','text'],['fee','合作报价（元）','number'],['status','档期状态','select',['待确认','已定档','已取消']],['note','备注','textarea']],
 todo:[['title','待办事项','text',true],['due','截止日期','date',true],['priority','优先级','select',['高','中','低']]],
 client:[['name','客户名称','text',true],['type','客户类型','select',['品牌方','制作公司','经纪公司','个人客户','其他']],['contact','联系人','text'],['phone','联系电话','text'],['count','合作次数','number'],['amount','累计合作金额（元）','number']],
 followup:[['title','合作项目','text',true],['client','客户名称','text',true],['contact','联系人','text'],['amount','预计合作金额（元）','number'],['stage','跟进阶段','select',['待联系','已联系','待回复','沟通中','报价中','已签约']],['next','下次跟进日期','date',true]],
 income:[['title','收入项目','text',true],['client','关联客户','text'],['date','到账日期','date',true],['amount','到账金额（元）','number',true],['category','收入分类','select',['商务合作','演出收入','平台收入','其他']]],
 expense:[['title','支出项目','text',true],['date','支出日期','date',true],['amount','支出金额（元）','number',true],['category','支出分类','select',['交通差旅','妆造服装','设备器材','工作支出','其他']]],
 profile:[['name','姓名','text',true],['role','职业身份','text'],['city','所在城市','text'],['phone','联系电话','text'],['email','电子邮箱','email'],['bio','个人介绍','textarea']]
};
const labels={schedule:'新建档期',todo:'新建待办',client:'添加客户',followup:'新增商务跟进',income:'登记收入',expense:'记录支出',profile:'编辑个人资料'};
function openModal(kind,record=null){modalKind=kind;$('#modal-title').textContent=record?(kind==='schedule'?'编辑档期':kind==='client'?'编辑客户':'编辑资料'):labels[kind];$('#modal-kicker').textContent='快捷录入';let spec=fields[kind],html='<div class="form-grid">';spec.forEach(([key,label,type,req])=>{let value=record?.[key]??(key==='date'||key==='due'||key==='next'?iso(today):key==='start'?'09:00':key==='end'?'10:00':key==='status'?'待确认':key==='priority'?'中':'');let control=type==='select'?`<select name="${key}">${type==='select'?req.map(v=>`<option ${value===v?'selected':''}>${v}</option>`).join(''):''}</select>`:type==='textarea'?`<textarea name="${key}">${value}</textarea>`:`<input name="${key}" type="${type}" value="${String(value).replaceAll('"','&quot;')}" ${req===true?'required':''}>`;html+=`<div class="field ${type==='textarea'?'full':''}"><label>${label}${req===true?' *':''}</label>${control}</div>`});$('#modal-body').innerHTML=html+'</div>';$('#modal-backdrop').hidden=false;$('#modal-save').onclick=()=>saveModal(record);setTimeout(()=>$('#modal-body input')?.focus(),50)}
function saveModal(record){let obj={};fields[modalKind].forEach(([k])=>{let el=$(`[name="${k}"]`);obj[k]=el.value});let required=fields[modalKind].filter(x=>x[3]===true);for(let f of required){if(!obj[f[0]]){toast(`请填写${f[1]}`);return}}if(modalKind==='schedule'&&obj.start>=obj.end){toast('结束时间必须晚于开始时间');return}if(modalKind==='schedule'){let conflict=data.schedules.find(s=>s.id!==record?.id&&s.date===obj.date&&s.status!=='已取消'&&obj.start<s.end&&s.start<obj.end);if(conflict){toast(`时间冲突：与「${conflict.title}」重叠`);return}obj.fee=Number(obj.fee||0)}if(modalKind==='todo')obj.done=false;if(modalKind==='client'){obj.count=Number(obj.count||0);obj.amount=Number(obj.amount||0)}if(modalKind==='followup')obj.amount=Number(obj.amount||0);if(modalKind==='income'||modalKind==='expense'){obj.type=modalKind==='income'?'收入':'支出';obj.amount=Number(obj.amount);obj.id=Date.now();data.transactions.push(obj)}else if(modalKind==='profile'){data.profile=obj}else{let collection=({schedule:'schedules',todo:'todos',client:'clients',followup:'followups'})[modalKind];if(record){Object.assign(record,obj)}else{obj.id=Date.now();data[collection].push(obj)}}persist();closeModal();render();toast('已保存')}
function closeModal(){$('#modal-backdrop').hidden=true}
$('#modal-close').onclick=closeModal;$('#modal-cancel').onclick=closeModal;$('#modal-backdrop').onclick=e=>{if(e.target.id==='modal-backdrop')closeModal()};
$('#nav').onclick=e=>{let b=e.target.closest('[data-page]');if(b)nav(b.dataset.page)};
$('#quick-add').onclick=()=>openModal('schedule');
$('#export-btn').onclick=()=>{let blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='存档期-Web数据备份.json';a.click();URL.revokeObjectURL(a.href);toast('数据备份已导出')};
$('#today-label').textContent=iso(today);$('#eyebrow').textContent=today.toLocaleDateString('en-US',{weekday:'long',year:'numeric',month:'long',day:'numeric'}).toUpperCase();
nav('overview');
