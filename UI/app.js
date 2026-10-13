(() => {
  'use strict';
  const root = document.getElementById('app');
  const modal = document.getElementById('modal');
  const PREF_KEY = '10xagents-presentation-v1';
  const views = { overview: 'داشبورد', projects: 'پروژه‌ها', project: 'فضای پروژه', roles: 'تیم ایجنت‌ها', accounts: 'حساب‌ها', github: 'GitHub' };
  const icons = {
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
    agents: '<circle cx="12" cy="5" r="2"/><circle cx="5" cy="18" r="2"/><circle cx="19" cy="18" r="2"/><path d="M12 7v4M5 16v-5h14v5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>', chevron: '<path d="m14 7-5 5 5 5"/>',
    github: '<path d="M9 21v-4c-4 1-4-2-6-2m12 6v-4c0-1 .2-2-1-3 4-.5 5-2 5-5 0-1-.3-2-1-3 .3-1 .3-2 0-3-2 0-3 1-3 1a11 11 0 0 0-6 0S8 3 6 3c-.3 1-.3 2 0 3-.7 1-1 2-1 3 0 3 1 4.5 5 5-1 1-1 2-1 3v4"/>',
    spark: '<path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5Z"/>',
    doc: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z"/><path d="M14 3v6h6M8 13h8M8 17h6"/>',
    code: '<path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 20"/>',
    activity: '<path d="M2 12h5l3-8 4 16 3-8h5"/>', check: '<path d="m5 12 4 4L19 6"/>',
    circle: '<circle cx="12" cy="12" r="8"/>', close: '<path d="m6 6 12 12M6 18 18 6"/>',
    link: '<path d="m10 13 4-4m-5 7-2 2a4 4 0 0 1-6-6l3-3a4 4 0 0 1 6 0m4 6a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-2 2"/>',
    play: '<path d="m8 5 11 7-11 7Z"/>', lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    list: '<path d="M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1"/>', menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    refresh: '<path d="M20 6v5h-5M4 18v-5h5M5 8a8 8 0 0 1 13-3l2 3M4 16l2 3a8 8 0 0 0 13-3"/>'
  };
  const ico = name => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${icons[name] || icons.circle}</svg>`;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const n = value => Number(value || 0).toLocaleString('fa-IR');
  const arr = value => Array.isArray(value) ? value : [];
  const date = value => Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('fa-IR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tehran' }) : '—';
  const safeUrl = value => { try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) ? url.href : ''; } catch { return ''; } };
  let pref = { view: 'overview', projectId: null, tab: 'tasks' };
  try {
    const saved = JSON.parse(localStorage.getItem(PREF_KEY));
    if (saved && views[saved.view]) pref.view = saved.view;
    if (typeof saved?.projectId === 'string') pref.projectId = saved.projectId;
    if (['tasks', 'document', 'team', 'activity', 'git'].includes(saved?.tab)) pref.tab = saved.tab;
  } catch {}
  // All operational data comes from the authenticated runtime. Preferences contain no missions or reviews.
  let state = { accounts: [], roles: [], projects: [], tasks: [], events: [], capabilities: {}, errors: [] };
  let connected = false, loading = true, lastReceivedAt = 0, connectionError = '', actionError = '', pending = '', readBusy = false;
  let menuOpen = false, selectedTaskId = null, taskFilter = 'all', search = '', toastTimer, stateSignature = '';
  const diffCache = new Map(), gitCache = new Map(), nativeRequests = new Map();
  let github = { status: 'unread', repositories: [], error: '', readAt: null, login: '' };
  const project = id => state.projects.find(p => p.id === (id || pref.projectId));
  const task = id => state.tasks.find(t => t.id === id);
  const account = id => state.accounts.find(a => a.id === id);
  const owner = t => t.profileId || state.roles.find(r => r.id === t.roleId)?.profileId || '';
  const accountName = id => account(id)?.name || id || 'بدون تخصیص';
  const tasksFor = p => state.tasks.filter(t => t.projectId === p?.id);
  const current = () => connected && Date.now() - lastReceivedAt < 15000;
  const capabilityKeys = { plan: 'planning', start: 'isolatedWrite', review: 'manualReview', integrate: 'privateIntegration' };
  const capable = action => {
    if (action === 'github_repos') return state.capabilities.githubCli !== false || state.capabilities.githubToken === true;
    return state.capabilities[capabilityKeys[action] || action] !== false;
  };
  const disabled = action => !!pending || !current() || !capable(action);
  const accepted = t => !!(t.successVerified && t.review?.accepted && t.artifact?.digest && t.review.artifactDigest === t.artifact.digest);
  const workersFor = p => tasksFor(p).filter(t => t.roleId !== 'cos');
  const cancelSupported = t => t.provider === 'codex' ? state.capabilities.cancelOwnedCodex !== false : t.provider === 'antigravity' ? state.capabilities.cancelAntigravity === true : false;
  function status(t) {
    if (t.roleId === 'cos' && t.status === 'response_ready') {
      const plan = project(t.projectId)?.plan;
      if (plan?.version === t.planVersion && plan.status === 'ready') return { label: plan.approved ? 'سند تأییدشده' : 'سند آمادهٔ تأیید', type: 'neutral', icon: 'doc' };
      return { label: 'سند نسخهٔ پیشین / بررسی', type: 'neutral', icon: 'doc' };
    }
    if (accepted(t)) return { label: 'پذیرفته‌شدهٔ دستی', type: 'green', icon: 'check' };
    const statuses = {
      planned: ['طرح / ارسال نشده', 'pending', 'circle'], ready: ['آمادهٔ شروع', 'pending', 'circle'],
      preparing: ['آماده‌سازی', 'running', 'activity'], running: ['در حال اجرا', 'running', 'activity'],
      response_ready: ['پاسخ آماده / بازبینی', 'review', 'doc'], accepted: ['تأیید نیازمند بررسی', 'amber', 'circle'],
      rejected: ['رد شده', 'error', 'close'], blocked: ['مسدود', 'amber', 'circle'], blocked_before_send: ['مسدود پیش از ارسال', 'amber', 'circle'],
      failed: ['ناموفق', 'error', 'close'], cancelled: ['لغوشده', 'neutral', 'close'],
      unknown_delivery: ['تحویل نامشخص', 'amber', 'circle'], unknown: ['وضعیت نامشخص', 'amber', 'circle']
    };
    const s = statuses[t.status] || [t.status || 'نامشخص', 'amber', 'circle'];
    return { label: s[0], type: s[1], icon: s[2] };
  }
  const badge = t => { const s = status(t); return `<span class="state-pill ${s.type}">${ico(s.icon)}${esc(s.label)}</span>`; };
  const avatar = id => `<span class="account-avatar ${esc(account(id)?.provider || '')}" title="${esc(accountName(id))}">${esc((account(id)?.provider || '?').slice(0,1).toUpperCase())}</span>`;
  const btn = (label, action, icon = 'plus', extra = '', blocked = false, attrs = '') => `<button type="button" class="btn ${extra}" data-act="${esc(action)}" ${blocked ? 'disabled' : ''} ${attrs}>${ico(icon)}${esc(label)}</button>`;
  const empty = text => `<div class="overview-empty">${esc(loading ? 'در حال خواندن وضعیت…' : text)}</div>`;
  const errorSlot = () => '<p id="form-error" class="error" role="alert"></p>';
  function savePref() { try { localStorage.setItem(PREF_KEY, JSON.stringify(pref)); } catch {} }
  function toast(message) {
    const el = document.getElementById('toast'); el.textContent = message; el.classList.add('visible');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('visible'), 5000);
  }
  function setView(view) { pref.view = view; menuOpen = false; savePref(); render(); }
  function openProject(id, taskId = null) {
    if (!project(id)) return; pref.projectId = id; pref.view = 'project'; pref.tab = 'tasks'; selectedTaskId = taskId;
    search = ''; taskFilter = 'all'; menuOpen = false; savePref(); render();
  }
  function connectionNotice() {
    if (loading) return '<div class="connection-alert">در حال اتصال به محیط خصوصی…</div>';
    if (!current()) return `<div class="connection-alert" role="alert">${ico('activity')}<span>${esc(connectionError || 'وضعیت تازه دریافت نشده است.')} ${lastReceivedAt ? 'داده‌های زیر آخرین خواندن هستند.' : ''}</span>${btn('خواندن دوباره', 'refresh', 'refresh')}</div>`;
    return '';
  }
  function runtimeErrors() {
    return arr(state.errors).length ? `<details class="runtime-errors"><summary>خطاهای منبع (${n(state.errors.length)})</summary>${state.errors.map(e => `<p>${esc(typeof e === 'string' ? e : e.message || e.error || JSON.stringify(e))}</p>`).join('')}</details>` : '';
  }
  function render() {
    const p = project();
    const scope = `${pref.view}:${pref.projectId}:${pref.tab}`;
    const scroll = root.dataset.scope === scope ? root.querySelector('.main-scroll')?.scrollTop || 0 : 0;
    const nav = [['overview','grid','داشبورد'], ['projects','folder','پروژه‌ها'], ['roles','agents','ایجنت‌ها'], ['accounts','link','حساب‌ها'], ['github','github','GitHub']];
    root.innerHTML = `<div class="shell ${menuOpen ? 'nav-open' : ''}">
      <aside class="sidebar"><div class="brand"><span class="brand-mark">10X</span><div class="brand-text"><strong>10XAgents</strong><small>فضای کار خصوصی</small></div></div>
      ${btn('پروژه جدید', 'new-project', 'plus', 'workspace-chip', disabled('create_project'))}
      <nav class="nav" aria-label="ناوبری اصلی">${nav.map(([v,i,label]) => `<button type="button" class="nav-btn ${pref.view === v ? 'active' : ''}" data-view="${v}" title="${label}">${ico(i)}<span>${label}</span>${v === 'accounts' ? `<span class="nav-count">${n(state.accounts.length)}</span>` : ''}</button>`).join('')}</nav>
      <div class="sidebar-projects"><div class="nav-section-title"><span>پروژه‌ها</span><span>${n(state.projects.length)}</span></div>${state.projects.map(x => `<button type="button" class="sidebar-project ${x.id === pref.projectId && pref.view === 'project' ? 'active' : ''}" data-project="${esc(x.id)}" title="${esc(x.name)}"><span class="project-glyph">${ico('folder')}</span><span class="project-label" dir="auto">${esc(x.name)}</span><small>${n(tasksFor(x).length)}</small></button>`).join('')}</div>
      <div class="sidebar-bottom"><a class="profile-link" href="/legacy" title="مدیریت حساب‌ها">${ico('link')}<span><strong>مدیریت حساب‌ها</strong><small>گردش‌کار MultiSpace</small></span></a><div class="local-indicator"><i class="dot ${current() ? '' : 'offline'}"></i><span>${current() ? 'منبع متصل' : 'وضعیت تازه در دسترس نیست'}</span>${ico('lock')}</div></div></aside>
      <div class="main"><header class="topbar"><div class="breadcrumb"><button type="button" class="menu-toggle" data-act="menu" aria-label="باز کردن منو">${ico('menu')}</button>${ico(pref.view === 'project' ? 'folder' : 'grid')}<strong dir="auto">${esc(pref.view === 'project' ? p?.name || 'پروژه' : views[pref.view])}</strong></div><div class="top-actions"><span class="prototype-label">نسخه خصوصی</span><button type="button" class="live-badge ${current() ? 'connected' : 'stale'}" data-act="refresh" ${readBusy ? 'disabled' : ''} title="خواندن وضعیت">${ico('refresh')}<span>${loading ? 'خواندن…' : current() ? 'متصل' : 'قطع / کهنه'}</span><small>${date(state.readAt)}</small></button></div></header>
      ${connectionNotice()}${actionError ? `<div class="connection-alert" role="alert">${esc(actionError)}${btn('بستن', 'dismiss-error', 'close')}</div>` : ''}
      <main class="content workspace-content">${pref.view === 'project' && p ? projectView(p) : `<div class="main-scroll overview-scroll">${pref.view === 'accounts' ? accountsView() : pref.view === 'roles' ? rolesView() : pref.view === 'github' ? githubView() : pref.view === 'projects' ? projectsView() : overviewView()}</div>`}</main>
      <footer class="workspace-footer"><span><i class="dot ${current() ? '' : 'offline'}"></i>${pending ? 'درخواست: ' + esc(pending) : 'وضعیت از API واقعی'}<b>·</b>${date(state.readAt)}</span><span>${ico('lock')}پایان پاسخ ≠ پذیرش نتیجه</span></footer></div></div>`;
    root.dataset.scope = scope; const scroller = root.querySelector('.main-scroll'); if (scroller) scroller.scrollTop = scroll;
    if (modal.open && modal.dataset.taskId) validateDiffModal();
  }
  function head(title, subtitle, actions = '') { return `<div class="overview-heading"><div><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div><div class="controls-row">${actions}</div></div>`; }
  function section(title, count, body, actions = '') { return `<section class="overview-section"><header class="section-bar"><div><h2>${esc(title)}</h2><span>${n(count)}</span></div>${actions}</header>${body}</section>`; }
  function projectTable() {
    if (!state.projects.length) return empty('هنوز پروژه‌ای ثبت نشده است. پروژه را با مسیر Git، هدف و معیار تحویل بسازید.');
    return `<div class="data-scroll"><table class="data-table projects-table"><thead><tr><th>پروژه / مسیر</th><th>طرح</th><th>تسک</th><th>اجرا</th><th>بازبینی</th><th>پذیرش</th></tr></thead><tbody>${state.projects.map(p => {
      const ts = workersFor(p);
      return `<tr><td><button type="button" class="cell-link" data-project="${esc(p.id)}">${ico('folder')}<span><strong dir="auto">${esc(p.name)}</strong><small class="code-label">${esc(p.path)}</small></span></button></td><td>${esc(planLabel(p.plan))}</td><td>${n(ts.length)}</td><td class="running">${n(ts.filter(t => ['running','preparing'].includes(t.status)).length)}</td><td class="review">${n(ts.filter(t => t.status === 'response_ready' && !accepted(t)).length)}</td><td class="green">${n(ts.filter(accepted).length)}</td></tr>`;
    }).join('')}</tbody></table></div>`;
  }
  function taskTable(tasks, showProject = true) {
    if (!tasks.length) return empty(search || taskFilter !== 'all' ? 'تسکی با این فیلتر یافت نشد.' : 'هنوز تسکی ثبت نشده است.');
    return `<div class="data-scroll"><table class="data-table tasks-table"><thead><tr><th>تسک${showProject ? ' / پروژه' : ''}</th><th>مسئول</th><th>مرحله</th><th>آخرین ثبت</th></tr></thead><tbody>${tasks.map(t => `<tr class="${selectedTaskId === t.id ? 'selected' : ''}"><td><button type="button" class="cell-link" data-task="${esc(t.id)}">${ico(status(t).icon)}<span><strong dir="auto">${esc(t.title)}</strong><small>${showProject ? esc(project(t.projectId)?.name || t.projectId) + ' · ' : ''}<span dir="ltr">${esc(t.id.slice(0,12))}</span>${t.readOnly ? ' · سابقهٔ فقط‌خواندنی' : ''}</small></span></button></td><td><span class="table-owner">${avatar(owner(t))}<span>${esc(accountName(owner(t)))}</span></span></td><td>${badge(t)}</td><td><time>${date(t.updatedAt)}</time></td></tr>`).join('')}</tbody></table></div>`;
  }
  function accountTable() {
    if (!state.accounts.length) return empty('حسابی از موتور نصب‌شده خوانده نشده است. خطاهای منبع یا مدیریت حساب‌ها را بررسی کنید.');
    return `<div class="data-scroll"><table class="data-table accounts-table"><thead><tr><th>حساب</th><th>سرویس</th><th>ورود ثبت‌شده</th><th>تسک فعال</th></tr></thead><tbody>${state.accounts.map(a => `<tr><td><span class="table-owner">${avatar(a.id)}<span><strong>${esc(a.name || a.id)}</strong><small dir="ltr">${esc(a.email || a.id)}</small></span></span></td><td dir="ltr">${esc(a.provider || 'نامشخص')}</td><td><span class="state-pill ${a.loggedIn === true ? 'neutral' : 'amber'}">${a.loggedIn === true ? 'ورود موجود' : a.loggedIn === false ? 'بدون ورود' : 'نامشخص'}</span></td><td>${n(state.tasks.filter(t => owner(t) === a.id && ['running','preparing'].includes(t.status)).length)}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function overviewView() {
    const workers = state.tasks.filter(t => t.roleId !== 'cos');
    const active = state.tasks.filter(t => ['running','preparing'].includes(t.status));
    const waiting = workers.filter(t => t.status === 'response_ready' && !accepted(t));
    const blocked = workers.filter(t => ['failed','blocked','unknown_delivery','rejected'].includes(t.status) || t.error);
    const done = workers.filter(accepted);
    const rank = t => ['running','preparing'].includes(t.status) ? 0 : ['failed','blocked','unknown_delivery','rejected'].includes(t.status) ? 1 : t.status === 'response_ready' ? 2 : 3;
    const queue = [...state.tasks].filter(t => !accepted(t)).sort((a,b) => rank(a)-rank(b) || Date.parse(b.updatedAt)-Date.parse(a.updatedAt)).slice(0,4);
    const metrics = [[state.projects.length,'پروژه'],[state.accounts.length,'حساب'],[active.length,'در اجرا'],[waiting.length,'بازبینی'],[blocked.length,'نیازمند اقدام'],[done.length,'پذیرفته']];
    const summary = `<div class="system-summary">${metrics.map(([value,label]) => `<div><span class="summary-value">${n(value)}</span><span>${label}</span></div>`).join('')}</div>`;
    const queueBody = taskTable(queue) + `<p class="queue-footer">${n(queue.length)} از ${n(state.tasks.filter(t=>!accepted(t)).length)} کار؛ برای فهرست کامل، تب پروژه را باز کنید.</p>`;
    return `${head('داشبورد','دید یکپارچه به پروژه‌ها، صف کار و حساب‌های واقعی',btn('پروژه جدید','new-project','plus','primary',disabled('create_project')))}${runtimeErrors()}${summary}<div class="system-compact">${section('ارکستریشن پروژه‌ها',state.projects.length,projectTable())}<div class="system-glance-grid">${section('صف کار',state.tasks.filter(t=>!accepted(t)).length,queueBody)}${section('حساب‌ها',state.accounts.length,accountTable(),'<a class="btn small" href="/legacy">مدیریت حساب‌ها</a>')}</div></div><p class="source-note">پایان پاسخ از پذیرش خروجی جداست. ورود ذخیره‌شده، سلامت مدل یا سهمیه را ثابت نمی‌کند.</p>`;
  }
  function projectsView() { return head('پروژه‌ها', 'هر پروژه تب، طرح و سابقهٔ مستقل دارد.', btn('پروژه جدید','new-project','plus','primary',disabled('create_project'))) + section('پروژه‌های ثبت‌شده',state.projects.length,projectTable()); }
  function accountsView() { return head('حساب‌های واقعی', 'خوانده‌شده از موتور نصب‌شده؛ ورود با سلامت و سهمیه متفاوت است.', '<a class="btn primary" href="/legacy">مدیریت در MultiSpace</a>') + runtimeErrors() + section('حساب‌ها',state.accounts.length,accountTable()) + '<p class="source-note">بازکردن این صفحه هیچ حساب یا مدل را اجرا نمی‌کند. عملیات ورود، راه‌اندازی و توقف حساب در مدیریت MultiSpace انجام می‌شود.</p>'; }
  function planLabel(plan) {
    if (!plan) return 'بدون طرح';
    if (plan.error || plan.status === 'failed') return 'طرح ناموفق / نیازمند بررسی';
    if (plan.approved) return `نسخه ${n(plan.version)} تأییدشده`;
    const labels = { generating:'در حال تولید',ready:'در انتظار تأیید',invalidated:'نقش‌ها تغییر کرده؛ طرح تازه لازم است',stale:'طرح تازه لازم است' };
    return `نسخه ${n(plan.version)} · ${labels[plan.status] || plan.status || 'در انتظار تأیید'}`;
  }
  function projectView(p) {
    const ts = tasksFor(p), active = ts.some(t => ['preparing','running'].includes(t.status));
    const tabs = [['tasks','تسک‌ها','list'],['document','طرح و هدف','doc'],['team','تیم','agents'],['activity','رویدادها','activity'],['git','Git و ادغام','code']];
    return `<div class="project-tabs" role="tablist" aria-label="پروژه‌ها">${state.projects.map(x => `<button type="button" role="tab" aria-selected="${x.id === p.id}" class="project-tab ${x.id === p.id ? 'active' : ''}" data-project="${esc(x.id)}">${ico('folder')}<span dir="auto">${esc(x.name)}</span></button>`).join('')}</div>
      <div class="workbench-head"><div class="project-identity"><span class="project-icon">${ico('folder')}</span><div><h1 dir="auto">${esc(p.name)}</h1><p class="project-meta code-label">${esc(p.path)}</p></div></div><div class="controls-row">${btn('طرح با CoS','plan','spark','',disabled('plan') || active || !p.goal || !p.criteria,`data-project-id="${esc(p.id)}"`)}${btn('شروع اجرا','start','play','primary',disabled('start') || !p.plan?.approved || active || !arr(p.plan.tasks).length,`data-project-id="${esc(p.id)}"`)}</div></div>
      <div class="workspace-tabs"><div role="tablist" aria-label="نمای پروژه">${tabs.map(([id,label,icon]) => `<button type="button" class="tab ${pref.tab === id ? 'active' : ''}" role="tab" aria-selected="${pref.tab === id}" data-tab="${id}">${ico(icon)}${label}${id === 'tasks' ? `<span>${n(ts.length)}</span>` : ''}</button>`).join('')}</div><span class="workspace-status">${esc(planLabel(p.plan))}</span></div>
      <div class="main-scroll project-scroll" role="tabpanel">${pref.tab === 'document' ? documentView(p) : pref.tab === 'team' ? rolesView(p) : pref.tab === 'activity' ? eventsView(p) : pref.tab === 'git' ? gitView(p) : projectTasks(p)}</div>`;
  }
  function projectTasks(p) {
    const all = tasksFor(p), filtered = all.filter(t => (taskFilter === 'all' || status(t).type === taskFilter) && (!search || `${t.title} ${t.id} ${accountName(owner(t))}`.toLowerCase().includes(search.toLowerCase())));
    const selected = all.find(t => t.id === selectedTaskId);
    return `<div class="task-toolbar"><div class="task-filters">${[['all','همه'],['running','اجرا'],['review','بازبینی'],['green','پذیرفته'],['error','خطا'],['amber','نامشخص / مسدود']].map(([id,label]) => `<button type="button" class="filter-btn ${taskFilter === id ? 'active' : ''}" data-filter="${id}">${label}</button>`).join('')}</div><div class="task-search"><input id="task-search" aria-label="جستجوی تسک‌ها" placeholder="جستجوی تسک" value="${esc(search)}"></div></div><div class="project-task-layout ${selected ? '' : 'no-detail'}"><section class="overview-section">${taskTable(filtered,false)}</section>${selected ? `<aside class="task-detail"><div class="detail-head"><h2>جزئیات تسک</h2>${btn('بستن','close-detail','close','small')}</div>${taskDetail(selected)}</aside>` : ''}</div>`;
  }
  function taskDetail(t) {
    const artifact = t.artifact, stop = !t.readOnly && ['preparing','running','unknown_delivery'].includes(t.status);
    return `<div class="detail-task">${badge(t)}<h2 dir="auto">${esc(t.title)}</h2><p>${esc(accountName(owner(t)))} · ${esc(state.roles.find(r => r.id === t.roleId)?.name || t.roleId || 'نقش ثبت نشده')}</p>${t.readOnly ? '<p class="source-note">سابقهٔ واردشده فقط‌خواندنی است؛ بازبینی آن دفتر اصلی را تغییر نمی‌دهد.</p>' : ''}
      ${t.error ? `<pre class="response-box response-error">${esc(t.error)}</pre>` : ''}
      <details open><summary>ورودی</summary><pre class="response-box">${esc(t.prompt || 'ورودی ثبت نشده است.')}</pre></details><details ${t.status === 'response_ready' ? 'open' : ''}><summary>پاسخ ثبت‌شده</summary><pre class="response-box">${esc(t.response || 'هنوز پاسخی ثبت نشده است.')}</pre></details>
      <dl class="meta-list"><dt>مسیر اجرا</dt><dd dir="ltr">${esc(t.executionPath || 'ثبت نشده')}</dd><dt>شاخه</dt><dd dir="ltr">${esc(t.branch || '—')}</dd><dt>مبنای Git</dt><dd dir="ltr">${esc(t.baseCommit || '—')}</dd><dt>نسخهٔ طرح</dt><dd>${n(t.planVersion)}</dd><dt>محیط اجرا</dt><dd>${t.workspaceVerified ? 'تأیید ثبت شده' : 'تأیید ثبت نشده'}</dd><dt>وابستگی‌ها</dt><dd>${esc(arr(t.dependsOn).join('، ') || 'بدون وابستگی')}</dd></dl>
      ${artifact ? `<details><summary>خروجی Git و بررسی‌ها</summary>${artifactView(artifact)}</details>` : '<p class="source-note">خروجی Git قابل بازبینی هنوز ثبت نشده است.</p>'}
      ${t.review ? `<div class="review-record"><strong>${t.review.accepted ? 'پذیرش دستی ثبت‌شده' : 'رد دستی ثبت‌شده'}</strong><p>${esc(t.review.reason)}</p><small>${date(t.review.at)}</small><p class="code-label">${esc(t.review.artifactDigest || 'digest ثبت نشده')}</p>${t.review.accepted && !accepted(t) ? '<p class="error">تأیید با خروجی فعلی تطبیق ندارد؛ نیازمند بررسی است.</p>' : ''}</div>` : ''}
      <div class="controls-row">${t.roleId === 'cos' ? '<button type="button" class="btn" data-tab="document">سند و تأیید طرح</button>' : btn('Diff واقعی','diff','code','',disabled('diff') || !t.baseCommit || !t.executionPath,`data-task-id="${esc(t.id)}"`)}${stop ? btn('درخواست توقف','cancel','close','danger',disabled('cancel') || !cancelSupported(t),`data-task-id="${esc(t.id)}"`) : ''}</div>${stop && !cancelSupported(t) ? '<p class="source-note">توقف این سرویس از این محیط پشتیبانی نمی‌شود. توقف قابل‌تأیید ثبت نشده است.</p>' : ''}
      <p class="source-note">${t.roleId === 'cos' ? 'خروجی برنامه‌ریز در سند پروژه تأیید می‌شود؛ این تسک خروجی نویسنده محسوب نمی‌شود.' : 'آماده‌شدن پاسخ معیار پذیرش نیست. پذیرش فقط پس از بررسی Diff و ثبت دلیل انجام می‌شود.'}</p>${arr(t.events).length ? `<details><summary>فعالیت واقعی تسک</summary>${t.events.map(e=>`<p>${esc(e.message || e.summary || e.kind || '')} · ${date(e.at)}</p>`).join('')}</details>` : ''}</div>`;
  }
  function artifactView(a) {
    return `<dl class="meta-list"><dt>HEAD</dt><dd dir="ltr">${esc(a.head || '—')}</dd><dt>Digest</dt><dd dir="ltr">${esc(a.digest || '—')}</dd></dl><ul class="plain-list">${arr(a.changedFiles).map(f => `<li class="code-label">${esc(typeof f === 'string' ? f : f.path || JSON.stringify(f))}</li>`).join('') || '<li>تغییر فایلی ثبت نشده است.</li>'}</ul><div class="check-evidence">${arr(a.checks).length ? arr(a.checks).map(c => `<p>${esc(typeof c === 'string' ? c : JSON.stringify(c))}</p>`).join('') : 'بررسی قابل استناد ثبت نشده است.'}</div>`;
  }
  function documentView(p) {
    const plan = p.plan;
    return `<div class="document runtime-document"><div class="section-heading"><div><h2>هدف و معیار تحویل</h2><p>هدف هنگام ایجاد پروژه ثبت شده است.</p></div></div><h3>هدف</h3><p class="preserve-lines">${esc(p.goal || 'هدف در سابقهٔ واردشده ثبت نشده است.')}</p><h3>معیار پذیرش</h3><p class="preserve-lines">${esc(typeof p.criteria === 'string' ? p.criteria : arr(p.criteria).join('\n') || 'معیار در این سابقه ثبت نشده است.')}</p>
      <div class="section-heading"><div><h2>طرح CoS</h2><p>${esc(planLabel(plan))}</p></div>${btn(plan ? 'درخواست طرح جدید' : 'درخواست طرح','plan','spark','',disabled('plan') || !p.goal || !p.criteria || tasksFor(p).some(t => ['running','preparing'].includes(t.status)),`data-project-id="${esc(p.id)}"`)}</div>
      ${plan ? `${plan.error ? `<pre class="response-box response-error">${esc(plan.error)}</pre>` : ''}<p class="preserve-lines">${esc(plan.summary || 'خلاصه هنوز ثبت نشده است.')}</p><div class="plan-list">${arr(plan.tasks).map(t => `<article class="plan-item"><h3>${esc(t.title)}</h3><p>${esc(t.description)}</p><dl class="meta-list"><dt>نقش</dt><dd>${esc(state.roles.find(r => r.id === t.roleId)?.name || t.roleId)}</dd><dt>وابستگی</dt><dd>${esc(arr(t.dependsOn).join('، ') || 'بدون وابستگی')}</dd><dt>دامنهٔ مجاز</dt><dd class="code-label">${esc(arr(t.allowedPaths).join('\n') || 'ثبت نشده')}</dd></dl><ul class="plain-list">${arr(t.acceptance).map(a => `<li>${esc(a)}</li>`).join('')}</ul></article>`).join('')}</div>${btn(`تأیید نسخه ${n(plan.version)}`,'approve-plan','check','primary',disabled('approve_plan') || plan.approved || !!plan.error || !arr(plan.tasks).length,`data-project-id="${esc(p.id)}" data-version="${esc(plan.version)}"`)}` : '<p class="source-note">طرح ثابت یا تسک ساختگی وجود ندارد. CoS باید طرح را از حساب انتخاب‌شده تولید کند.</p>'}</div>`;
  }
  function rolesView(p = null) {
    return `${head(p ? 'تیم پروژه' : 'نقش‌های ایجنت‌ها', 'تخصیص نقش‌ها روی سرور ذخیره می‌شود.', btn('نقش جدید','new-role','plus','primary',disabled('save_roles')))}${state.roles.length ? `<div class="role-list">${state.roles.map(r => `<section class="role-row">${avatar(r.profileId)}<div><h2>${esc(r.name)}</h2><p>${esc(r.description)}</p><small>${esc(accountName(r.profileId))}${p ? ' · ' + n(tasksFor(p).filter(t => t.roleId === r.id).length) + ' تسک' : ''}</small></div>${btn('ویرایش','edit-role','agents','small',disabled('save_roles'),`data-role-id="${esc(r.id)}"`)}</section>`).join('')}</div>` : empty('هنوز نقشی ثبت نشده است. حساب واقعی را به نقش تخصیص دهید.')}`;
  }
  function eventsView(p) {
    const events = state.events.filter(e => e.projectId === p.id || tasksFor(p).some(t => t.id === e.taskId));
    return section('رویدادهای ثبت‌شده',events.length,events.length ? `<div class="events-list">${events.map(e => `<article class="event-row"><span class="event-marker ${e.kind === 'error' ? 'error' : ''}">${ico('activity')}</span><div><strong>${esc(e.message)}</strong><small>${esc(e.kind)}${e.taskId ? ' · ' + esc(e.taskId) : ''} · ${date(e.at)}</small></div></article>`).join('')}</div>` : empty('رویدادی برای این پروژه ثبت نشده است.'));
  }
  function gitStateView(p) {
    const cached = gitCache.get(p.id), g = cached?.data;
    return `${head('Git و ادغام خصوصی','این عملیات روی خروجی‌های پذیرفته‌شده و ورک‌تری جدا انجام می‌شود.',btn('خواندن وضعیت Git','git-status','refresh','',disabled('git_status'),`data-project-id="${esc(p.id)}"`))}<section class="overview-section git-panel">${g ? `<p class="source-note">زمان خواندن: ${date(cached.at)}؛ برای وضعیت جدید دوباره بخوانید.</p>${g.error ? `<p class="error">${esc(g.error)}</p>` : ''}<dl class="meta-list"><dt>ریشهٔ Git</dt><dd>${g.isGit ? 'تأییدشده' : 'تأیید نشده'}</dd><dt>شاخه</dt><dd dir="ltr">${esc(g.branch || '—')}</dd><dt>HEAD</dt><dd dir="ltr">${esc(g.head || '—')}</dd><dt>تغییر محلی</dt><dd>${typeof g.dirty === 'boolean' ? g.dirty ? 'دارد' : 'ندارد' : esc(g.dirty || 'نامشخص')}</dd></dl><details><summary>ورک‌تری‌ها (${n(arr(g.worktrees).length)})</summary><pre class="response-box">${esc(JSON.stringify(g.worktrees || [],null,2))}</pre></details>` : '<p>وضعیت Git هنوز خوانده نشده است.</p>'}</section><section class="overview-section git-panel"><h2>ادغام در محیط خصوصی</h2><p>سرور تطابق دقیق commit و digest پذیرفته‌شده را بررسی می‌کند. مسیر اصلی پروژه حفظ می‌شود. خروجی ادغام به بررسی معیارهای تحویل نیاز دارد.</p>${btn('ادغام خروجی‌های پذیرفته‌شده','integrate','code','primary',disabled('integrate') || !tasksFor(p).some(accepted),`data-project-id="${esc(p.id)}"`)}</section>`;
  }
  function gitView(p) {
    return gitStateView(p) + (p.integration ? `<section class="overview-section git-panel"><h2>آخرین ادغام ثبت‌شده</h2>${integrationView(p.integration)}</section>` : '');
  }
  function integrationView(data) {
    if (!data) return '';
    return `${data.error ? `<p class="error">${esc(data.error)}</p>` : ''}<dl class="meta-list"><dt>مسیر</dt><dd dir="ltr">${esc(data.path || 'ثبت نشده')}</dd><dt>شاخه</dt><dd dir="ltr">${esc(data.branch || '—')}</dd><dt>HEAD</dt><dd dir="ltr">${esc(data.head || '—')}</dd><dt>تطابق بایت‌های پذیرفته‌شده</dt><dd>${data.contentVerified === true ? 'بررسی شد' : data.contentVerified === false ? 'ناموفق' : 'بررسی ثبت نشده'}</dd></dl><p class="source-note">این خروجی خصوصی به بررسی معیارهای پذیرش نیاز دارد و برای انتشار تأیید نشده است.</p>`;
  }
  function githubView() {
    return `${head('مخزن‌های GitHub','فهرست فقط با GitHub CLI و ورود موجود، به‌صورت زنده خوانده می‌شود.',btn('خواندن زنده','github-read','refresh','primary',disabled('github_repos')))}${github.status === 'unread' ? '<p class="source-note">هنوز در این نشست خواندن زنده انجام نشده است. URL مخزن را می‌توانید هنگام ایجاد پروژه دستی وارد کنید.</p>' : github.error ? `<div class="connection-alert" role="alert">${esc(github.error)}</div>` : `<p class="source-note">خواندن در ${date(github.readAt)} ${github.login ? ' · ' + esc(github.login) : ''}. این خواندن، مجوز انتشار یا امکان نوشتن را ثابت نمی‌کند.</p>`}
      ${github.status === 'read' ? section('مخزن‌های خوانده‌شده',github.repositories.length,github.repositories.length ? `<div class="data-scroll"><table class="data-table"><thead><tr><th>مخزن</th><th>شاخه</th><th>دسترسی</th><th>پروژه</th></tr></thead><tbody>${github.repositories.map(r => `<tr><td>${safeUrl(r.url) ? `<a class="repo-name" href="${esc(safeUrl(r.url))}" target="_blank" rel="noreferrer">${esc(r.nameWithOwner || r.fullName || r.name || r.url)}</a>` : esc(r.name || 'نام ثبت نشده')}</td><td dir="ltr">${esc(r.branch || r.defaultBranchRef?.name || '—')}</td><td>${r.isPrivate === true || r.visibility === 'PRIVATE' || r.visibility === 'private' ? 'خصوصی' : r.isPrivate === false || r.visibility ? 'عمومی' : 'نامشخص'}</td><td>${btn('ایجاد پروژه','new-project','plus','small',disabled('create_project'),`data-repo-url="${esc(safeUrl(r.url))}" data-repo-branch="${esc(r.branch || r.defaultBranchRef?.name || '')}"`)}</td></tr>`).join('')}</tbody></table></div>` : empty('مخزنی از خواندن زنده برنگشت.')) : ''}`;
  }
  function showModal(title, body, footer = '', metadata = {}) {
    modal.dataset.taskId = metadata.taskId || ''; modal.dataset.digest = metadata.digest || '';
    modal.innerHTML = `<div class="modal-head"><h2 id="modal-title">${esc(title)}</h2><button type="button" data-act="close" aria-label="بستن">${ico('close')}</button></div><div class="modal-body">${body}</div>${footer ? `<div class="modal-footer">${footer}</div>` : ''}`;
    if (!modal.open) modal.showModal(); modal.querySelector('input,textarea,select')?.focus();
  }
  function closeModal() { modal.close(); modal.dataset.taskId = ''; modal.dataset.digest = ''; }
  function accountOptions(selected, provider) { return `<option value="">حساب را انتخاب کنید</option>${state.accounts.filter(a => !provider || a.provider === provider).map(a => `<option value="${esc(a.id)}" ${a.id === selected ? 'selected' : ''}>${esc(a.name || a.id)} · ${esc(a.provider)}</option>`).join('')}`; }
  function projectModal(repoUrl = '', branch = '') {
    showModal('پروژه جدید', `<form id="project-form" class="form-grid"><div class="field wide"><label for="project-name">نام پروژه</label><input id="project-name" name="name" required maxlength="100"></div><div class="field wide"><label for="project-path">مسیر واقعی ریشهٔ Git</label><div class="path-picker"><input id="project-path" name="path" dir="ltr" required maxlength="2000" autocomplete="off">${btn('انتخاب پوشه','pick-folder','folder','',!window.chrome?.webview)}</div><small>${window.chrome?.webview ? 'پوشه از پنجرهٔ ویندوز انتخاب می‌شود.' : 'در مرورگر، مسیر کامل پوشه را تایپ کنید.'} سرور مسیر را بررسی می‌کند؛ مخزن جدید نمی‌سازد.</small></div><div class="field wide"><label for="project-goal">هدف و خروجی درخواستی</label><textarea id="project-goal" name="goal" rows="4" required maxlength="4000"></textarea></div><div class="field wide"><label for="project-criteria">معیار تحویل</label><textarea id="project-criteria" name="criteria" rows="3" required maxlength="4000"></textarea></div><div class="field"><label for="project-repo">URL مخزن (اختیاری)</label><input id="project-repo" name="repoUrl" dir="ltr" type="url" value="${esc(repoUrl)}" maxlength="2000"></div><div class="field"><label for="project-branch">شاخهٔ مخزن (اختیاری)</label><input id="project-branch" name="branch" dir="ltr" value="${esc(branch)}" maxlength="200"></div><p class="source-note wide">ثبت URL باعث Clone یا تغییر پروژه نمی‌شود. ایجاد پروژه هیچ کار اجرایی شروع نمی‌کند.</p>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('ثبت پروژه','create-project','plus','primary',disabled('create_project'))}`);
  }
  function roleModal(id) {
    const r = state.roles.find(x => x.id === id);
    showModal(r ? 'ویرایش نقش' : 'نقش جدید',`<form id="role-form" data-role-id="${esc(r?.id || '')}" class="form-grid"><div class="field"><label for="role-name">نام نقش</label><input id="role-name" name="name" required maxlength="80" value="${esc(r?.name || '')}"></div><div class="field"><label for="role-account">حساب واقعی</label><select id="role-account" name="profileId" required>${accountOptions(r?.profileId)}</select></div><div class="field wide"><label for="role-description">مسئولیت</label><textarea id="role-description" name="description" required maxlength="2000">${esc(r?.description || '')}</textarea></div>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('ذخیره روی سرور','save-role','check','primary',disabled('save_roles'))}`);
  }
  function planModal(p) {
    const selected = state.roles.find(r => ['lead','cos','chief-of-staff'].includes(r.id))?.profileId || '';
    showModal('درخواست طرح از CoS',`<form id="plan-form" data-project-id="${esc(p.id)}"><p>حساب انتخاب‌شده هدف و معیار پروژه را می‌خواند و طرح JSON واقعی تولید می‌کند. وضعیت درخواست در تسک‌ها و سند پروژه ثبت می‌شود.</p><div class="field"><label for="planner-account">حساب برنامه‌ریز Codex</label><select id="planner-account" name="profileId" required>${accountOptions(selected,'codex')}</select></div><p class="source-note">CoS فقط با Codex و به‌صورت فقط‌خواندنی پشتیبانی می‌شود. تولید طرح به‌معنی تأیید یا شروع اجرا نیست.</p>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('ارسال درخواست واقعی','send-plan','spark','primary',disabled('plan') || !state.accounts.some(a=>a.provider==='codex'))}`);
  }
  function startModal(p) {
    showModal('شروع اجرای پروژه',`<form id="start-form" data-project-id="${esc(p.id)}" data-version="${esc(p.plan?.version)}"><h3>${esc(p.name)}</h3><p>نسخه ${n(p.plan?.version)} طرح تأییدشده اجرا می‌شود. هر عامل در ورک‌تری اختصاصی کار می‌کند؛ وابستگی‌ها پس از پذیرش خروجی قبلی ادامه می‌یابند.</p><div class="field"><label for="concurrency">حداکثر اجرای هم‌زمان</label><select id="concurrency" name="maxConcurrency"><option value="1">۱ عامل</option><option value="2">۲ عامل</option></select></div>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('شروع کار واقعی','send-start','play','primary',disabled('start'))}`);
  }
  function confirmModal(action,p,t) {
    const labels = { 'approve-plan': ['تأیید طرح','تأیید نسخهٔ فعلی طرح اجازهٔ شروع را می‌دهد؛ اجرا با دکمهٔ شروع انجام می‌شود.'], cancel: ['درخواست توقف','فقط پردازش قابل کنترل این تسک متوقف می‌شود. اگر توقف قابل اجرا نباشد، سرور وضعیت نامشخص یا محدودیت را گزارش می‌کند.'], integrate: ['ادغام خصوصی','commitهای دقیق پذیرفته‌شده در ورک‌تری ادغام جدا قرار می‌گیرند. پس از آن، معیارهای تحویل همچنان باید بررسی شوند.'] };
    const [title,text] = labels[action];
    showModal(title,`<form id="confirm-form" data-action="${action}" data-project-id="${esc(p?.id || '')}" data-version="${esc(p?.plan?.version || '')}" data-task-id="${esc(t?.id || '')}"><h3>${esc(t?.title || p?.name)}</h3><p>${text}</p>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn(title,'confirm-action',action === 'cancel' ? 'close' : 'check','primary',!!pending || !current())}`);
  }
  async function diffModal(t) {
    showModal('Diff واقعی',`<p>در حال خواندن Diff نسبت به مبنای ثبت‌شده…</p>${errorSlot()}`,btn('بستن','close','close'),{taskId:t.id});
    try {
      const data = await requestAction('diff',{taskId:t.id});
      if (!modal.open || modal.dataset.taskId !== t.id) return;
      if (!data || typeof data.text !== 'string' || !data.artifact?.digest) throw new Error('سرور Diff و artifact معتبر برنگرداند.');
      diffCache.set(t.id,data);
      showModal('بازبینی خروجی واقعی',`<h3 dir="auto">${esc(t.title)}</h3>${artifactView(data.artifact)}<pre class="response-box diff-box" dir="ltr">${esc(data.text || 'Diff خالی است؛ تغییری در این مبنا ثبت نشده است.')}</pre><p id="diff-warning" class="error"></p><form id="review-form" data-task-id="${esc(t.id)}" data-digest="${esc(data.artifact.digest)}"><div class="field"><label for="review-reason">دلیل پذیرش یا رد و نتیجهٔ بررسی معیارها</label><textarea id="review-reason" name="reason" required maxlength="4000" rows="3"></textarea></div><p class="source-note">این تصمیم پذیرش دستی است. صحت نتیجه باید با معیار پروژه سنجیده شود؛ پاسخ مدل و موفقیت فنی به‌تنهایی کافی نیست.</p>${errorSlot()}</form>`,`${btn('بستن','close','close')}${btn('رد خروجی','reject','close','danger',t.readOnly || disabled('review'))}${btn('پذیرش دستی خروجی','accept','check','primary',t.readOnly || disabled('review'))}`,{taskId:t.id,digest:data.artifact.digest});
      validateDiffModal();
    } catch (e) { if (modal.open && modal.dataset.taskId === t.id) modal.querySelector('#form-error').textContent = e.message; }
  }
  function validateDiffModal() {
    const t = task(modal.dataset.taskId), digest = modal.dataset.digest;
    if (!digest) return;
    const same = !!t && t.artifact?.digest === digest;
    const warning = modal.querySelector('#diff-warning'); if (warning) warning.textContent = same ? '' : 'خروجی فعلی با Diff نمایش‌داده‌شده تطبیق ندارد. وضعیت را تازه بخوانید و Diff را دوباره بررسی کنید.';
    modal.querySelectorAll('[data-act="accept"],[data-act="reject"]').forEach(el => { el.disabled = !same || !!t?.readOnly || disabled('review'); });
  }
  function formData(id) {
    const form = modal.querySelector(`#${id}`); if (!form || !form.reportValidity()) return null;
    return { form, values: Object.fromEntries(new FormData(form)) };
  }
  async function formAction(action,args,onSuccess) {
    const err = modal.querySelector('#form-error'); if (err) err.textContent = '';
    try { const data = await requestAction(action,args); if (onSuccess) onSuccess(data); await refreshState(true); }
    catch (e) { if (modal.open && modal.querySelector('#form-error')) modal.querySelector('#form-error').textContent = e.message; else { actionError=e.message; render(); } }
  }
  async function requestAction(action,args = {}) {
    if (pending) throw new Error('یک درخواست در حال انجام است.');
    if (!current()) throw new Error('برای اقدام، ابتدا وضعیت تازه و نشست معتبر لازم است.');
    if (!capable(action)) throw new Error('این اقدام در محیط فعلی پشتیبانی نمی‌شود.');
    const previousButtons = new Map([...modal.querySelectorAll('button')].map(el => [el,el.disabled]));
    pending = action; actionError = ''; render();
    modal.querySelectorAll('button:not([data-act="close"])').forEach(el => { el.disabled = true; });
    try {
      const response = await fetch('/api/action',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...args}),signal:AbortSignal.timeout(30000)});
      let result; try { result = await response.json(); } catch { throw new Error(`پاسخ API معتبر نبود (${response.status}).`); }
      if (!response.ok || result?.ok !== true) throw new Error(result?.error || `اقدام ناموفق بود (${response.status}).`);
      if (result.message) toast(result.message);
      return result.data;
    } catch (e) {
      if (e.name === 'TimeoutError' || e.name === 'AbortError' || e instanceof TypeError) throw new Error('پاسخ قطعی درخواست دریافت نشد. وضعیت را تازه بخوانید؛ درخواست را خودکار تکرار نکردیم.');
      throw e;
    } finally { pending=''; render(); previousButtons.forEach((wasDisabled,el)=>{if(modal.contains(el))el.disabled=wasDisabled;}); validateDiffModal(); }
  }
  async function refreshState(force = false) {
    if (readBusy || (!force && document.hidden)) return;
    readBusy = true;
    try {
      const response = await fetch('/api/state',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(8000)});
      if ([401,403].includes(response.status)) throw new Error('نشست خصوصی معتبر نیست؛ برنامه را از مسیر اصلی ویندوز دوباره باز کنید.');
      const data = await response.json();
      if (!response.ok || data.ok !== true) throw new Error(data.error || 'خواندن وضعیت ناموفق بود.');
      if (!['accounts','roles','projects','tasks','events'].every(k => Array.isArray(data[k]))) throw new Error('ساختار وضعیت با قرارداد برنامه تطبیق ندارد.');
      const signature = JSON.stringify({...data,readAt:null}); const changed = signature !== stateSignature || !connected || loading;
      state = {...data,errors:arr(data.errors),capabilities:data.capabilities || {}};
      connected=true; loading=false; lastReceivedAt=Date.now(); connectionError=''; stateSignature=signature;
      if (changed || force) render(); else { const timeEl=root.querySelector('.live-badge small'); if(timeEl)timeEl.textContent=date(state.readAt); }
    } catch (e) { connected=false; loading=false; connectionError=e.message || 'اتصال به API برقرار نشد.'; render(); }
    finally { readBusy=false; const refreshButton=root.querySelector('.live-badge');if(refreshButton)refreshButton.disabled=false; }
  }
  async function pickFolder() {
    if (!window.chrome?.webview) { modal.querySelector('#project-path')?.focus(); return; }
    const reqId = crypto.randomUUID();
    const promise = new Promise((resolve,reject) => {
      const timer=setTimeout(()=>{nativeRequests.delete(reqId);reject(new Error('انتخاب پوشه پاسخ نداد. مسیر را دستی وارد کنید.'));},60000);
      nativeRequests.set(reqId,{resolve,reject,timer});
    });
    try {
      window.chrome.webview.postMessage(JSON.stringify({action:'pick_folder',reqId}));
      const result=await promise; if(result.ok !== true)throw new Error(result.message || 'انتخاب پوشه انجام نشد.');
      const input=modal.querySelector('#project-path'); if(input && typeof result.data?.path === 'string')input.value=result.data.path;
    } catch(e) { const err=modal.querySelector('#form-error'); if(err)err.textContent=e.message; }
  }
  if (window.chrome?.webview) window.chrome.webview.addEventListener('message',event=>{
    let result=event.data; if(typeof result === 'string')try{result=JSON.parse(result);}catch{return;}
    const request=nativeRequests.get(result?.reqId); if(!request)return;
    clearTimeout(request.timer); nativeRequests.delete(result.reqId); request.resolve(result);
  });
  async function handleAction(action,el) {
    const p=project(el.dataset.projectId),t=task(el.dataset.taskId);
    if(action==='close'){closeModal();return;}
    if(action==='menu'){menuOpen=!menuOpen;render();return;}
    if(action==='refresh'){await refreshState(true);return;}
    if(action==='dismiss-error'){actionError='';render();return;}
    if(action==='close-detail'){selectedTaskId=null;render();return;}
    if(action==='new-project'){projectModal(el.dataset.repoUrl || '',el.dataset.repoBranch || '');return;}
    if(action==='pick-folder'){await pickFolder();return;}
    if(action==='new-role'||action==='edit-role'){roleModal(el.dataset.roleId);return;}
    if(action==='plan'&&p){planModal(p);return;}
    if(action==='start'&&p){startModal(p);return;}
    if(['approve-plan','cancel','integrate'].includes(action)&&(p||t)){confirmModal(action,p,t);return;}
    if(action==='diff'&&t){await diffModal(t);return;}
    if(action==='create-project'){
      const f=formData('project-form');if(!f)return;const v=f.values;
      const args={name:v.name.trim(),path:v.path.trim(),goal:v.goal.trim(),criteria:v.criteria.trim()};
      if(v.repoUrl.trim())args.repo={url:v.repoUrl.trim(),branch:v.branch.trim()};
      await formAction('create_project',args,data=>{closeModal();if(data?.id){pref.projectId=data.id;pref.view='project';pref.tab='document';savePref();}toast('پروژه روی سرور ثبت شد؛ کاری شروع نشده است.');});return;
    }
    if(action==='save-role'){
      const f=formData('role-form');if(!f)return;const v=f.values,id=f.form.dataset.roleId || 'role-'+crypto.randomUUID();
      const next={id,name:v.name.trim(),description:v.description.trim(),profileId:v.profileId},roles=state.roles.map(r=>r.id===id?{...r,...next}:{...r});if(!roles.some(r=>r.id===id))roles.push(next);
      await formAction('save_roles',{roles},()=>{closeModal();toast('تخصیص نقش روی سرور ذخیره شد.');});return;
    }
    if(action==='send-plan'){
      const f=formData('plan-form');if(!f)return;
      await formAction('plan',{projectId:f.form.dataset.projectId,profileId:f.values.profileId},data=>{closeModal();pref.tab='document';selectedTaskId=data?.id || null;savePref();toast('درخواست واقعی برنامه‌ریز ثبت شد؛ نتیجه هنوز پذیرفته نیست.');});return;
    }
    if(action==='send-start'){
      const f=formData('start-form');if(!f)return;const latest=project(f.form.dataset.projectId);
      if(!latest?.plan?.approved||String(latest.plan.version)!==f.form.dataset.version){modal.querySelector('#form-error').textContent='نسخهٔ طرح تغییر کرده است. نسخهٔ جاری را دوباره بررسی کنید.';return;}
      await formAction('start',{projectId:latest.id,maxConcurrency:Number(f.values.maxConcurrency)},()=>{closeModal();pref.tab='tasks';savePref();toast('درخواست شروع ثبت شد؛ وضعیت واقعی در تسک‌ها نمایش داده می‌شود.');});return;
    }
    if(action==='confirm-action'){
      const f=formData('confirm-form');if(!f)return;const a=f.form.dataset.action,pid=f.form.dataset.projectId;
      if(a==='approve-plan'){
        const latest=project(pid);if(String(latest?.plan?.version)!==f.form.dataset.version){modal.querySelector('#form-error').textContent='نسخهٔ طرح تغییر کرده؛ طرح جاری را بررسی کنید.';return;}
        await formAction('approve_plan',{projectId:pid,version:latest.plan.version},()=>{closeModal();toast('نسخهٔ طرح روی سرور تأیید شد؛ شروع جداگانه است.');});
      }else if(a==='cancel')await formAction('cancel',{taskId:f.form.dataset.taskId},data=>{
        if(data?.supported===false||data?.stopped===false)showModal('توقف تأیید نشده',`<p class="error">${esc(data.error || data.message || 'پردازش قابل کنترل نبود؛ توقف تأیید نشد.')}</p><p class="source-note">وضعیت تسک را بررسی کنید. ارسال دوباره یا ادعای توقف انجام نمی‌شود.</p>`,btn('بستن','close','close'));
        else{closeModal();toast('نتیجهٔ درخواست توقف را در وضعیت تسک بررسی کنید.');}
      });
      else if(a==='integrate')await formAction('integrate',{projectId:pid},data=>showModal('نتیجهٔ ادغام خصوصی',integrationView(data),btn('بستن','close','close')));
      return;
    }
    if(action==='accept'||action==='reject'){
      const f=formData('review-form');if(!f)return;const t=task(f.form.dataset.taskId);
      if(!t||t.readOnly||t.artifact?.digest!==f.form.dataset.digest){modal.querySelector('#form-error').textContent='خروجی تغییر کرده یا فقط‌خواندنی است؛ Diff جاری را دوباره بخوانید.';return;}
      await formAction('review',{taskId:t.id,accepted:action==='accept',reason:f.values.reason.trim()},()=>{closeModal();toast(action==='accept'?'پذیرش دستی برای خروجی مشخص ثبت شد.':'رد خروجی ثبت شد؛ ارسال دوباره خودکار انجام نمی‌شود.');});return;
    }
    if(action==='git-status'&&p){try{const data=await requestAction('git_status',{projectId:p.id});gitCache.set(p.id,{data,at:new Date().toISOString()});render();}catch(e){actionError=e.message;render();}return;}
    if(action==='github-read'){
      try{const data=await requestAction('github_repos');if(data?.available===false)throw new Error(data.error||data.message||'GitHub CLI یا ورود معتبر در دسترس نیست.');
        const repositories=Array.isArray(data)?data: data?.repositories || data?.repos;if(!Array.isArray(repositories))throw new Error('پاسخ مخزن‌های GitHub معتبر نیست.');
        github={status:'read',repositories,error:'',readAt:data?.readAt || new Date().toISOString(),login:data?.login || ''};
      }catch(e){github={status:'error',repositories:[],error:e.message,readAt:null,login:''};}render();
    }
  }
  document.addEventListener('click',event=>{
    const el=event.target.closest('button');if(!el||el.disabled)return;
    if(el.dataset.view){setView(el.dataset.view);return;}
    if(el.dataset.project){openProject(el.dataset.project);return;}
    if(el.dataset.tab){pref.tab=el.dataset.tab;savePref();render();return;}
    if(el.dataset.filter){taskFilter=el.dataset.filter;render();return;}
    if(el.dataset.task){const t=task(el.dataset.task);if(!t)return;if(pref.view!=='project'||pref.projectId!==t.projectId)openProject(t.projectId,t.id);else{selectedTaskId=t.id;render();}return;}
    if(el.dataset.act)handleAction(el.dataset.act,el).catch(e=>{actionError=e.message;render();});
  });
  document.addEventListener('input',event=>{
    if(event.target.id!=='task-search')return;search=event.target.value;const caret=event.target.selectionStart;render();const input=document.getElementById('task-search');input?.focus();try{input?.setSelectionRange(caret,caret);}catch{}
  });
  document.addEventListener('submit',event=>{if(modal.contains(event.target))event.preventDefault();});
  modal.addEventListener('cancel',()=>{modal.dataset.taskId='';modal.dataset.digest='';});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshState(true);});
  render(); refreshState(); setInterval(()=>refreshState(),3000);
  window.TENX_AGENTS = Object.freeze({getState:()=>structuredClone(state),getPresentation:()=>structuredClone(pref),refresh:()=>refreshState(true)});
})();
