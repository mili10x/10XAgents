(() => {
  'use strict';
  const root = document.getElementById('app');
  const modal = document.getElementById('modal');
  const PREF_KEY = '10xagents-presentation-v1';
  const views = { overview: 'داشبورد', conversations: 'گفتگوها', outputs: 'خروجی‌ها', projects: 'پروژه‌ها', project: 'فضای پروژه', roles: 'تیم ایجنت‌ها', accounts: 'حساب‌ها', access: 'دسترسی‌ها', github: 'GitHub' };
  const icons = {
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
    agents: '<circle cx="12" cy="5" r="2"/><circle cx="5" cy="18" r="2"/><circle cx="19" cy="18" r="2"/><path d="M12 7v4M5 16v-5h14v5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>', chevron: '<path d="m14 7-5 5 5 5"/>',
    chat: '<path d="M21 11a8 8 0 0 1-8 8H6l-4 3V11a9 9 0 0 1 19 0Z"/><path d="M7 10h10M7 14h6"/>',
    mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"/>',
    send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
    github: '<path d="M9 21v-4c-4 1-4-2-6-2m12 6v-4c0-1 .2-2-1-3 4-.5 5-2 5-5 0-1-.3-2-1-3 .3-1 .3-2 0-3-2 0-3 1-3 1a11 11 0 0 0-6 0S8 3 6 3c-.3 1-.3 2 0 3-.7 1-1 2-1 3 0 3 1 4.5 5 5-1 1-1 2-1 3v4"/>',
    spark: '<path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5Z"/>',
    doc: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z"/><path d="M14 3v6h6M8 13h8M8 17h6"/>',
    code: '<path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 20"/>',
    activity: '<path d="M2 12h5l3-8 4 16 3-8h5"/>', check: '<path d="m5 12 4 4L19 6"/>',
    circle: '<circle cx="12" cy="12" r="8"/>', close: '<path d="m6 6 12 12M6 18 18 6"/>',
    link: '<path d="m10 13 4-4m-5 7-2 2a4 4 0 0 1-6-6l3-3a4 4 0 0 1 6 0m4 6a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-2 2"/>',
    play: '<path d="m8 5 11 7-11 7Z"/>', lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    edit: '<path d="M4 20h4l11-11-4-4L4 16v4ZM13 7l4 4"/>',
    list: '<path d="M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1"/>', menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    refresh: '<path d="M20 6v5h-5M4 18v-5h5M5 8a8 8 0 0 1 13-3l2 3M4 16l2 3a8 8 0 0 0 13-3"/>'
  };
  const ico = name => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${icons[name] || icons.circle}</svg>`;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const n = value => Number(value || 0).toLocaleString('fa-IR');
  const arr = value => Array.isArray(value) ? value : [];
  const date = value => Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('fa-IR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tehran' }) : '—';
  const safeUrl = value => { try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) ? url.href : ''; } catch { return ''; } };
  let pref = { view: 'overview', projectId: null, tab: 'tasks', conversationId: null };
  try {
    const saved = JSON.parse(localStorage.getItem(PREF_KEY));
    if (saved && views[saved.view]) pref.view = saved.view;
    if (typeof saved?.projectId === 'string') pref.projectId = saved.projectId;
    if (typeof saved?.conversationId === 'string') pref.conversationId = saved.conversationId;
    if (['execution', 'outputs', 'tasks', 'document', 'team', 'activity', 'git'].includes(saved?.tab)) pref.tab = saved.tab;
  } catch {}
  if(new URLSearchParams(location.search).get('view')==='accounts')pref.view='accounts';
  // All operational data comes from the authenticated runtime. Preferences contain no missions or reviews.
  let state = { accounts: [], roles: [], projects: [], tasks: [], events: [], conversations: [], autonomousRuns: [], conversationCapabilities: {}, capabilities: {}, errors: [] };
  let connected = false, loading = true, lastReceivedAt = 0, connectionError = '', actionError = '', pending = '', readBusy = false;
  let menuOpen = false, selectedTaskId = null, taskFilter = 'all', search = '', toastTimer, stateSignature = '';
  const diffCache = new Map(), gitCache = new Map(), nativeRequests = new Map();
  let accountOverview = null;
  const accountProbes = new Map();
  let github = { status: 'unread', repositories: [], error: '', readAt: null, login: '' };
  let access = {status:'unread',sites:[],error:'',readAt:null},accessSelected='',accessPath='',accessListing=null,accessTest=null;
  const DEFAULT_MODEL = 'gpt-5.6-sol';
  const GPT6_MODELS = [{model:'gpt-6.1-sol',displayName:'GPT 6.1 SOL'},{model:'gpt-6-sol',displayName:'GPT 6 SOL'},{model:'gpt-6-astra',displayName:'GPT 6 ASTRA'},{model:'gpt-6-luna',displayName:'GPT 6 LUNA'}];
  const modelsByAccount = new Map(), conversationDetails = new Map(), chatDrafts = new Map(), conversationReadFailures = new Map();
  let chatSelection = { profileId: '', model: DEFAULT_MODEL, projectId: null, autoRun: false };
  let chatError = '', chatReading = false, chatSending = false, modelRequest = 0, recording = null, chatPrimed = false;
  const autonomousReceipts = new Map(), selectedAutonomousRuns = new Map(), autonomousCoordinators = new Map();
  const outputFilters = {projectId:'',runId:'',query:''}, downloadingOutputs = new Set();
  const AUTO_RECEIPTS_KEY = '10xagents-autonomous-transport-receipts-v1';
  // Only transport correlation IDs survive a page reload; API state remains the authority for every run.
  try{for(const entry of arr(JSON.parse(sessionStorage.getItem(AUTO_RECEIPTS_KEY))))if(typeof entry.projectId==='string'&&/^[a-f0-9-]{36}$/i.test(entry.requestId))autonomousReceipts.set(entry.projectId,{requestId:entry.requestId,uncertain:true});}catch{}
  const project = id => state.projects.find(p => p.id === (id || pref.projectId));
  const task = id => state.tasks.find(t => t.id === id);
  const account = id => state.accounts.find(a => a.id === id);
  const owner = t => t.profileId || autonomousAgentFor(t)?.profileId || state.roles.find(r => r.id === t.roleId)?.profileId || '';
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
  const autonomousRunsFor = p => arr(state.autonomousRuns).filter(r=>r.projectId===p?.id).sort((a,b)=>(Date.parse(b.createdAt)||0)-(Date.parse(a.createdAt)||0));
  function autonomousRunFor(p) {const runs=autonomousRunsFor(p),selected=selectedAutonomousRuns.get(p?.id);return runs.find(r=>r.id===selected)||runs[0]||null;}
  function autonomousAgentFor(t) {for(const run of arr(state.autonomousRuns).filter(r=>r.projectId===t.projectId)){const agent=arr(run.agents).find(a=>a.id===(t.agentId||t.roleId));if(agent)return agent;}return null;}
  const taskRoleName = t => autonomousAgentFor(t)?.name || state.roles.find(r=>r.id===t.roleId)?.name || t.roleId || 'نقش ثبت نشده';
  const automaticallyVerified = t => ['response_ready','accepted'].includes(t.status)&&!t.error&&t.verification?.kind==='automated-output'&&t.verification.status==='passed'&&!(t.artifact?.digest&&t.verification.artifactDigest&&t.artifact.digest!==t.verification.artifactDigest)&&!(t.artifact?.head&&t.verification.commit&&t.artifact.head!==t.verification.commit);
  const cancelSupported = t => t.provider === 'codex' ? state.capabilities.cancelOwnedCodex !== false : t.provider === 'antigravity' ? state.capabilities.cancelAntigravity === true : false;
  function status(t) {
    if (t.roleId === 'cos' && t.status === 'response_ready') {
      const plan = project(t.projectId)?.plan;
      if (plan?.version === t.planVersion && plan.status === 'ready') return { label: plan.approved ? 'سند تأییدشده' : 'سند آمادهٔ تأیید', type: 'neutral', icon: 'doc' };
      return { label: 'سند نسخهٔ پیشین / بررسی', type: 'neutral', icon: 'doc' };
    }
    if (accepted(t)) return { label: 'پذیرفته‌شدهٔ دستی', type: 'green', icon: 'check' };
    if (automaticallyVerified(t)) return { label: 'خروجی بررسی‌شده', type: 'verified', icon: 'check' };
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
  function setView(view) { if(view!=='conversations')stopRecording(false);pref.view = view; menuOpen = false; savePref(); render();if(view==='conversations')openChat();if(view==='access')readAccessSites(); }
  function openProject(id, taskId = null) {
    if (!project(id)) return;stopRecording(false); pref.projectId = id; pref.view = 'project'; pref.tab = !taskId&&(autonomousRunFor(project(id))||autonomousReceipts.has(id))?'execution':'tasks'; selectedTaskId = taskId;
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
    const scope = `${pref.view}:${pref.projectId}:${pref.tab}:${pref.conversationId}`;
    const scroll = root.dataset.scope === scope ? root.querySelector('.main-scroll')?.scrollTop || 0 : 0;
    const chatScroll=root.querySelector('.chat-messages'),chatTop=chatScroll?.scrollTop||0,chatBottom=chatScroll?chatScroll.scrollHeight-chatScroll.scrollTop-chatScroll.clientHeight<80:true;
    const focusedId=['chat-text','output-search','access-path'].includes(document.activeElement?.id)?document.activeElement.id:null,caret=focusedId?document.activeElement.selectionStart:null;
    const nav = [['overview','grid','داشبورد'], ['conversations','chat','گفتگوها'], ['outputs','doc','خروجی‌ها'], ['projects','folder','پروژه‌ها'], ['roles','agents','ایجنت‌ها'], ['accounts','link','حساب‌ها'], ['access','lock','دسترسی‌ها'], ['github','github','GitHub']];
    root.innerHTML = `<div class="shell ${menuOpen ? 'nav-open' : ''}">
      <aside class="sidebar"><div class="brand"><span class="brand-mark"><img src="/app-icon.png" alt="" aria-hidden="true"></span><div class="brand-text"><strong>10XAgents</strong><small>فضای کار خصوصی</small></div></div>
      ${btn('پروژه جدید', 'new-project', 'plus', 'workspace-chip', disabled('create_project'))}
      <nav class="nav" aria-label="ناوبری اصلی">${nav.map(([v,i,label]) => `<button type="button" class="nav-btn ${pref.view === v ? 'active' : ''}" data-view="${v}" title="${label}">${ico(i)}<span>${label}</span>${v === 'accounts' ? `<span class="nav-count">${n(state.accounts.length)}</span>` : ''}</button>`).join('')}</nav>
      <div class="sidebar-bottom"><button type="button" class="profile-link" data-view="accounts" title="مدیریت حساب‌ها">${ico('link')}<span><strong>مدیریت حساب‌ها</strong><small>در خود 10XAgents</small></span></button><div class="local-indicator"><i class="dot ${current() ? '' : 'offline'}"></i><span>${current() ? 'منبع متصل' : 'وضعیت تازه در دسترس نیست'}</span>${ico('lock')}</div></div></aside>
      <div class="main"><header class="topbar"><div class="breadcrumb"><button type="button" class="menu-toggle" data-act="menu" aria-label="باز کردن منو">${ico('menu')}</button>${ico(pref.view === 'project' ? 'folder' : 'grid')}<strong dir="auto">${esc(pref.view === 'project' ? p?.name || 'پروژه' : views[pref.view])}</strong></div><div class="top-actions"><span class="prototype-label">نسخه خصوصی</span><button type="button" class="live-badge ${current() ? 'connected' : 'stale'}" data-act="refresh" ${readBusy ? 'disabled' : ''} title="خواندن وضعیت">${ico('refresh')}<span>${loading ? 'خواندن…' : current() ? 'متصل' : 'قطع / کهنه'}</span><small>${date(state.readAt)}</small></button></div></header>
      ${connectionNotice()}${actionError ? `<div class="connection-alert" role="alert">${esc(actionError)}${btn('بستن', 'dismiss-error', 'close')}</div>` : ''}
      <main class="content workspace-content">${pref.view === 'conversations' ? conversationsView() : pref.view === 'project' && p ? projectView(p) : `<div class="main-scroll overview-scroll">${pref.view === 'outputs' ? outputArchive() : pref.view === 'accounts' ? accountsView() : pref.view === 'access' ? accessView() : pref.view === 'roles' ? rolesView() : pref.view === 'github' ? githubView() : pref.view === 'projects' ? projectsView() : overviewView()}</div>`}</main>
      <footer class="workspace-footer"><span><i class="dot ${current() ? '' : 'offline'}"></i>${pending ? 'درخواست: ' + esc(pending) : 'وضعیت از API واقعی'}<b>·</b>${date(state.readAt)}</span><span>${ico('lock')}پایان پاسخ ≠ پذیرش نتیجه</span></footer></div></div>`;
    root.dataset.scope = scope; const scroller = root.querySelector('.main-scroll'); if (scroller) scroller.scrollTop = scroll;
    const chatNext=root.querySelector('.chat-messages');if(chatNext)chatNext.scrollTop=chatBottom?chatNext.scrollHeight:chatTop;
    if(focusedId){const input=root.querySelector('#'+focusedId);input?.focus();try{input?.setSelectionRange(caret,caret);}catch{}}
    if (modal.open && modal.dataset.taskId) validateDiffModal();
  }
  function head(title, subtitle, actions = '') { return `<div class="overview-heading"><div><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div><div class="controls-row">${actions}</div></div>`; }
  function section(title, count, body, actions = '') { return `<section class="overview-section"><header class="section-bar"><div><h2>${esc(title)}</h2>${count == null ? '' : `<span>${n(count)}</span>`}</div>${actions}</header>${body}</section>`; }
  function projectTable() {
    if (!state.projects.length) return empty('هنوز پروژه‌ای ثبت نشده است. پروژه را با مسیر Git، هدف و معیار تحویل بسازید.');
    return `<div class="data-scroll"><table class="data-table projects-table"><thead><tr><th>پروژه / مسیر</th><th>طرح / اجرا</th><th>تسک</th><th>اجرا</th><th>بازبینی دستی</th><th>پذیرش دستی</th></tr></thead><tbody>${state.projects.map(p => {
      const ts = workersFor(p);
      return `<tr><td><button type="button" class="cell-link" data-project="${esc(p.id)}">${ico('folder')}<span><strong dir="auto">${esc(p.name)}</strong><small class="code-label">${esc(p.path)}</small></span></button></td><td>${esc(autonomousRunFor(p)?autonomousStatus(autonomousRunFor(p).status).label:planLabel(p.plan))}</td><td>${n(ts.length)}</td><td class="running">${n(ts.filter(t => ['running','preparing'].includes(t.status)).length)}</td><td class="review">${n(ts.filter(t => t.status === 'response_ready' && !accepted(t)).length)}</td><td class="green">${n(ts.filter(accepted).length)}</td></tr>`;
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
    const metrics = [[state.projects.length,'پروژه'],[state.accounts.length,'حساب'],[active.length,'در اجرا'],[waiting.length,'بازبینی دستی'],[blocked.length,'نیازمند اقدام'],[done.length,'پذیرش دستی']];
    const summary = `<div class="system-summary">${metrics.map(([value,label]) => `<div><span class="summary-value">${n(value)}</span><span>${label}</span></div>`).join('')}</div>`;
    const queueBody = taskTable(queue) + `<p class="queue-footer">${n(queue.length)} از ${n(state.tasks.filter(t=>!accepted(t)).length)} کار؛ برای فهرست کامل، تب پروژه را باز کنید.</p>`;
    return `${head('داشبورد','دید یکپارچه به پروژه‌ها، صف کار و حساب‌های واقعی',btn('پروژه جدید','new-project','plus','primary',disabled('create_project')))}${runtimeErrors()}${summary}<div class="system-compact">${section('ارکستریشن پروژه‌ها',state.projects.length,projectTable())}<div class="system-glance-grid">${section('صف کار',state.tasks.filter(t=>!accepted(t)).length,queueBody)}${section('حساب‌ها',state.accounts.length,accountTable(),btn('مدیریت حساب‌ها','accounts-open','link','small'))}</div></div><p class="source-note">پایان پاسخ از پذیرش خروجی جداست. ورود ذخیره‌شده، سلامت مدل یا سهمیه را ثابت نمی‌کند.</p>`;
  }
  function projectsView() { return head('پروژه‌ها', 'هر پروژه تب، طرح و سابقهٔ مستقل دارد.', btn('پروژه جدید','new-project','plus','primary',disabled('create_project'))) + section('پروژه‌های ثبت‌شده',state.projects.length,projectTable()); }
  function accountsView() {
    const management=state.accountManagement||{},migration=management.migration;
    const migrationLabel={copying:'در حال کپی',verifying:'در حال بررسی',committing:'در حال ثبت',completed:'کامل شد',failed:'ناموفق',interrupted:'متوقف‌شده'};
    const migrationText=migration?`<p class="source-note">انتقال: ${esc(migrationLabel[migration.status]||migration.status)} · ${n(migration.profiles)} حساب · ${n(migration.files)} فایل · ${n(Math.round((migration.bytes||0)/1048576))} مگابایت${migration.error?' · '+esc(migration.error):''}</p>`:'';
    const rows=state.accounts.map(a=>{const live=arr(accountOverview?.profiles).find(x=>x.profile?.id===a.id),probe=accountProbes.get(a.id)||arr(management.probes).find(p=>p.profileId===a.id),attr=`data-profile-id="${esc(a.id)}"`;return `<tr><td><strong>${esc(a.name)}</strong><small class="code-label" dir="ltr">${esc(a.id)}</small></td><td>${esc(a.provider)}</td><td>${a.loggedIn?'ورود ذخیره‌شده':'نیازمند ورود'}${live?.isRunning?' · برنامه باز است':''}</td><td>${probe?`<span class="state-pill ${probe.available?'green':'amber'}">${probe.available?'در آخرین بررسی متصل':'در آخرین بررسی ناموفق'}</span><small>${esc(probe.source||'')} · ${date(probe.at)}${probe.error?' · '+esc(probe.error):''}</small>`:'بررسی نشده'}</td><td class="account-actions">${btn('بررسی اتصال','account-probe','refresh','small',!!pending,attr)}${btn('ورود','account-login','link','small',!!pending||!management.nativeAvailable,attr)}${btn('باز کردن','account-launch','play','small',!!pending||!management.nativeAvailable,attr)}${btn('تمرکز','account-focus','activity','small',!!pending||!management.nativeAvailable,attr)}${btn('توقف','account-stop','close','small',!!pending||!management.nativeAvailable,attr)}${btn('پوشه','account-folder','folder','small',!!pending||!management.nativeAvailable,attr)}${btn('ویرایش','account-edit','doc','small',!!pending||!management.nativeAvailable,attr)}</td></tr>`;}).join('');
    return `${head('مدیریت حساب‌ها','ورود، اتصال و پروفایل‌ها در فضای دادهٔ اختصاصی 10XAgents اداره می‌شوند.',btn('حساب جدید','account-new','plus','primary',!!pending||!management.nativeAvailable)+btn('وارد کردن حساب‌های قبلی','account-import-modal','folder','',!!pending||['copying','verifying','committing'].includes(migration?.status)))}${runtimeErrors()}<p class="source-note" dir="ltr">${esc(management.root||'')}</p>${migrationText}${section('حساب‌ها',state.accounts.length,state.accounts.length?`<div class="data-scroll"><table class="data-table accounts-table"><thead><tr><th>حساب</th><th>سرویس</th><th>وضعیت ورود</th><th>اتصال واقعی</th><th>عملیات</th></tr></thead><tbody>${rows}</tbody></table></div>`:empty('هنوز حسابی در 10XAgents ثبت نشده است.'),btn('خواندن وضعیت برنامه‌ها','account-overview','refresh','small',!!pending||!management.nativeAvailable))}<p class="source-note">«ورود ذخیره‌شده» صرفاً وجود دادهٔ احراز هویت است؛ دکمهٔ بررسی اتصال از مسیر واقعی سرویس پاسخ می‌گیرد. ورود تازه در مرورگر ایزولهٔ همان حساب تکمیل می‌شود.</p>`;
  }
  function planLabel(plan) {
    if (!plan) return 'بدون طرح';
    if (plan.error || plan.status === 'failed') return 'طرح ناموفق / نیازمند بررسی';
    if (plan.approved) return `نسخه ${n(plan.version)} تأییدشده`;
    const labels = { generating:'در حال تولید',ready:'در انتظار تأیید',invalidated:'نقش‌ها تغییر کرده؛ طرح تازه لازم است',stale:'طرح تازه لازم است' };
    return `نسخه ${n(plan.version)} · ${labels[plan.status] || plan.status || 'در انتظار تأیید'}`;
  }
  function projectView(p) {
    const ts = tasksFor(p), active = ts.some(t => ['preparing','running'].includes(t.status));
    const run=autonomousRunFor(p),receipt=autonomousReceipts.get(p.id),hasReceipt=!!run||!!receipt;
    const tabs = [['execution','اجرا و خروجی‌ها','spark'],['outputs','خروجی‌ها','doc'],['tasks','تسک‌ها','list'],['document','طرح و هدف','doc'],['team','تیم','agents'],['activity','رویدادها','activity'],['git','Git و ادغام','code']];
    return `<div class="project-tabs" role="tablist" aria-label="پروژه‌ها">${state.projects.map(x => `<button type="button" role="tab" aria-selected="${x.id === p.id}" class="project-tab ${x.id === p.id ? 'active' : ''}" data-project="${esc(x.id)}">${ico('folder')}<span dir="auto">${esc(x.name)}</span></button>`).join('')}</div>
      <div class="workbench-head"><div class="project-identity"><span class="project-icon">${ico('folder')}</span><div><h1 dir="auto">${esc(p.name)}</h1><p class="project-meta code-label">${esc(p.path)}</p></div></div><div class="controls-row">${btn(hasReceipt?'وضعیت اجرای خودکار':'اجرای خودکار از هدف',hasReceipt?'autonomous-view':'autonomous-run','spark','primary',hasReceipt?false:disabled('autonomous_run')||active||!p.goal||!p.criteria||!defaultCoordinator(p),`data-project-id="${esc(p.id)}"`)}${canCreateAutonomousRun(p)?btn('اجرای تازه از هدف','autonomous-new-run','plus','',false,`data-project-id="${esc(p.id)}"`):''}<details class="manual-run-controls"><summary>اجرای دستی</summary><div class="controls-row">${btn('طرح با CoS','plan','spark','',disabled('plan') || active || !p.goal || !p.criteria,`data-project-id="${esc(p.id)}"`)}${btn('شروع اجرا','start','play','',disabled('start') || !p.plan?.approved || active || !arr(p.plan.tasks).length,`data-project-id="${esc(p.id)}"`)}</div></details></div></div>
      <div class="workspace-tabs"><div role="tablist" aria-label="نمای پروژه">${tabs.map(([id,label,icon]) => `<button type="button" class="tab ${pref.tab === id ? 'active' : ''}" role="tab" aria-selected="${pref.tab === id}" data-tab="${id}">${ico(icon)}${label}${id === 'tasks' ? `<span>${n(ts.length)}</span>` : ''}</button>`).join('')}</div><span class="workspace-status">${esc(run?autonomousStatus(run.status).label:planLabel(p.plan))}</span></div>
      <div class="main-scroll project-scroll" role="tabpanel">${pref.tab === 'execution' ? `${btn('مشاهدهٔ خروجی‌ها · '+n(autonomousRunsFor(p).reduce((count,r)=>count+arr(r.outputs).length,0))+' فایل','output-project','doc','output-shortcut',false,`data-project-id="${esc(p.id)}"`)}${autonomousView(p)}` : pref.tab === 'outputs' ? outputArchive(p) : pref.tab === 'document' ? documentView(p) : pref.tab === 'team' ? rolesView(p) : pref.tab === 'activity' ? eventsView(p) : pref.tab === 'git' ? gitView(p) : projectTasks(p)}</div>`;
  }
  function projectTasks(p) {
    const all = tasksFor(p), filtered = all.filter(t => (taskFilter === 'all' || status(t).type === taskFilter) && (!search || `${t.title} ${t.id} ${accountName(owner(t))}`.toLowerCase().includes(search.toLowerCase())));
    const selected = all.find(t => t.id === selectedTaskId);
    return `<div class="task-toolbar"><div class="task-filters">${[['all','همه'],['running','اجرا'],['verified','بررسی خودکار'],['review','بازبینی'],['green','پذیرش دستی'],['error','خطا'],['amber','نامشخص / مسدود']].map(([id,label]) => `<button type="button" class="filter-btn ${taskFilter === id ? 'active' : ''}" data-filter="${id}">${label}</button>`).join('')}</div><div class="task-search"><input id="task-search" aria-label="جستجوی تسک‌ها" placeholder="جستجوی تسک" value="${esc(search)}"></div></div><div class="project-task-layout ${selected ? '' : 'no-detail'}"><section class="overview-section">${taskTable(filtered,false)}</section>${selected ? `<aside class="task-detail"><div class="detail-head"><h2>جزئیات تسک</h2>${btn('بستن','close-detail','close','small')}</div>${taskDetail(selected)}</aside>` : ''}</div>`;
  }
  function taskDetail(t) {
    const artifact = t.artifact, stop = !t.readOnly && ['preparing','running','unknown_delivery'].includes(t.status);
    return `<div class="detail-task">${badge(t)}<h2 dir="auto">${esc(t.title)}</h2><p>${esc(accountName(owner(t)))} · ${esc(taskRoleName(t))}</p>${t.readOnly ? '<p class="source-note">سابقهٔ واردشده فقط‌خواندنی است؛ بازبینی آن دفتر اصلی را تغییر نمی‌دهد.</p>' : ''}
      ${t.error ? `<pre class="response-box response-error">${esc(t.error)}</pre>` : ''}
      <details open><summary>ورودی</summary><pre class="response-box">${esc(t.prompt || 'ورودی ثبت نشده است.')}</pre></details><details ${t.status === 'response_ready' ? 'open' : ''}><summary>پاسخ ثبت‌شده</summary><pre class="response-box">${esc(t.response || 'هنوز پاسخی ثبت نشده است.')}</pre></details>
      <dl class="meta-list"><dt>مسیر اجرا</dt><dd dir="ltr">${esc(t.executionPath || 'ثبت نشده')}</dd><dt>شاخه</dt><dd dir="ltr">${esc(t.branch || '—')}</dd><dt>مبنای Git</dt><dd dir="ltr">${esc(t.baseCommit || '—')}</dd><dt>نسخهٔ طرح</dt><dd>${n(t.planVersion)}</dd><dt>محیط اجرا</dt><dd>${t.workspaceVerified ? 'تأیید ثبت شده' : 'تأیید ثبت نشده'}</dd><dt>وابستگی‌ها</dt><dd>${esc(arr(t.dependsOn).join('، ') || 'بدون وابستگی')}</dd></dl>
      ${artifact ? `<details><summary>خروجی Git و بررسی‌ها</summary>${artifactView(artifact)}</details>` : '<p class="source-note">خروجی Git قابل بازبینی هنوز ثبت نشده است.</p>'}
      ${t.verification?.kind==='automated-output'?`<details open class="automated-task-evidence"><summary>بررسی خودکار خروجی: ${t.verification.status==='passed'?'پاس‌شده':t.verification.status==='failed'?'ناموفق':'اثبات نشده'}</summary><p class="source-note">این بررسی فنی است؛ پذیرش تخصصی یا دستی ثبت نمی‌کند.</p><dl class="meta-list"><dt>Commit بررسی‌شده</dt><dd dir="ltr">${esc(t.verification.commit || 'ثبت نشده')}</dd><dt>Digest</dt><dd dir="ltr">${esc(t.verification.artifactDigest || 'ثبت نشده')}</dd></dl>${arr(t.verification.checks).map(c=>`<p class="check-evidence">${esc(c.name || '')} · ${esc(c.status || 'نامشخص')}<br>${esc(c.detail || '')}</p>`).join('')}</details>`:''}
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
    if(p&&(autonomousRunFor(p)||Array.isArray(p.agents)))return head('تیم همین پروژه','نقش‌ها از هدف پروژه انتخاب شده‌اند و به حساب واقعی متصل‌اند.')+autonomousTeam(autonomousRunFor(p)||{projectId:p.id,agents:p.agents,taskIds:tasksFor(p).map(t=>t.id)});
    return `${head(p ? 'تیم پروژه' : 'نقش‌های ایجنت‌ها', 'تخصیص نقش‌ها روی سرور ذخیره می‌شود.', btn('نقش جدید','new-role','plus','primary',disabled('save_roles')))}${state.roles.length ? `<div class="role-list">${state.roles.map(r => `<section class="role-row">${avatar(r.profileId)}<div><h2>${esc(r.name)}</h2><p>${esc(r.description)}</p><small>${esc(accountName(r.profileId))}${p ? ' · ' + n(tasksFor(p).filter(t => t.roleId === r.id).length) + ' تسک' : ''}</small></div>${btn('ویرایش','edit-role','agents','small',disabled('save_roles'),`data-role-id="${esc(r.id)}"`)}</section>`).join('')}</div>` : empty('هنوز نقشی ثبت نشده است. حساب واقعی را به نقش تخصیص دهید.')}`;
  }
  function defaultCoordinator(p) {
    const chosen=autonomousCoordinators.get(p?.id);
    if(account(chosen)?.provider==='codex')return chosen;
    return state.accounts.find(a=>a.id==='codex-acc-1'&&a.provider==='codex')?.id || state.accounts.find(a=>a.provider==='codex')?.id || '';
  }
  function autonomousStatus(value) {
    const labels={planning:['انتخاب تیم و برنامه‌ریزی','running'],running:['در حال اجرای کارها','running'],repairing:['ترمیم کار توسط CoS','running'],verifying:['بررسی خروجی‌های واقعی','review'],succeeded:['بررسی خودکار تکمیل شد','green'],blocked:['اجرا مسدود شده','error'],uncertain:['دریافت یا نتیجه نامشخص','amber'],cancelled:['لغو ثبت‌شده','neutral']};
    const pair=labels[value]||[value||'وضعیت ثبت نشده','amber'];return {label:pair[0],type:pair[1]};
  }
  function canCreateAutonomousRun(p) {
    if(!p||disabled('autonomous_run')||!p.goal||!p.criteria||!defaultCoordinator(p))return false;
    const runs=autonomousRunsFor(p),latest=runs[0],receipt=autonomousReceipts.get(p.id);
    if(!latest||!['succeeded','blocked','cancelled'].includes(latest.status)||runs.some(r=>['planning','running','repairing','verifying','uncertain'].includes(r.status))||tasksFor(p).some(t=>['running','preparing','unknown_delivery'].includes(t.status)))return false;
    return !receipt || (!receipt.pending&&!receipt.uncertain&&runs.some(r=>r.id===receipt.requestId));
  }
  function autonomousTeam(run) {
    const agents=arr(run.agents),ids=new Set(arr(run.taskIds));
    if(!agents.length)return empty('تیم هنوز از نتیجهٔ واقعی CoS ثبت نشده است.');
    return `<div class="autonomous-agent-list">${agents.map(a=>{
      const owned=state.tasks.filter(t=>t.projectId===run.projectId&&ids.has(t.id)&&(t.agentId===a.id||t.roleId===a.id||(!t.agentId&&!t.roleId&&t.profileId===a.profileId)));
      return `<article class="autonomous-agent"><header>${avatar(a.profileId)}<div><h3>${esc(a.name)}</h3><span>${esc(a.role || 'نقش ثبت نشده')} · ${esc(accountName(a.profileId))}</span></div></header><p>${esc(a.description)}</p><div class="agent-task-status">${owned.length?owned.map(t=>`<button type="button" data-task="${esc(t.id)}"><span>${esc(t.title)}</span><span>${badge(t)}${t.verification?.kind==='automated-output'?`<small class="automatic-task-scope">بررسی خودکار: ${t.verification.status==='passed'?'پاس‌شده':t.verification.status==='failed'?'ناموفق':'اثبات نشده'}</small>`:''}</span></button>`).join(''):'<span class="source-note">تسک اجرایی برای این نقش هنوز ثبت نشده است.</span>'}</div></article>`;
    }).join('')}</div>`;
  }
  function authenticatedOutputUrl(output) {
    if(typeof output?.url!=='string'||typeof output.taskId!=='string')return '';
    const match=/^\/api\/outputs\/([A-Za-z0-9_-]+)\/([A-Za-z0-9-]+)$/.exec(output.url);
    return match&&match[1]===output.taskId&&match[2]===(output.id||output.outputId)?output.url:'';
  }
  function outputCard(output,run) {
    const url=authenticatedOutputUrl(output),agent=arr(run.agents).find(a=>a.id===output.agentId),t=task(output.taskId);
    return `<article class="autonomous-output"><header><span class="output-symbol">${ico(['report','run-report'].includes(output.kind)?'doc':'code')}</span><div><h3>${esc(output.title || output.filename || 'خروجی ثبت‌شده')}</h3><p>${esc(agent?.name || t&&taskRoleName(t) || output.agentId || 'عامل ثبت نشده')} · ${esc(output.kind || 'نوع ثبت نشده')}</p></div></header><p class="output-filename" dir="ltr">${esc(output.filename || 'نام فایل ثبت نشده')}</p><dl class="meta-list"><dt>Commit</dt><dd dir="ltr">${esc(output.commit || 'ثبت نشده')}</dd><dt>SHA-256</dt><dd dir="ltr">${esc(output.sha256 || 'ثبت نشده')}</dd></dl><div class="output-checks">${arr(output.checks).length?output.checks.map(c=>{const labels={passed:['پاس‌شده','green'],failed:['ناموفق','error'],unproven:['اثبات نشده','amber']},pair=labels[c.status]||[c.status||'نامشخص','amber'];return `<div class="output-check"><div><strong>${esc(c.name || 'بررسی ثبت‌شده')}</strong><span class="state-pill ${pair[1]}">${esc(pair[0])}</span></div><p>${esc(c.detail || 'جزئیات بررسی ثبت نشده است.')}</p></div>`;}).join(''):'<p class="source-note">بررسی قابل استناد برای این خروجی ثبت نشده است.</p>'}</div><footer>${url?`${outputButtons(output,run,false)}`:'<span class="error">لینک معتبر احراز‌شدهٔ خروجی ثبت نشده است.</span>'}${t?`<button type="button" class="btn small" data-task="${esc(t.id)}">تسک و شواهد</button>`:''}</footer></article>`;
  }
  const outputSize = value => value>=1048576?`${(value/1048576).toLocaleString('fa-IR',{maximumFractionDigits:1})} MiB`:`${n(Math.ceil(value/1024))} KiB`;
  const outputType = o => o.kind==='run-report'?'گزارش JSON':o.kind==='run-bundle'?'بستهٔ همهٔ خروجی‌ها':/\.zip$/i.test(o.filename||'')?'ZIP':o.filename?.split('.').at(-1)?.toUpperCase()||'فایل';
  function outputRecord(runId,outputId){const run=arr(state.autonomousRuns).find(r=>r.id===runId);return {run,output:run&&[...arr(run.outputs),...(run.bundle?[run.bundle]:[])].find(o=>o.id===outputId)};}
  function outputAgent(o,r){return arr(r.agents).find(a=>a.id===o.agentId)?.name||task(o.taskId)&&taskRoleName(task(o.taskId))||o.agentId||'سیستم';}
  function outputState(o){
    if(o.availability?.status&&o.availability.status!=='available')return `<span class="state-pill error">${o.availability.status==='missing'?'فایل ناموجود':'فایل نامعتبر'}</span>`;
    if(o.kind==='run-report')return '<span class="state-pill neutral">گزارش اجرا</span>';
    const t=task(o.taskId);return accepted(t||{})?'<span class="state-pill green">پذیرش دستی</span>':`<span class="state-pill ${automaticallyVerified(t||{})?'green':'amber'}">${automaticallyVerified(t||{})?'بررسی خودکار پاس‌شده':'نیازمند بررسی'}</span><small class="output-quality">${automaticallyVerified(t||{})?'کیفیت: پذیرش دستی ثبت نشده':''}</small>`;
  }
  function outputButtons(o,r,small=true){const attrs=`data-run-id="${esc(r.id)}" data-output-id="${esc(o.id)}"`;return btn(downloadingOutputs.has(o.id)?'آماده‌سازی…':'دریافت','output-download','doc',small?'small':'primary',!current()||downloadingOutputs.has(o.id)||!!o.availability&&o.availability.status!=='available',attrs)+btn('جزئیات','output-details','list','small',false,attrs);}
  function runDelivery(r,archive=false){
    const final=arr(r.outputs).filter(o=>o.kind!=='run-report'),s=autonomousStatus(r.status),complete=r.status==='succeeded';
    return `<div class="run-delivery"><div><strong>${complete?`${n(final.length)} خروجی نهایی تحویل شده`:`${n(final.length)} خروجی موجود · تحویل کامل نشده`}</strong><p>${esc(project(r.projectId)?.name||r.projectId)} · ${date(r.createdAt)} <span class="state-pill ${s.type}">${esc(s.label)}</span></p></div><div class="controls-row">${complete?btn('دریافت همه','output-bundle','doc','small primary',disabled('autonomous_bundle'),`data-run-id="${esc(r.id)}"`):''}${archive?'':btn('مشاهده در آرشیو','output-archive','folder','small',false,`data-run-id="${esc(r.id)}" data-project-id="${esc(r.projectId)}"`)}</div>${r.bundleError||r.error?`<p class="error delivery-error">${esc(r.bundleError||r.error)}</p>`:''}</div>`;
  }
  function conversationOutputs(c){
    const runs=arr(state.autonomousRuns).filter(r=>r.conversationId===c.id&&r.projectId===c.projectId).sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt));
    return runs.map(r=>`<section class="chat-message system chat-output-delivery" aria-label="خروجی‌های این اجرا"><header><span>${ico('doc')}خروجی‌های این اجرا</span><time>${date(r.updatedAt)}</time></header>${runDelivery(r)}<div class="chat-output-list">${arr(r.outputs).map(o=>`<article class="chat-output-file"><div><strong>${esc(o.title||o.filename)}</strong><p>${esc(outputAgent(o,r))} · ${esc(outputType(o))} · ${outputSize(o.size)}</p><small dir="ltr">${esc(o.filename)}</small></div><div class="controls-row">${outputButtons(o,r)}</div></article>`).join('')||'<p class="source-note">هنوز فایل نهایی ثبت نشده است؛ پاسخ مدل جای فایل خروجی را نمی‌گیرد.</p>'}</div><p class="source-note">بررسی خودکار فایل‌ها از پذیرش دستی کیفیت جداست.</p></section>`).join('');
  }
  function outputArchive(p=null){
    const projectId=p?.id||outputFilters.projectId,runs=arr(state.autonomousRuns).filter(r=>!projectId||r.projectId===projectId).sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt));
    if(outputFilters.runId&&!runs.some(r=>r.id===outputFilters.runId))outputFilters.runId='';
    const shown=runs.filter(r=>!outputFilters.runId||r.id===outputFilters.runId),query=outputFilters.query.trim().toLowerCase();
    const rows=shown.flatMap(r=>arr(r.outputs).map(o=>({r,o}))).filter(({r,o})=>!query||`${o.title} ${o.filename} ${outputAgent(o,r)} ${project(r.projectId)?.name}`.toLowerCase().includes(query));
    return `${head('خروجی‌ها',p?`آرشیو فایل‌های نهایی ${p.name}`:'آرشیو خروجی‌های واقعی پروژه‌ها؛ فایل‌ها به همان اجرا و ایجنت متصل‌اند.')}
      <div class="output-toolbar"><div class="field"><label for="output-search">جست‌وجوی خروجی</label><input id="output-search" type="search" value="${esc(outputFilters.query)}" placeholder="عنوان، فایل یا ایجنت"></div>${p?'':`<div class="field"><label for="output-project-filter">پروژه</label><select id="output-project-filter"><option value="">همهٔ پروژه‌ها</option>${state.projects.map(x=>`<option value="${esc(x.id)}" ${projectId===x.id?'selected':''}>${esc(x.name)}</option>`).join('')}</select></div>`}<div class="field"><label for="output-run-filter">اجرا</label><select id="output-run-filter"><option value="">همهٔ اجراها</option>${runs.map(r=>`<option value="${esc(r.id)}" ${outputFilters.runId===r.id?'selected':''}>${date(r.createdAt)} · ${esc(project(r.projectId)?.name||r.projectId)} · ${esc(autonomousStatus(r.status).label)}</option>`).join('')}</select></div></div>
      <div class="archive-runs">${shown.map(r=>runDelivery(r,true)).join('')}</div>${section('فایل‌های ثبت‌شده',rows.length,rows.length?`<div class="data-scroll"><table class="data-table output-table"><thead><tr><th>خروجی / فایل</th><th>پروژه / ایجنت</th><th>اجرا</th><th>نوع / اندازه</th><th>بررسی</th><th>دریافت</th></tr></thead><tbody>${rows.map(({r,o})=>`<tr><td><strong>${esc(o.title||o.filename)}</strong><small dir="ltr">${esc(o.filename)}</small></td><td>${esc(project(r.projectId)?.name||r.projectId)}<small>${esc(outputAgent(o,r))}</small></td><td>${date(r.createdAt)}<small dir="ltr">${esc(r.id.slice(0,8))}</small></td><td>${esc(outputType(o))}<small dir="ltr">${outputSize(o.size)}</small></td><td>${outputState(o)}</td><td><div class="controls-row">${outputButtons(o,r)}</div></td></tr>`).join('')}</tbody></table></div>`:empty(query?'خروجی مطابق جست‌وجو یافت نشد.':'در این محدوده هنوز فایل نهایی ثبت نشده است.'))}<p class="source-note">آرشیو از سوابق سرور خوانده می‌شود. دانلود فایل به‌معنی پذیرش دستی کیفیت آن نیست.</p>`;
  }
  async function downloadOutput(o){
    const url=authenticatedOutputUrl(o);if(!url)throw new Error('شناسه و مسیر خروجی معتبر نیست.');if(downloadingOutputs.has(o.id))return;
    downloadingOutputs.add(o.id);render();
    try{
      const response=await fetch(url+'?verify=1',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(30000)});let result;try{result=await response.json();}catch{throw new Error('پاسخ بررسی فایل معتبر نبود.');}
      if(!response.ok||!result.ok)throw new Error(result.error||'دریافت فایل ممکن نیست.');
      if(result.data?.id!==o.id||result.data.taskId!==o.taskId||result.data.sha256!==o.sha256||result.data.size!==o.size)throw new Error('فایل با manifest انتخاب‌شده تطبیق ندارد؛ آرشیو را تازه بخوانید.');
      const link=document.createElement('a');link.href=url;link.download=o.filename;link.hidden=true;document.body.append(link);link.click();link.remove();toast('فایل بررسی شد؛ دریافت آغاز شد.');
    }finally{downloadingOutputs.delete(o.id);render();}
  }
  function autonomousView(p) {
    const runs=autonomousRunsFor(p),run=autonomousRunFor(p),receipt=autonomousReceipts.get(p.id),coordinator=run?.coordinatorProfileId||defaultCoordinator(p);
    const header=head('اجرای خودکار CoS','تیم از هدف شما انتخاب می‌شود؛ اجرا و بررسی خروجی از مسیر واقعی پروژه انجام می‌شود.',btn(run||receipt?'تازه‌خوانی وضعیت':'شروع از هدف',run||receipt?'autonomous-inspect':'autonomous-run',run||receipt?'refresh':'spark',run||receipt?'':'primary',run||receipt?readBusy:disabled('autonomous_run')||!p.goal||!p.criteria||!coordinator,`data-project-id="${esc(p.id)}"`)+(canCreateAutonomousRun(p)?btn('اجرای تازه از هدف','autonomous-new-run','plus','primary',false,`data-project-id="${esc(p.id)}"`):''));
    const goal=`<details class="autonomous-goal" ${run?'':'open'}><summary>هدف و معیار تحویل</summary><h3>هدف پروژه</h3><p class="preserve-lines">${esc(p.goal || 'هدف ثبت نشده است.')}</p><h3>معیار تحویل</h3><p class="preserve-lines">${esc(typeof p.criteria==='string'?p.criteria:arr(p.criteria).join('\n') || 'معیار ثبت نشده است.')}</p></details>`;
    if(!run)return `${header}${goal}<section class="overview-section autonomous-panel"><div class="autonomous-coordinator"><div><h2>CoS پروژه</h2><p>${esc(accountName(coordinator))} · <span dir="ltr">${DEFAULT_MODEL=== 'gpt-5.6-sol'?'GPT 5.6 SOL':esc(DEFAULT_MODEL)}</span></p></div><div class="field"><label for="autonomous-coordinator">حساب هماهنگ‌کننده</label><select id="autonomous-coordinator" data-project-id="${esc(p.id)}" ${receipt||pending?'disabled':''}><option value="">انتخاب حساب واقعی</option>${state.accounts.filter(a=>a.provider==='codex').map(a=>`<option value="${esc(a.id)}" ${a.id===coordinator?'selected':''}>${esc(a.name || a.id)}</option>`).join('')}</select></div></div>${receipt?`<div class="autonomous-receipt ${receipt.uncertain?'uncertain':''}" role="status"><strong>${receipt.uncertain?'دریافت درخواست نامشخص است':receipt.pending&&!receipt.received?'در انتظار رسید سرور':'رسید درخواست ثبت شد؛ وضعیت اجرا هنوز خوانده نشده است'}</strong><p class="code-label">${esc(receipt.requestId)}</p>${receipt.error?`<p class="error">${esc(receipt.error)}</p>`:''}<p>این شناسه حفظ شده است. تازه‌خوانی فقط وضعیت همین درخواست را بررسی می‌کند؛ ارسال دوباره خودکار انجام نمی‌شود.</p></div>`:'<p class="source-note">با فرمان شروع، CoS نقش‌های لازم را از هدف تعیین می‌کند، کارها را در ورک‌تری‌های مستقل می‌فرستد و خروجی‌ها را بررسی می‌کند. افزودن دستی نقش و تأیید دستی طرح، شرط این مسیر نیست. موجودبودن حساب به‌تنهایی سلامت مدل را ثابت نمی‌کند.</p>'}</section>`;
    const s=autonomousStatus(run.status),selectedTaskIds=new Set(arr(run.taskIds)),missing=arr(run.taskIds).filter(id=>!task(id)),tasks=state.tasks.filter(t=>t.projectId===p.id&&selectedTaskIds.has(t.id));
    if((receipt?.uncertain||receipt?.pending)&&run.id!==receipt.requestId)return `${header}<div class="autonomous-receipt uncertain" role="alert"><strong>${receipt.received?'رسید اجرای تازه دریافت شد؛ وضعیت آن هنوز خوانده نشده است':receipt.pending?'در انتظار رسید اجرای تازه':'دریافت آخرین فرمان هنوز با شناسهٔ ثبت‌شده تطبیق ندارد.'}</strong><p class="code-label">${esc(receipt.requestId)}</p><p>درخواست دوباره ارسال نمی‌شود. اجراهای قبلی این پروژه رسید این فرمان را ثابت نمی‌کنند.</p>${receipt.error?`<p class="error">${esc(receipt.error)}</p>`:''}</div><details class="autonomous-trace"><summary>سوابق اجراهای قبلی (${n(runs.length)})</summary>${runs.map(r=>`<article><strong>${date(r.createdAt)} · ${esc(autonomousStatus(r.status).label)}</strong><p class="code-label">${esc(r.id)}</p><div class="autonomous-output-grid">${arr(r.outputs).map(o=>outputCard(o,r)).join('')}</div></article>`).join('')}</details>${goal}`;
    return `${header}${runs.length>1?`<div class="autonomous-history" role="tablist" aria-label="اجراهای این پروژه">${runs.map(r=>`<button type="button" role="tab" aria-selected="${r.id===run.id}" data-autonomous-run="${esc(r.id)}" data-project-id="${esc(p.id)}" class="${r.id===run.id?'active':''}">${date(r.createdAt)} · ${esc(autonomousStatus(r.status).label)}</button>`).join('')}</div>`:''}<section class="overview-section autonomous-panel"><div class="autonomous-run-head"><div><span class="state-pill ${s.type}">${ico(s.type==='green'?'check':s.type==='error'?'close':'activity')}${esc(s.label)}</span><p>${esc(accountName(run.coordinatorProfileId))} · <span dir="ltr">${esc(run.model)}</span> · ${date(run.updatedAt)}</p></div>${run.conversationId?`<button type="button" class="btn small" data-conversation="${esc(run.conversationId)}">سند و گفتگوی CoS</button>`:''}</div><div class="autonomous-phases" aria-label="مرحلهٔ ثبت‌شدهٔ اجرا">${[['planning','تیم و طرح'],['running','تحویل به عامل‌ها'],['verifying','بررسی خروجی'],['succeeded','بررسی تکمیل‌شده']].map(([id,label])=>`<span class="${run.status===id?'active':''}" ${run.status===id?'aria-current="step"':''}>${ico(id==='succeeded'?'check':id==='verifying'?'code':id==='running'?'agents':'spark')}${label}</span>`).join('')}</div><p class="autonomous-mode">${run.executionMode==='variants'?'نسخه‌های مستقل: هر عامل خروجی جدا دارد؛ خروجی‌ها با یکدیگر ادغام نمی‌شوند.':run.executionMode==='collaborative'?'کار همکارانه با وابستگی‌های ثبت‌شدهٔ طرح.':'نوع همکاری هنوز ثبت نشده است.'}</p>${run.error?`<pre class="response-box response-error">${esc(run.error)}</pre>`:''}${run.status==='succeeded'?'<p class="automated-scope">این وضعیت نتیجهٔ بررسی‌های خودکار ثبت‌شده است. صحت رفتار تخصصی و پذیرش کاربر باید با معیار پروژه سنجیده شود؛ پاسخ مدل و موفقیت Build به‌تنهایی پذیرش کامل نیست.</p>':'<p class="source-note">موفقیت از رسید ارسال یا متن پاسخ عامل نتیجه‌گیری نمی‌شود؛ تحویل، خروجی و بررسی باید ثبت شوند.</p>'}<details class="autonomous-trace"><summary>شناسه و تشخیص‌ها (${n(arr(run.diagnostics).length)})</summary><dl class="meta-list"><dt>شناسهٔ درخواست</dt><dd dir="ltr">${esc(run.id)}</dd></dl>${arr(run.diagnostics).map(d=>`<article><strong>${esc(typeof d==='string'?'تشخیص ثبت‌شده':d.stage||d.kind||'تشخیص ثبت‌شده')}</strong><p>${esc(typeof d==='string'?d:d.message||d.error||d.detail||JSON.stringify(d))}</p>${d.at?`<time>${date(d.at)}</time>`:''}</article>`).join('')}</details></section>${goal}${section('تیم همین پروژه',arr(run.agents).length,autonomousTeam(run))}<div class="autonomous-section">${section('کارهای همین اجرا',tasks.length,taskTable(tasks,false))}${missing.length?`<p class="source-note">وضعیت ${n(missing.length)} شناسهٔ کار هنوز در snapshot تازه نیست: <span dir="ltr">${esc(missing.join(', '))}</span></p>`:''}</div><div class="autonomous-section"><div class="section-heading"><div><h2>خروجی‌های مستقل</h2><p>${n(arr(run.outputs).length)} خروجی واقعی ثبت‌شده؛ هر دریافت به manifest و hash همان خروجی متصل است.</p></div></div>${arr(run.outputs).length?`<div class="autonomous-output-grid">${run.outputs.map(o=>outputCard(o,run)).join('')}</div>`:empty('خروجی قابل دریافت هنوز ثبت نشده است. پاسخ عامل به‌تنهایی خروجی بررسی‌شده محسوب نمی‌شود.')}</div>`;
  }
  function saveAutonomousReceipts() {try{sessionStorage.setItem(AUTO_RECEIPTS_KEY,JSON.stringify([...autonomousReceipts].map(([projectId,r])=>({projectId,requestId:r.requestId}))));}catch{}}
  async function startAutonomous(p,newRun=false) {
    if(!p||(newRun?!canCreateAutonomousRun(p):autonomousRunFor(p)||autonomousReceipts.has(p.id))){pref.tab='execution';savePref();render();await refreshState(true);return;}
    if(!p.goal||!p.criteria||!defaultCoordinator(p))throw new Error('هدف، معیار تحویل و حساب CoS واقعی لازم است.');
    const receipt={requestId:crypto.randomUUID(),pending:true,uncertain:false,error:''};autonomousReceipts.set(p.id,receipt);selectedAutonomousRuns.delete(p.id);saveAutonomousReceipts();pref.tab='execution';savePref();render();
    try{const data=await requestAction('autonomous_run',{projectId:p.id,requestId:receipt.requestId,coordinatorProfileId:defaultCoordinator(p),model:DEFAULT_MODEL});if(data?.id!==receipt.requestId||data?.projectId!==p.id)throw new Error('رسید اجرا با شناسهٔ درخواست تطبیق ندارد.');receipt.received=true;await refreshState(true);}
    catch(e){receipt.pending=false;receipt.uncertain=true;receipt.error=e.message;await refreshState(true);render();}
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
    if(autonomousRunFor(p)?.executionMode==='variants'){
      const cached=gitCache.get(p.id);return `${head('Git و نسخه‌های مستقل','هر نسخه در شاخه و ورک‌تری خودش نگه داشته می‌شود.',btn('خواندن وضعیت Git','git-status','refresh','',disabled('git_status'),`data-project-id="${esc(p.id)}"`))}<section class="overview-section git-panel"><p>خروجی این اجرا چند نسخهٔ مستقل است. ادغام نسخه‌ها در یک خروجی، مسیر این اجرا نیست.</p><button type="button" class="btn" data-tab="execution">خروجی‌ها و شواهد هر نسخه</button>${cached?`<p class="source-note">زمان خواندن: ${date(cached.at)}</p><pre class="response-box" dir="ltr">${esc(JSON.stringify(cached.data,null,2))}</pre>`:'<p class="source-note">وضعیت Git هنوز خوانده نشده است.</p>'}</section>`;
    }
    return gitStateView(p) + (p.integration ? `<section class="overview-section git-panel"><h2>آخرین ادغام ثبت‌شده</h2>${integrationView(p.integration)}</section>` : '');
  }
  function integrationView(data) {
    if (!data) return '';
    return `${data.error ? `<p class="error">${esc(data.error)}</p>` : ''}<dl class="meta-list"><dt>مسیر</dt><dd dir="ltr">${esc(data.path || 'ثبت نشده')}</dd><dt>شاخه</dt><dd dir="ltr">${esc(data.branch || '—')}</dd><dt>HEAD</dt><dd dir="ltr">${esc(data.head || '—')}</dd><dt>تطابق بایت‌های پذیرفته‌شده</dt><dd>${data.contentVerified === true ? 'بررسی شد' : data.contentVerified === false ? 'ناموفق' : 'بررسی ثبت نشده'}</dd></dl><p class="source-note">این خروجی خصوصی به بررسی معیارهای پذیرش نیاز دارد و برای انتشار تأیید نشده است.</p>`;
  }
  async function readAccessSites() {
    if(access.status==='loading')return;
    access={...access,status:'loading',error:''};render();
    try {
      const response=await fetch('/api/access/sites',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(16000)});
      const result=await response.json();
      if(!response.ok||result?.ok!==true||!Array.isArray(result.data?.sites))throw new Error(result?.error||'فهرست 10xAccess معتبر نبود.');
      access={status:'read',sites:result.data.sites,error:'',readAt:result.data.readAt};
      if(!access.sites.some(site=>site.id===accessSelected)){accessSelected=access.sites[0]?.id||'';accessPath=access.sites[0]?.remotePath||'';accessListing=null;accessTest=null;}
    } catch(error){access={...access,status:'error',error:error.message||'دسترسی به 10xAccess برقرار نشد.'};}
    render();
  }
  function accessView() {
    const site=access.sites.find(item=>item.id===accessSelected);
    const credential=(enabled,stored)=>!enabled?'تعریف نشده':stored?'<span class="state-pill green">ذخیره‌شده</span>':'<span class="state-pill amber">اعتبارنامه ندارد</span>';
    const rows=access.sites.map(item=>`<tr class="${item.id===accessSelected?'selected':''}"><td><strong>${esc(item.name)}</strong><small class="code-label" dir="ltr">${esc(item.domain||item.id)}</small></td><td>${credential(item.services?.ftp,item.credentials?.ftp)}</td><td>${credential(item.services?.cpanel,item.credentials?.cpanel)}</td><td><div class="controls-row">${btn('بررسی','access-select','folder','small',false,`data-site-id="${esc(item.id)}"`)}${btn('ویرایش','access-edit','edit','small',false,`data-site-id="${esc(item.id)}"`)}</div></td></tr>`).join('');
    const listing=accessListing?.siteId===accessSelected?accessListing:null,test=accessTest?.siteId===accessSelected?accessTest:null;
    const files=listing?.success?`<div class="data-scroll"><table class="data-table"><thead><tr><th>نام</th><th>نوع</th><th>اندازه</th><th>ویرایش</th></tr></thead><tbody>${listing.items.map(item=>`<tr><td>${item.directory?`<button type="button" class="cell-link" data-act="access-folder" data-access-path="${esc(item.path)}">${ico('folder')}<span dir="auto">${esc(item.name)}</span></button>`:esc(item.name)}</td><td>${item.directory?'پوشه':'فایل'}</td><td>${item.directory?'—':n(item.size)}</td><td dir="ltr">${esc(item.modified||'—')}</td></tr>`).join('')}</tbody></table></div>${listing.truncated?'<p class="source-note">فقط ۵۰۰ مورد نخست نمایش داده شد.</p>':''}`:listing?`<p class="error" role="alert">${esc(listing.message||'خواندن پوشه ناموفق بود.')}</p>`:'';
    return `${head('دسترسی‌ها','سایت‌ها و اعتبارنامه‌ها در هستهٔ خود 10XAgents مدیریت می‌شوند؛ رمزها در Windows Credential Manager می‌مانند.',btn('خواندن زنده','access-refresh','refresh','primary',access.status==='loading')+btn('سایت جدید','access-new','plus','',!!pending))}
      ${access.status==='error'?`<div class="connection-alert" role="alert">${esc(access.error)}</div>`:''}
      ${access.status==='loading'?'<p class="source-note">در حال خواندن از هستهٔ دسترسی 10XAgents…</p>':''}
      ${access.status==='unread'?'<p class="source-note">فهرست سایت‌ها هنوز خوانده نشده است.</p>':''}
      ${access.status==='read'?section('سایت‌های متصل',access.sites.length,access.sites.length?`<div class="data-scroll"><table class="data-table"><thead><tr><th>سایت</th><th>FTP</th><th>cPanel</th><th>جزئیات</th></tr></thead><tbody>${rows}</tbody></table></div>`:empty('سایتی هنوز تعریف نشده است.')):''}
      ${site?section('اتصال و فایل‌ها',null,`<div class="access-detail"><p><strong>${esc(site.name)}</strong> <span dir="ltr">${esc(site.domain||site.id)}</span></p><div class="controls-row">${btn('بررسی FTP','access-test','refresh','small',!!pending||!site.services?.ftp,`data-service="ftp"`)}${btn('بررسی cPanel','access-test','refresh','small',!!pending||!site.services?.cpanel,`data-service="cpanel"`)}</div>${test?`<p class="${test.success?'source-note':'error'}" role="status">${test.success?'اتصال برقرار شد':'اتصال ناموفق بود'} · ${esc(test.message)} · ${date(test.checkedAt)}</p>`:''}<label class="access-path-label" for="access-path">مسیر پوشهٔ FTP</label><div class="controls-row"><input id="access-path" class="access-path-input" dir="ltr" value="${esc(accessPath)}" placeholder="${esc(site.remotePath||'/')}" aria-label="مسیر پوشهٔ FTP">${btn('فهرست فایل‌ها','access-list','folder','small',!!pending||!site.services?.ftp)}${btn('مسیر پیش‌فرض','access-default','refresh','small',!!pending||!site.services?.ftp)}</div>${listing?`<p class="source-note">${esc(listing.message||'')} · ${date(listing.readAt)}${listing.success?' · '+n(listing.count)+' مورد':''}</p>`:''}${files}</div>`) : ''}
      <p class="source-note">افزودن و ویرایش سایت در همین برنامه انجام می‌شود. رمزهای قبلی هنگام انتقال کپی شدند و در فرم نمایش داده نمی‌شوند. تست اتصال و فهرست FTP فقط خواندنی‌اند.</p>`;
  }
  function githubView() {
    return `${head('مخزن‌های GitHub','فهرست فقط با GitHub CLI و ورود موجود، به‌صورت زنده خوانده می‌شود.',btn('خواندن زنده','github-read','refresh','primary',disabled('github_repos')))}${github.status === 'unread' ? '<p class="source-note">هنوز در این نشست خواندن زنده انجام نشده است. URL مخزن را می‌توانید هنگام ایجاد پروژه دستی وارد کنید.</p>' : github.error ? `<div class="connection-alert" role="alert">${esc(github.error)}</div>` : `<p class="source-note">خواندن در ${date(github.readAt)} ${github.login ? ' · ' + esc(github.login) : ''}. این خواندن، مجوز انتشار یا امکان نوشتن را ثابت نمی‌کند.</p>`}
      ${github.status === 'read' ? section('مخزن‌های خوانده‌شده',github.repositories.length,github.repositories.length ? `<div class="data-scroll"><table class="data-table"><thead><tr><th>مخزن</th><th>شاخه</th><th>دسترسی</th><th>پروژه</th></tr></thead><tbody>${github.repositories.map(r => `<tr><td>${safeUrl(r.url) ? `<a class="repo-name" href="${esc(safeUrl(r.url))}" target="_blank" rel="noreferrer">${esc(r.nameWithOwner || r.fullName || r.name || r.url)}</a>` : esc(r.name || 'نام ثبت نشده')}</td><td dir="ltr">${esc(r.branch || r.defaultBranchRef?.name || '—')}</td><td>${r.isPrivate === true || r.visibility === 'PRIVATE' || r.visibility === 'private' ? 'خصوصی' : r.isPrivate === false || r.visibility ? 'عمومی' : 'نامشخص'}</td><td>${btn('ایجاد پروژه','new-project','plus','small',disabled('create_project'),`data-repo-url="${esc(safeUrl(r.url))}" data-repo-branch="${esc(r.branch || r.defaultBranchRef?.name || '')}"`)}</td></tr>`).join('')}</tbody></table></div>` : empty('مخزنی از خواندن زنده برنگشت.')) : ''}`;
  }
  function chatKey() { return pref.conversationId || '__new__'; }
  function chatDraft() { const key=chatKey();if(!chatDrafts.has(key))chatDrafts.set(key,{text:'',files:[],error:'',requestId:null,unknown:false});return chatDrafts.get(key); }
  function chatConversation() { return conversationDetails.get(pref.conversationId)?.data || null; }
  const conversationBusy = c => !!c && ['running','preparing','stopping','unknown_delivery'].includes(c.status);
  const modelId = m => m.model || m.id;
  const modelName = m => modelId(m) === DEFAULT_MODEL ? 'GPT 5.6 SOL' : m.displayName || modelId(m);
  function modelReady() { const catalog=modelsByAccount.get(chatSelection.profileId);return catalog?.available===true && arr(catalog.models).some(m=>modelId(m)===chatSelection.model); }
  function configurationChanged(c) { return !!c && (c.profileId!==chatSelection.profileId || c.model!==chatSelection.model || (c.projectId||null)!==(chatSelection.projectId||null) || !!c.autoRun!==!!chatSelection.autoRun); }
  function chatStatusLabel(value) { return ({idle:'آمادهٔ گفتگو',running:'در حال پردازش',preparing:'آماده‌سازی',stopping:'درخواست توقف',error:'خطای ثبت‌شده',failed:'ناموفق',unknown_delivery:'دریافت / نتیجه نامشخص',cancelled:'لغو ثبت‌شده',interrupted:'وقفهٔ تأییدشده',complete:'پاسخ ثبت‌شده',completed:'پاسخ ثبت‌شده',proposal:'پیشنهاد / اجرا نشده'})[value] || value || 'وضعیت ثبت نشده'; }
  function conversationList() {
    return arr(state.conversations).length ? state.conversations.map(c=>`<button type="button" class="conversation-item ${c.id===pref.conversationId?'active':''}" data-conversation="${esc(c.id)}"><strong>${esc(c.title || 'گفتگو')}</strong><small>${esc(typeof c.lastMessage==='string'?c.lastMessage:c.lastMessage?.text || chatStatusLabel(c.status))}</small><time>${date(c.updatedAt)}</time></button>`).join('') : '<p class="conversation-list-empty">هنوز گفتگویی ثبت نشده است.</p>';
  }
  function conversationsView() {
    const c=chatConversation(),draft=chatDraft(),busy=conversationBusy(c),catalog=modelsByAccount.get(chatSelection.profileId),changed=configurationChanged(c);
    const supported=arr(state.conversationCapabilities.brainProviders).includes(account(chatSelection.profileId)?.provider);
    const selectedModels=arr(catalog?.models),defaultExists=selectedModels.some(m=>modelId(m)===DEFAULT_MODEL);
    const missingGPT6=GPT6_MODELS.filter(m=>!selectedModels.some(actual=>modelId(actual)===m.model));
    const missingSelected=!selectedModels.some(m=>modelId(m)===chatSelection.model);
    let modelNote=!chatSelection.profileId?'حساب را انتخاب کنید.':catalog?.loading?'در حال خواندن مدل‌های واقعی حساب…':catalog?.error || (!catalog?'فهرست مدل‌های این حساب هنوز خوانده نشده است.':!modelReady()?'مدل انتخاب‌شده در این حساب در دسترس نیست؛ مدل دیگری خودکار جایگزین نمی‌شود.':'مدل از فهرست واقعی حساب انتخاب شده است.');
    if(chatSelection.profileId&&!supported)modelNote='این سرویس برای مغز گفتگو پشتیبانی نمی‌شود. حساب Codex انتخاب کنید.';
    const audio=state.conversationCapabilities.audio,voiceAvailable=audio?.available===true;
    const captureAvailable=!!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder && (window.AudioContext || window.webkitAudioContext));
    return `<section class="chat-shell"><aside class="conversation-rail"><header><h2>گفتگوها</h2>${btn('جدید','chat-new','plus','small',chatSending)}</header><div class="conversation-items">${conversationList()}</div><p class="conversation-rail-note">تاریخچه در محیط خصوصی ذخیره می‌شود.</p></aside><div class="chat-workspace">
      <header class="chat-head"><div><span class="chat-eyebrow">${ico('spark')}مغز سیستم</span><h1>${esc(c?.title || 'گفتگوی جدید')}</h1><p class="chat-state">${esc(c?chatStatusLabel(c.status):'حساب، مدل و زمینه را انتخاب کنید')}</p></div><div class="controls-row">${btn('تازه‌خوانی','chat-refresh','refresh','small',chatReading)}${busy?btn('درخواست توقف','chat-stop','close','danger small',chatSending||!current()):''}</div></header>
      <details class="chat-configuration" ${!c||changed?'open':''}><summary><span>${esc(accountName(chatSelection.profileId))}</span><b>·</b><span dir="ltr">${chatSelection.model===DEFAULT_MODEL?'GPT 5.6 SOL':esc(chatSelection.model)}</span><b>·</b><span>${esc(state.projects.find(p=>p.id===chatSelection.projectId)?.name || 'بدون زمینهٔ پروژه')}</span>${chatSelection.autoRun?'<span class="auto-run-label">اجرای پروژه فعال</span>':''}</summary><div class="chat-config-grid"><div class="field"><label for="chat-account">حساب واقعی</label><select id="chat-account" ${busy||chatSending?'disabled':''}><option value="">انتخاب حساب</option>${state.accounts.map(a=>`<option value="${esc(a.id)}" ${a.id===chatSelection.profileId?'selected':''}>${esc(a.name || a.id)} · ${esc(a.provider)}</option>`).join('')}</select></div><div class="field"><label for="chat-model">مدل</label><select id="chat-model" ${busy||chatSending||catalog?.loading?'disabled':''}>${!defaultExists?`<option value="${DEFAULT_MODEL}" ${chatSelection.model===DEFAULT_MODEL?'selected':''}>GPT 5.6 SOL — ${catalog?.loading?'در حال بررسی':'در دسترس نیست / بررسی نشده'}</option>`:''}${missingSelected&&chatSelection.model!==DEFAULT_MODEL?`<option value="${esc(chatSelection.model)}" selected>${esc(chatSelection.model)} — در دسترس نیست</option>`:''}${selectedModels.map(m=>`<option value="${esc(modelId(m))}" ${modelId(m)===chatSelection.model?'selected':''}>${esc(modelName(m))}</option>`).join('')}${missingGPT6.length?`<optgroup label="خانواده GPT 6 · ${catalog?.loading?'در حال بررسی':catalog?.available?'در حساب فعلی در دسترس نیست':'نیازمند بررسی حساب'}">${missingGPT6.filter(m=>m.model!==chatSelection.model).map(m=>`<option value="${m.model}" disabled>${m.displayName} — ${catalog?.available?'حساب پشتیبانی نمی‌کند':'در دسترس بودن بررسی نشده'}</option>`).join('')}</optgroup>`:''}</select></div><div class="field"><label for="chat-project">زمینهٔ پروژه</label><select id="chat-project" ${busy||chatSending?'disabled':''}><option value="">بدون پروژه؛ فقط گفتگو</option>${state.projects.map(p=>`<option value="${esc(p.id)}" ${p.id===chatSelection.projectId?'selected':''}>${esc(p.name)}</option>`).join('')}</select></div><label class="auto-run-control"><input id="chat-auto-run" type="checkbox" ${chatSelection.autoRun?'checked':''} ${busy||chatSending||!chatSelection.projectId?'disabled':''}><span>اجازهٔ اجرای کار در پروژهٔ انتخاب‌شده<small>کارها از صف واقعی و ورک‌تری مستقل اجرا می‌شوند؛ پذیرش و ادغام دستی می‌ماند.</small></span></label></div><div class="chat-config-bottom"><p class="${modelReady()?'source-note':'error'}">${esc(modelNote)}</p><div class="controls-row">${btn('خواندن مدل‌ها','chat-models','refresh','small',!chatSelection.profileId||catalog?.loading||busy)}${btn(c?'ذخیرهٔ تنظیمات':'ثبت گفتگو','chat-save','check','small',chatSending||busy||!current()||!chatSelection.profileId||!supported||(!changed&&!!c))}</div></div></details>
      <div class="chat-error" role="alert">${esc(chatError || c?.error || '')}</div><div class="chat-messages" role="log" aria-label="پیام‌های گفتگو" aria-live="polite" aria-relevant="additions text">${conversationMessages(c)}</div><div class="chat-live-activity">${conversationActivity(c)}</div>
      <div class="chat-composer"><div class="draft-attachments">${draftAttachments(draft)}</div><label for="chat-text" class="sr-only">پیام به مغز سیستم</label><textarea id="chat-text" rows="3" maxlength="12000" placeholder="هدف، سؤال یا کاری که می‌خواهید انجام شود…" ${chatSending||draft.unknown?'readonly':''}>${esc(draft.text)}</textarea><div class="composer-error error" role="alert">${esc(draft.error)}</div><div class="composer-actions"><div class="controls-row">${btn('پیوست','chat-attach','link','small',chatSending||draft.unknown||draft.files.length>=attachmentLimit())}${recording?`${btn(recording.processing?'تبدیل صدا…':recording.requesting?'لغو درخواست میکروفون':'پایان ضبط','chat-record-stop','mic','small recording',recording.processing)}${btn('لغو ضبط','chat-record-cancel','close','small',recording.processing)}`:btn('ضبط صدا','chat-record','mic','small',!captureAvailable||chatSending||draft.unknown||draft.files.length>=attachmentLimit())}<span class="recording-time" role="status">${recording?.requesting?'در انتظار اجازهٔ میکروفون…':recording&&!recording.processing?'در حال ضبط · '+n(Math.min(120,Math.floor((Date.now()-recording.startedAt)/1000)))+' ثانیه':''}</span></div>${btn(chatSending?'در حال ارسال…':'ارسال','chat-send','send','primary',!canSendChat())}</div><input id="chat-files" type="file" multiple hidden><p class="composer-note">پیوست و ضبط فقط با زدن ارسال آپلود می‌شوند. ${changed?'تنظیمات جدید را ابتدا ذخیره کنید.':busy?'تا پایان یا توقف تأییدشدهٔ نوبت، پیام تازه ارسال نمی‌شود.':!voiceAvailable?'رونویسی صدا در این محیط در دسترس نیست؛ از متن استفاده کنید یا محدودیت را بررسی کنید.':'صدا پیش از پاسخ، جداگانه رونویسی می‌شود.'}</p>${!voiceAvailable&&audio?.error?`<p class="source-note">${esc(audio.error)}</p>`:''}${!captureAvailable?'<p class="source-note">ضبط در این مرورگر پشتیبانی نمی‌شود؛ فایل صدا یا متن را انتخاب کنید.</p>':''}</div>
    </div></section>`;
  }
  function attachmentUrl(a) { return typeof a?.url==='string' && /^\/api\/attachments\/[a-zA-Z0-9-]+$/.test(a.url)?a.url:''; }
  function attachedMedia(a) {
    const url=attachmentUrl(a);if(!url)return `<span class="attachment-unavailable">${esc(a.name)} · مسیر پیوست معتبر نیست</span>`;
    return `<div class="message-attachment">${a.kind==='image'?`<a href="${esc(url)}" target="_blank" rel="noreferrer"><img src="${esc(url)}" alt="${esc(a.name)}" loading="lazy"></a>`:a.kind==='audio'?`<audio controls preload="metadata" src="${esc(url)}" aria-label="${esc(a.name)}"></audio>`:`<a class="file-link" href="${esc(url)}" target="_blank" rel="noreferrer">${ico('doc')}${esc(a.name)}</a>`}<small>${esc(a.name)} · ${n(Math.ceil((a.size||0)/1024))} KB</small>${a.transcript?`<details><summary>رونویسی ثبت‌شده</summary><p>${esc(a.transcript)}</p></details>`:''}</div>`;
  }
  function conversationMessages(c) {
    if(!c)return `<div class="chat-empty"><span class="chat-empty-icon">${ico('spark')}</span><h2>از اینجا شروع کنید</h2><p>حساب و مدل واقعی را انتخاب کنید، سؤال بپرسید یا هدف پروژه را توضیح دهید.</p><p>با انتخاب پروژه و اجازهٔ اجرا، نتیجه به کارهای واقعی همان پروژه متصل می‌شود.</p></div>`;
    if(!arr(c.messages).length)return '<div class="chat-empty"><h2>گفتگو ثبت شد</h2><p>اولین پیام را بنویسید یا پیوست را انتخاب کنید.</p></div>';
    return c.messages.map(m=>`<article class="chat-message ${esc(m.role)}"><header><span>${m.role==='user'?'شما':m.role==='assistant'?'مغز سیستم':'رویداد سیستم'}</span><time>${date(m.createdAt)}</time><small>${esc(chatStatusLabel(m.status))}</small></header>${m.text?`<div class="message-text" dir="auto">${esc(m.text)}</div>`:m.status==='running'?'<p class="message-wait">در انتظار بخش بعدی پاسخ…</p>':''}${m.error?`<p class="error">${esc(m.error)}</p>`:''}${arr(m.attachments).length?`<div class="message-attachments">${m.attachments.map(attachedMedia).join('')}</div>`:''}${m.delegation?`<div class="message-delegation"><span>${esc(m.delegation.status==='running'?'واگذاری ثبت‌شده':chatStatusLabel(m.delegation.status))} · طرح ${n(m.delegation.planVersion)}</span>${project(m.delegation.projectId)?`<button type="button" data-project="${esc(m.delegation.projectId)}">مشاهدهٔ پروژه ${ico('chevron')}</button>`:''}${arr(m.delegation.taskIds).map(id=>{const t=task(id);return t?`<button type="button" data-task="${esc(id)}">${esc(t.title)} ${badge(t)}</button>`:`<span class="source-note">شناسهٔ کار ثبت‌شده: ${esc(id)}؛ وضعیت هنوز خوانده نشده است.</span>`;}).join('')}</div>`:''}</article>`).join('')+conversationOutputs(c);
  }
  function conversationActivity(c) {
    if(!c)return '';const ids=new Set(arr(c.messages).flatMap(m=>arr(m.delegation?.taskIds))),tasks=state.tasks.filter(t=>ids.has(t.id));
    const events=state.events.filter(e=>ids.has(e.taskId)).slice(-12);
    if(!tasks.length&&!events.length)return '';
    return `<details class="conversation-activity"><summary>${ico('activity')}فعالیت واقعی پروژه · ${n(tasks.length)} کار</summary><div>${tasks.map(t=>`<button type="button" data-task="${esc(t.id)}"><span>${esc(t.title)}</span>${badge(t)}</button>`).join('')}${events.map(e=>`<p>${esc(e.message)}<time>${date(e.at)}</time></p>`).join('')}</div></details>`;
  }
  function draftAttachments(draft) {
    return draft.files.map(f=>`<div class="draft-file">${f.kind==='image'?`<img src="${esc(f.preview)}" alt="${esc(f.file.name)}">`:f.kind==='audio'?`<audio controls preload="metadata" src="${esc(f.preview)}" aria-label="پیش‌شنوی ${esc(f.file.name)}"></audio>`:ico('doc')}<span>${esc(f.file.name)}<small>${n(Math.ceil(f.file.size/1024))} KB · ${f.uploaded?'آپلود شده؛ ارسال پیام باقی است':'ارسال نشده'}</small></span>${btn('حذف','chat-remove-file','close','small',chatSending||draft.unknown,`data-file-id="${esc(f.id)}"`)}</div>`).join('');
  }
  function attachmentLimit() { return Number(state.conversationCapabilities.maxAttachments)||8; }
  function canSendChat() { const c=chatConversation(),d=chatDraft();return current()&&!pending&&!chatSending&&!recording&&!d.unknown&&!conversationBusy(c)&&!configurationChanged(c)&&modelReady()&&arr(state.conversationCapabilities.brainProviders).includes(account(chatSelection.profileId)?.provider)&&!!(d.text.trim()||d.files.length); }
  function updateChatView() {
    if(pref.view!=='conversations'||!root.querySelector('.chat-shell'))return;
    const c=chatConversation(),d=chatDraft(),list=root.querySelector('.conversation-items');if(list)list.innerHTML=conversationList();
    const messages=root.querySelector('.chat-messages'),signature=JSON.stringify([c?.messages||[],arr(state.autonomousRuns).filter(r=>r.conversationId===c?.id&&r.projectId===c?.projectId).map(r=>({id:r.id,status:r.status,outputs:r.outputs,bundleError:r.bundleError,error:r.error}))]);
    if(messages&&messages.dataset.signature!==signature){const atBottom=messages.scrollHeight-messages.scrollTop-messages.clientHeight<80,top=messages.scrollTop;messages.innerHTML=conversationMessages(c);messages.dataset.signature=signature;messages.scrollTop=atBottom?messages.scrollHeight:top;}
    const activity=root.querySelector('.chat-live-activity');if(activity)activity.innerHTML=conversationActivity(c);
    const stateEl=root.querySelector('.chat-state');if(stateEl)stateEl.textContent=c?chatStatusLabel(c.status):'حساب، مدل و زمینه را انتخاب کنید';
    const err=root.querySelector('.chat-error');if(err)err.textContent=chatError||c?.error||'';
    const send=root.querySelector('[data-act="chat-send"]');if(send)send.disabled=!canSendChat();
    const draftError=root.querySelector('.composer-error');if(draftError)draftError.textContent=d.error;
    const textarea=root.querySelector('#chat-text');if(textarea)textarea.readOnly=chatSending||d.unknown;
    const stop=root.querySelector('[data-act="chat-stop"]');if(conversationBusy(c)!==!!stop){render();return;}
  }
  async function readApi(url) {
    const response=await fetch(url,{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(15000)});let result;
    try{result=await response.json();}catch{throw new Error(`پاسخ معتبر از API دریافت نشد (${response.status}).`);}
    if(!response.ok||result.ok!==true)throw new Error(result.error||`خواندن ناموفق (${response.status}).`);return result.data;
  }
  async function loadModels(profileId,force=false) {
    if(!profileId)return;const old=modelsByAccount.get(profileId);if(old?.loading||(!force&&old))return;
    const request=++modelRequest;modelsByAccount.set(profileId,{loading:true,available:false,models:[]});if(pref.view==='conversations')render();
    try{const data=await readApi('/api/models?profileId='+encodeURIComponent(profileId));modelsByAccount.set(profileId,{...data,loading:false,models:arr(data?.models),available:data?.available===true,error:data?.error||''});}
    catch(e){modelsByAccount.set(profileId,{loading:false,available:false,models:[],error:e.message});}
    if(request===modelRequest&&pref.view==='conversations'&&chatSelection.profileId===profileId)render();
  }
  async function readConversation(id,force=false) {
    if(!id||chatReading)return;if(!force&&(conversationReadFailures.get(id)||0)>=2)return;if(force)conversationReadFailures.set(id,0);const cached=conversationDetails.get(id),summary=state.conversations.find(c=>c.id===id);
    if(!force&&cached&&!conversationBusy(cached.data)&&summary?.updatedAt===cached.data.updatedAt)return;
    chatReading=true;
    try{const data=await readApi('/api/conversations/'+encodeURIComponent(id));if(data?.id!==id||!Array.isArray(data.messages))throw new Error('ساختار گفتگو با قرارداد تطبیق ندارد.');conversationDetails.set(id,{data,at:Date.now()});
      const draft=chatDrafts.get(id);if(draft?.unknown&&data.messages.some(m=>m.requestId===draft.requestId)){clearDraft(draft);draft.error='دریافت این پیام در تاریخچه تأیید شد؛ دوباره ارسال نشد.';}
      conversationReadFailures.set(id,0);chatError='';if(pref.conversationId===id){updateChatView();}
    }catch(e){const failures=(conversationReadFailures.get(id)||0)+1;conversationReadFailures.set(id,failures);chatError=e.message+(failures>=2?' خواندن خودکار پس از دو خطا متوقف شد؛ تازه‌خوانی را بزنید.':'');if(pref.view==='conversations')updateChatView();}finally{chatReading=false;const refresh=root.querySelector('[data-act="chat-refresh"]');if(refresh)refresh.disabled=false;}
  }
  async function openChat(id=pref.conversationId) {
    chatPrimed=true;
    if(id){await readConversation(id,true);const c=conversationDetails.get(id)?.data;if(c){chatSelection={profileId:c.profileId,model:c.model,projectId:c.projectId||null,autoRun:!!c.autoRun};}}
    else if(!chatSelection.profileId)chatSelection.profileId=state.accounts.find(a=>a.provider==='codex')?.id || '';
    if(pref.view==='conversations')render();await loadModels(chatSelection.profileId);
  }
  async function selectConversation(id) {stopRecording(false);pref.conversationId=id;pref.view='conversations';savePref();chatError='';render();await openChat(id);}
  function clearDraft(draft) {draft.files.forEach(f=>{if(f.preview)URL.revokeObjectURL(f.preview);});Object.assign(draft,{text:'',files:[],requestId:null,unknown:false});}
  function addFiles(files,key=chatKey()) {
    const d=chatDrafts.get(key)||{text:'',files:[],error:'',requestId:null,unknown:false};chatDrafts.set(key,d);d.error='';if(!d.unknown)d.requestId=null;
    for(const file of files){if(d.files.length>=attachmentLimit()){d.error=`حداکثر ${n(attachmentLimit())} پیوست مجاز است.`;break;}if(!file.size){d.error='فایل خالی قابل ارسال نیست.';continue;}if(file.size>(Number(state.conversationCapabilities.maxAttachmentBytes)||8388608)){d.error='اندازهٔ هر پیوست باید حداکثر ۸ MiB باشد.';continue;}
      const kind=file.type.startsWith('image/')?'image':file.type.startsWith('audio/')?'audio':'file';d.files.push({id:crypto.randomUUID(),file,kind,preview:kind==='file'?'':URL.createObjectURL(file),uploaded:null});}
    if(pref.view==='conversations')render();
  }
  async function uploadDraftFile(entry) {
    if(entry.uploaded)return entry.uploaded;
    const response=await fetch('/api/attachments?name='+encodeURIComponent(entry.file.name)+'&mime='+encodeURIComponent(entry.file.type||'application/octet-stream'),{method:'POST',credentials:'same-origin',headers:{'Content-Type':entry.file.type||'application/octet-stream'},body:entry.file,signal:AbortSignal.timeout(30000)});
    let result;try{result=await response.json();}catch{throw new Error('پاسخ آپلود معتبر نیست.');}
    if(!response.ok||result.ok!==true)throw new Error(result.error||'آپلود پیوست ناموفق بود.');
    if(!result.data?.id||!attachmentUrl(result.data))throw new Error('شناسه یا مسیر معتبر پیوست برنگشت.');entry.uploaded=result.data;return entry.uploaded;
  }
  async function saveConversation() {
    if(!current())throw new Error('برای ثبت گفتگو، نشست و وضعیت تازه لازم است.');
    const c=chatConversation();if(conversationBusy(c))throw new Error('تا پایان نوبت، تنظیمات قابل تغییر نیست.');
    const args={...chatSelection};if(!arr(state.conversationCapabilities.brainProviders).includes(account(args.profileId)?.provider))throw new Error('سرویس انتخاب‌شده برای گفتگو پشتیبانی نمی‌شود.');
    const data=await requestAction(c?'conversation_update':'conversation_create',c?{conversationId:c.id,...args}:args);
    if(!data?.id)throw new Error('گفتگوی معتبر از سرور برنگشت.');
    const oldKey=chatKey(),oldDraft=chatDraft();pref.conversationId=data.id;savePref();if(oldKey==='__new__'){chatDrafts.set(data.id,oldDraft);chatDrafts.delete('__new__');}
    conversationDetails.set(data.id,{data,at:Date.now()});chatError='';await refreshState(true);return data;
  }
  async function sendChat() {
    if(!canSendChat())return;let draft=chatDraft();chatSending=true;draft.error='';render();
    try{
      let c=chatConversation();if(!c){c=await saveConversation();draft=chatDraft();}
      const attachments=[];for(const f of draft.files)attachments.push(await uploadDraftFile(f));
      const requestId=draft.requestId||crypto.randomUUID();draft.requestId=requestId;
      const data=await requestAction('conversation_send',{conversationId:c.id,text:draft.text.trim(),attachmentIds:attachments.map(a=>a.id),requestId});
      if(data?.requestId!==requestId||data?.conversationId!==c.id)throw new Error('رسید ارسال با شناسهٔ درخواست تطبیق ندارد؛ دریافت باید بررسی شود.');
      clearDraft(draft);draft.error='';await readConversation(c.id,true);await refreshState(true);
    }catch(e){draft.error=e.message;if(draft.requestId&&(/پاسخ قطعی|رسید ارسال|Timeout|Network|Failed to fetch/.test(e.message)||e.name==='TimeoutError'||e.name==='AbortError')){draft.unknown=true;draft.error+=' وضعیت دریافت نامشخص است؛ تاریخچه را تازه بخوانید. ارسال دوباره خودکار انجام نمی‌شود.';}}
    finally{chatSending=false;render();}
  }
  function stopTracks(stream) {stream?.getTracks().forEach(track=>track.stop());}
  function pcmWav(buffer) {
    const rate=24000,frames=Math.min(Math.round(buffer.duration*rate),rate*120),channels=buffer.numberOfChannels;if(!frames||!channels)throw new Error('صدای قابل پردازش ثبت نشد.');
    const audio=Array.from({length:channels},(_,i)=>buffer.getChannelData(i)),out=new ArrayBuffer(44+frames*2),v=new DataView(out);let peak=0,sum=0;
    const word=(at,s)=>{for(let i=0;i<s.length;i++)v.setUint8(at+i,s.charCodeAt(i));};word(0,'RIFF');v.setUint32(4,36+frames*2,true);word(8,'WAVE');word(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);word(36,'data');v.setUint32(40,frames*2,true);
    for(let i=0;i<frames;i++){const pos=i*buffer.sampleRate/rate,lo=Math.min(Math.floor(pos),buffer.length-1),hi=Math.min(lo+1,buffer.length-1),mix=pos-Math.floor(pos);let sample=0;for(const channel of audio)sample+=(channel[lo]*(1-mix)+channel[hi]*mix)/channels;sample=Math.max(-1,Math.min(1,sample));peak=Math.max(peak,Math.abs(sample));sum+=sample*sample;v.setInt16(44+i*2,Math.round(sample*(sample<0?32768:32767)),true);}
    if(peak<.008&&Math.sqrt(sum/frames)<.0015)throw new Error('ضبط تقریباً ساکت است؛ ورودی میکروفون را بررسی کنید و دوباره ضبط کنید.');
    return new Blob([out],{type:'audio/wav'});
  }
  async function startRecording() {
    if(recording||chatSending)return;if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)throw new Error('ضبط صدا در این محیط پشتیبانی نمی‌شود.');
    const session={key:chatKey(),startedAt:Date.now(),requesting:true,processing:false,cancelled:false,chunks:[],stream:null,recorder:null,timer:null,tick:null};recording=session;render();
    try{
      session.stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true}});
      if(session.cancelled||recording!==session){stopTracks(session.stream);return;}
      const mime=['audio/webm;codecs=opus','audio/webm','audio/mp4','audio/ogg;codecs=opus'].find(type=>window.MediaRecorder.isTypeSupported(type));
      const recorder=new window.MediaRecorder(session.stream,mime?{mimeType:mime}:undefined);session.recorder=recorder;session.requesting=false;session.startedAt=Date.now();
      recorder.addEventListener('dataavailable',e=>{if(e.data.size)session.chunks.push(e.data);});
      recorder.addEventListener('error',e=>{session.error=e.error?.message||'ضبط صدا ناموفق بود.';stopRecording(true);});
      recorder.addEventListener('stop',async()=>{
        stopTracks(session.stream);clearTimeout(session.timer);clearInterval(session.tick);let context;
        try{if(session.cancelled){if(session.error)throw new Error(session.error);return;}session.processing=true;if(recording===session)render();const Audio=window.AudioContext||window.webkitAudioContext;context=new Audio();const encoded=new Blob(session.chunks,{type:recorder.mimeType});if(!encoded.size)throw new Error('ضبط خالی است.');const decoded=await context.decodeAudioData(await encoded.arrayBuffer());const wav=pcmWav(decoded);addFiles([new File([wav],`voice-${Date.now()}.wav`,{type:'audio/wav'})],session.key);}
        catch(e){const d=chatDrafts.get(session.key);if(d)d.error=e.message;}
        finally{stopTracks(session.stream);if(context)await context.close().catch(()=>{});if(recording===session)recording=null;if(pref.view==='conversations')render();}
      });
      recorder.start(250);session.timer=setTimeout(()=>stopRecording(false),120000);session.tick=setInterval(()=>{const el=root.querySelector('.recording-time');if(el)el.textContent='در حال ضبط · '+n(Math.min(120,Math.floor((Date.now()-session.startedAt)/1000)))+' ثانیه';},1000);render();
    }catch(e){stopTracks(session.stream);if(recording===session)recording=null;const d=chatDrafts.get(session.key);if(d)d.error=e.name==='NotAllowedError'?'دسترسی میکروفون داده نشد. اجازهٔ ویندوز یا مرورگر را بررسی کنید.':e.message;render();}
  }
  function stopRecording(discard) {
    const session=recording;if(!session)return;session.cancelled=!!discard;clearTimeout(session.timer);clearInterval(session.tick);stopTracks(session.stream);
    if(session.recorder&&session.recorder.state!=='inactive'){session.recorder.stop();session.processing=!discard;}
    else if(session.requesting||discard){recording=null;}
    if(pref.view==='conversations')render();
  }
  async function handleChatAction(action,el) {
    if(action==='chat-new'){stopRecording(false);pref.conversationId=null;chatSelection={profileId:state.accounts.find(a=>a.provider==='codex')?.id||'',model:DEFAULT_MODEL,projectId:null,autoRun:false};chatError='';savePref();render();await loadModels(chatSelection.profileId);return;}
    if(action==='chat-refresh'){await refreshState(true);if(pref.conversationId)await readConversation(pref.conversationId,true);else await loadModels(chatSelection.profileId,true);return;}
    if(action==='chat-models'){await loadModels(chatSelection.profileId,true);return;}
    if(action==='chat-save'){await saveConversation();toast('تنظیمات گفتگو روی سرور ثبت شد؛ پیامی ارسال نشد.');render();return;}
    if(action==='chat-send'){await sendChat();return;}
    if(action==='chat-attach'){root.querySelector('#chat-files')?.click();return;}
    if(action==='chat-remove-file'){const d=chatDraft(),i=d.files.findIndex(f=>f.id===el.dataset.fileId);if(i>=0){if(d.files[i].preview)URL.revokeObjectURL(d.files[i].preview);d.files.splice(i,1);d.requestId=null;}render();return;}
    if(action==='chat-record'){await startRecording();return;}
    if(action==='chat-record-stop'){stopRecording(false);return;}
    if(action==='chat-record-cancel'){stopRecording(true);return;}
    if(action==='chat-stop'){
      const c=chatConversation();if(!c)return;const data=await requestAction('conversation_stop',{conversationId:c.id});
      await readConversation(c.id,true);chatError=data?.error||data?.message||((data?.stopped===true||data?.interrupted===true)?'وقفهٔ واقعی تأیید شد.':'پاسخ توقف دریافت شد؛ وضعیت واقعی نوبت را بررسی کنید.');render();
    }
  }
  function showModal(title, body, footer = '', metadata = {}) {
    modal.dataset.taskId = metadata.taskId || ''; modal.dataset.digest = metadata.digest || '';
    modal.innerHTML = `<div class="modal-head"><h2 id="modal-title">${esc(title)}</h2><button type="button" data-act="close" aria-label="بستن">${ico('close')}</button></div><div class="modal-body">${body}</div>${footer ? `<div class="modal-footer">${footer}</div>` : ''}`;
    if (!modal.open) modal.showModal(); modal.querySelector('input,textarea,select')?.focus();
  }
  function closeModal() { modal.close(); modal.dataset.taskId = ''; modal.dataset.digest = ''; }
  function accountOptions(selected, provider) { return `<option value="">حساب را انتخاب کنید</option>${state.accounts.filter(a => !provider || a.provider === provider).map(a => `<option value="${esc(a.id)}" ${a.id === selected ? 'selected' : ''}>${esc(a.name || a.id)} · ${esc(a.provider)}</option>`).join('')}`; }
  function accountModal(profileId=''){
    const item=arr(accountOverview?.profiles).find(x=>x.profile?.id===profileId)?.profile;
    const a=account(profileId);
    showModal(profileId?'ویرایش حساب':'حساب جدید',`<form id="account-form" data-profile-id="${esc(profileId)}" class="form-grid"><div class="field wide"><label for="account-name">نام حساب</label><input id="account-name" name="name" maxlength="100" required value="${esc(item?.name||a?.name||'')}"></div><div class="field"><label for="account-kind">سرویس</label><select id="account-kind" name="appKind" ${profileId?'disabled':''}><option value="codex" ${a?.provider==='codex'?'selected':''}>Codex</option><option value="antigravity" ${a?.provider==='antigravity'?'selected':''}>Antigravity</option><option value="antigravity-ide" ${a?.provider==='antigravity-ide'?'selected':''}>Antigravity IDE</option></select></div><div class="field wide"><label for="account-notes">یادداشت (اختیاری)</label><textarea id="account-notes" name="notes" maxlength="2000" rows="3">${esc(item?.notes||'')}</textarea></div>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('ذخیرهٔ حساب','account-save','check','primary')}`);
  }
  function accessModal(siteId=''){
    const site=access.sites.find(item=>item.id===siteId);
    showModal(site?'ویرایش سایت':'سایت جدید',`<form id="access-form" class="form-grid">
      <div class="field"><label for="access-id">شناسهٔ سایت</label><input id="access-id" name="siteId" dir="ltr" required pattern="[A-Za-z0-9_-]{1,80}" maxlength="80" value="${esc(site?.id||'')}" ${site?'readonly':''}></div>
      <div class="field"><label for="access-name">نام سایت</label><input id="access-name" name="name" required maxlength="120" value="${esc(site?.name||'')}"></div>
      <div class="field"><label for="access-domain">دامنه</label><input id="access-domain" name="domain" dir="ltr" maxlength="255" value="${esc(site?.domain||'')}"></div>
      <div class="field"><label for="access-remote">پوشهٔ پیش‌فرض FTP</label><input id="access-remote" name="remotePath" dir="ltr" maxlength="512" value="${esc(site?.remotePath||'public_html')}"></div>
      <h3 class="wide">FTP</h3>
      <div class="field"><label for="access-host">هاست FTP</label><input id="access-host" name="ftpHost" dir="ltr" maxlength="255" value="${esc(site?.ftp?.host||'')}"></div>
      <div class="field"><label for="access-user">نام کاربری FTP</label><input id="access-user" name="ftpUser" dir="ltr" maxlength="250" value="${esc(site?.ftp?.user||'')}"></div>
      <div class="field"><label for="access-port">پورت</label><input id="access-port" name="ftpPort" dir="ltr" type="number" min="1" max="65535" value="${esc(site?.ftp?.port||21)}"></div>
      <div class="field"><label for="access-ftp-password">رمز FTP ${site?.credentials?.ftp?'(خالی بماند، رمز قبلی حفظ می‌شود)':''}</label><input id="access-ftp-password" name="ftpPassword" type="password" autocomplete="new-password"></div>
      <label class="access-check wide"><input name="ftpSecure" type="checkbox" ${site?.ftp?.secure?'checked':''}><span>اتصال FTPS</span></label>
      <h3 class="wide">cPanel</h3>
      <div class="field"><label for="access-cpanel-url">URL پنل</label><input id="access-cpanel-url" name="cpanelUrl" dir="ltr" type="url" placeholder="https://..." maxlength="500" value="${esc(site?.cpanel?.url||'')}"></div>
      <div class="field"><label for="access-cpanel-user">نام کاربری</label><input id="access-cpanel-user" name="cpanelUser" dir="ltr" maxlength="250" value="${esc(site?.cpanel?.username||'')}"></div>
      <div class="field wide"><label for="access-cpanel-token">توکن cPanel ${site?.credentials?.cpanel?'(خالی بماند، توکن قبلی حفظ می‌شود)':''}</label><input id="access-cpanel-token" name="cpanelToken" type="password" autocomplete="new-password"></div>
      <p class="source-note wide">رمز یا توکن در فایل سایت‌ها ذخیره و پس از ذخیره دوباره در فرم نمایش داده نمی‌شود.</p>${errorSlot()}
    </form>`,`${btn('انصراف','close','close')}${btn('ذخیرهٔ سایت','access-save','check','primary')}`);
  }
  function accountImportModal(){
    showModal('انتقال حساب‌های فعلی',`<form id="account-import-form" class="form-grid"><div class="field wide"><label for="account-source">پوشهٔ دادهٔ حساب‌های قبلی</label><input id="account-source" name="sourceRoot" dir="ltr" required placeholder="مسیر پوشه‌ای که profiles.json و profiles دارد"><p class="source-note">کپی و بررسی در پس‌زمینهٔ همین برنامه انجام می‌شود. حساب‌ها پس از تکمیل بررسی ظاهر می‌شوند و پوشهٔ مبدأ حفظ می‌شود.</p></div>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('شروع انتقال','account-import-start','play','primary')}`);
  }
  function projectModal(repoUrl = '', branch = '') {
    showModal('پروژه جدید', `<form id="project-form" class="form-grid"><div class="field wide"><label for="project-name">نام پروژه</label><input id="project-name" name="name" required maxlength="100"></div><select id="project-source" name="source" hidden><option value="local">پوشهٔ Git روی سیستم</option><option value="github" ${repoUrl?'selected':''}>انتخاب مستقیم از GitHub</option></select><div class="field wide" data-project-github><div class="repo-picker-head"><label for="project-github">ریپوی GitHub (اختیاری)</label>${btn('تازه‌خوانی ریپوها','project-repos-read','refresh','small',disabled('github_repos'))}</div><input id="project-repo-search" type="search" placeholder="جست‌وجوی ریپو با نام یا مالک" aria-label="جست‌وجوی ریپو"><select id="project-github" name="repository" dir="ltr"><option value="">ریپو را از فهرست زنده انتخاب کنید</option></select><small id="project-repo-status" role="status"></small><p class="source-note">با ثبت پروژه، شاخهٔ پیش‌فرض در پوشهٔ خصوصی 10XAgents دریافت می‌شود. اجرای ایجنت‌ها پس از ثبت جداگانه آغاز می‌شود.</p></div><div class="field wide" data-project-local><label for="project-path">مسیر واقعی ریشهٔ Git</label><div class="path-picker"><input id="project-path" name="path" dir="ltr" required maxlength="2000" autocomplete="off">${btn('انتخاب پوشه','pick-folder','folder','',!window.chrome?.webview)}</div><small>${window.chrome?.webview?'پوشه از پنجرهٔ ویندوز انتخاب می‌شود.':'در مرورگر، مسیر کامل پوشه را تایپ کنید.'}</small></div><div class="field wide"><label for="project-goal">هدف و خروجی درخواستی</label><textarea id="project-goal" name="goal" rows="4" required maxlength="4000"></textarea></div><div class="field wide"><label for="project-criteria">معیار تحویل</label><textarea id="project-criteria" name="criteria" rows="3" required maxlength="4000"></textarea></div><div class="field"><label for="project-repo">URL مخزن (اختیاری)</label><input id="project-repo" name="repoUrl" dir="ltr" type="url" value="${esc(repoUrl)}" maxlength="2000"></div><div class="field"><label for="project-branch">شاخهٔ مخزن (اختیاری)</label><input id="project-branch" name="branch" dir="ltr" value="${esc(branch)}" maxlength="200"></div><p class="source-note wide" data-project-local>ثبت URL به‌تنهایی باعث Clone نمی‌شود. ایجاد پروژه هیچ کار اجرایی شروع نمی‌کند.</p>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('ثبت پروژه','create-project','plus','primary',disabled('create_project'))}`);
    if(repoUrl){const selected=github.repositories.find(r=>r.url===repoUrl);if(selected)modal.querySelector('#project-form').dataset.repository=selected.nameWithOwner;}
    updateProjectSource();if(github.status!=='read')readProjectRepos();
  }
  function updateProjectSource() {
    const form=modal.querySelector('#project-form');if(!form)return;const remote=form.elements.source.value==='github';
    form.querySelectorAll('[data-project-local]').forEach(el=>el.hidden=remote);
    form.elements.path.required=!remote;form.elements.repository.required=remote;
    form.elements.repoUrl.readOnly=form.elements.branch.readOnly=remote;
    renderProjectRepos();
  }
  function renderProjectRepos() {
    const form=modal.querySelector('#project-form');if(!form)return;
    const selection=form.dataset.repository||form.elements.repository.value,query=modal.querySelector('#project-repo-search').value.trim().toLowerCase();
    const repos=github.repositories.filter(r=>r.nameWithOwner===selection||String(r.nameWithOwner||'').toLowerCase().includes(query));
    form.elements.repository.innerHTML='<option value="">ریپو را از فهرست زنده انتخاب کنید</option>'+repos.map(r=>`<option value="${esc(r.nameWithOwner)}" ${r.nameWithOwner===selection?'selected':''}>${esc(r.nameWithOwner)} · ${r.isPrivate?'خصوصی':'عمومی'} · ${esc(r.defaultBranchRef?.name||'بدون شاخه')}</option>`).join('');
    modal.querySelector('#project-repo-status').textContent=github.status==='loading'?'در حال خواندن زنده از GitHub…':github.error|| (github.status==='read'?`${n(github.repositories.length)} ریپو · خوانده‌شده در ${date(github.readAt)}`:'برای دیدن ریپوها، تازه‌خوانی را بزنید.');
    const selected=github.repositories.find(r=>r.nameWithOwner===selection);if(selected&&form.elements.source.value==='github'){form.elements.repoUrl.value=selected.url;form.elements.branch.value=selected.defaultBranchRef?.name||'';if(!form.elements.name.value)form.elements.name.value=selected.name;}
  }
  async function readProjectRepos() {
    github.status='loading';github.error='';renderProjectRepos();
    try{const data=await requestAction('github_repos');if(!data?.available||!Array.isArray(data.repos))throw new Error(data?.error||'خواندن زندهٔ ریپوها ناموفق بود.');github={status:'read',repositories:data.repos,error:'',readAt:data.readAt||new Date().toISOString(),login:data.login||''};}
    catch(error){github={status:'error',repositories:[],error:error.message,readAt:null,login:''};}renderProjectRepos();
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
      const response = await fetch('/api/action',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...args}),signal:AbortSignal.timeout(action==='create_github_project'?135000:action==='account_probe'||action==='account_login'?95000:action.startsWith('access_')?45000:30000)});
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
    const wasFresh=current(),oldChatControls=JSON.stringify([state.accounts,state.projects,state.conversationCapabilities]);readBusy = true;
    try {
      const response = await fetch('/api/state',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(8000)});
      if ([401,403].includes(response.status)) throw new Error('نشست خصوصی معتبر نیست؛ برنامه را از مسیر اصلی ویندوز دوباره باز کنید.');
      const data = await response.json();
      if (!response.ok || data.ok !== true) throw new Error(data.error || 'خواندن وضعیت ناموفق بود.');
      if (!['accounts','roles','projects','tasks','events'].every(k => Array.isArray(data[k]))) throw new Error('ساختار وضعیت با قرارداد برنامه تطبیق ندارد.');
      const signature = JSON.stringify({...data,readAt:null}); const changed = signature !== stateSignature || !connected || loading;
      state = {...data,autonomousRuns:arr(data.autonomousRuns),conversations:arr(data.conversations),conversationCapabilities:data.conversationCapabilities || {},errors:arr(data.errors),capabilities:data.capabilities || {}};
      for(const [projectId,receipt] of autonomousReceipts){if(state.autonomousRuns.some(r=>r.id===receipt.requestId&&r.projectId===projectId)){receipt.pending=false;receipt.uncertain=false;receipt.error='';}}
      connected=true; loading=false; lastReceivedAt=Date.now(); connectionError=''; stateSignature=signature;
      if (changed || force) {if(pref.view==='conversations'&&chatPrimed&&wasFresh&&root.querySelector('.chat-shell')&&!force&&oldChatControls===JSON.stringify([state.accounts,state.projects,state.conversationCapabilities]))updateChatView();else render();} else { const timeEl=root.querySelector('.live-badge small'); if(timeEl)timeEl.textContent=date(state.readAt); }
      if(pref.view==='conversations'){if(!chatPrimed)openChat().catch(e=>{chatError=e.message;render();});else if(pref.conversationId)readConversation(pref.conversationId).catch(e=>{chatError=e.message;updateChatView();});}
    } catch (e) { connected=false; loading=false; connectionError=e.message || 'اتصال به API برقرار نشد.'; render(); }
    finally { readBusy=false; const refreshButton=root.querySelector('.live-badge');if(refreshButton)refreshButton.disabled=false; }
  }
  async function pickFolder(targetId='project-path') {
    if (!window.chrome?.webview) { modal.querySelector('#'+targetId)?.focus(); return; }
    const reqId = crypto.randomUUID();
    const promise = new Promise((resolve,reject) => {
      const timer=setTimeout(()=>{nativeRequests.delete(reqId);reject(new Error('انتخاب پوشه پاسخ نداد. مسیر را دستی وارد کنید.'));},60000);
      nativeRequests.set(reqId,{resolve,reject,timer});
    });
    try {
      window.chrome.webview.postMessage(JSON.stringify({action:'pick_folder',reqId}));
      const result=await promise; if(result.ok !== true)throw new Error(result.message || 'انتخاب پوشه انجام نشد.');
      const input=modal.querySelector('#'+targetId); if(input && typeof result.data?.path === 'string')input.value=result.data.path;
    } catch(e) { const err=modal.querySelector('#form-error'); if(err)err.textContent=e.message; }
  }
  if (window.chrome?.webview) window.chrome.webview.addEventListener('message',event=>{
    let result=event.data; if(typeof result === 'string')try{result=JSON.parse(result);}catch{return;}
    const request=nativeRequests.get(result?.reqId); if(!request)return;
    clearTimeout(request.timer); nativeRequests.delete(result.reqId); request.resolve(result);
  });
  async function handleAction(action,el) {
    if(action==='access-refresh'){await readAccessSites();return;}
    if(action==='access-select'){const site=access.sites.find(item=>item.id===el.dataset.siteId);if(site){accessSelected=site.id;accessPath=site.remotePath||'';accessListing=null;accessTest=null;render();}return;}
    if(action==='access-default'){accessPath=access.sites.find(item=>item.id===accessSelected)?.remotePath||'';accessListing=null;render();return;}
    if(action==='access-new'){accessModal();return;}
    if(action==='access-edit'){accessModal(el.dataset.siteId);return;}
    if(action==='access-save'){
      const f=formData('access-form');if(!f)return;
      const v=f.values,id=v.siteId.trim();
      await formAction('access_save_site',{siteId:id,site:{name:v.name,domain:v.domain,remotePath:v.remotePath,ftp:{host:v.ftpHost,user:v.ftpUser,port:Number(v.ftpPort),secure:v.ftpSecure==='on',password:v.ftpPassword},cpanel:{url:v.cpanelUrl,username:v.cpanelUser,apiToken:v.cpanelToken}}},()=>{closeModal();accessSelected=id;accessListing=null;accessTest=null;toast('سایت ذخیره شد.');});
      await readAccessSites();return;
    }
    if(action==='access-test'){accessTest=await requestAction('access_test',{siteId:accessSelected,service:el.dataset.service});render();return;}
    if(action==='access-list'||action==='access-folder'){if(action==='access-folder')accessPath=el.dataset.accessPath||'';accessListing=await requestAction('access_ftp_list',{siteId:accessSelected,remotePath:accessPath});render();return;}
    if(action==='accounts-open'){setView('accounts');return;}
    if(action==='account-new'){accountModal();return;}
    if(action==='account-import-modal'){accountImportModal();return;}
    if(action==='account-edit'){accountModal(el.dataset.profileId);return;}
    if(action==='account-overview'){accountOverview=await requestAction('account_overview');render();return;}
    if(action==='account-probe'){const result=await requestAction('account_probe',{profileId:el.dataset.profileId});accountProbes.set(el.dataset.profileId,result);render();return;}
    if(['account-login','account-launch','account-focus','account-stop','account-folder'].includes(action)){
      const result=await requestAction(action,{profileId:el.dataset.profileId});toast(result?.message||'درخواست به کنترلر حساب رسید.');await refreshState(true);return;
    }
    if(action==='account-save'){
      const f=formData('account-form');if(!f)return;
      const id=f.form.dataset.profileId,kind=id?account(id)?.provider:f.values.appKind;
      await formAction('account_save',{profile:{id,name:f.values.name.trim(),appKind:kind,notes:f.values.notes||''}},data=>{closeModal();accountOverview=null;toast(data?.message||'حساب ذخیره شد.');});return;
    }
    if(action==='account-import-start'){
      const f=formData('account-import-form');if(!f)return;
      await formAction('account_import',{sourceRoot:f.values.sourceRoot.trim()},()=>{closeModal();toast('انتقال شروع شد؛ پیشرفت در همین صفحه دیده می‌شود.');});return;
    }
    if(action==='output-project'){pref.projectId=el.dataset.projectId;pref.view='project';pref.tab='outputs';outputFilters.runId='';savePref();render();return;}
    if(action==='output-archive'){outputFilters.projectId=el.dataset.projectId||'';outputFilters.runId=el.dataset.runId||'';outputFilters.query='';pref.view='outputs';savePref();render();return;}
    if(action==='output-download'||action==='output-details'){
      const {run,output}=outputRecord(el.dataset.runId,el.dataset.outputId);if(!run||!output)throw new Error('خروجی در وضعیت فعلی آرشیو یافت نشد.');
      if(action==='output-download')await downloadOutput(output);else showModal('جزئیات خروجی',outputCard(output,run)+'<p class="source-note">'+esc(run.successScope||'پذیرش کیفیت هنوز ثبت نشده است.')+'</p>',btn('بستن','close','close'));return;
    }
    if(action==='output-bundle'){
      const run=arr(state.autonomousRuns).find(r=>r.id===el.dataset.runId);if(!run||run.status!=='succeeded')throw new Error('این اجرا هنوز تحویل کامل ندارد.');
      const bundle=await requestAction('autonomous_bundle',{runId:run.id});await refreshState(true);await downloadOutput(bundle);return;
    }
    if(action.startsWith('chat-')){try{await handleChatAction(action,el);}catch(e){chatError=e.message;render();}return;}
    const p=project(el.dataset.projectId),t=task(el.dataset.taskId);
    if(action==='autonomous-run'){await startAutonomous(p);return;}
    if(action==='autonomous-new-run'){await startAutonomous(p,true);return;}
    if(action==='autonomous-view'||action==='autonomous-inspect'){if(p){pref.projectId=p.id;pref.view='project';pref.tab='execution';savePref();render();if(action==='autonomous-inspect')await refreshState(true);}return;}
    if(action==='close'){closeModal();return;}
    if(action==='menu'){menuOpen=!menuOpen;render();return;}
    if(action==='refresh'){await refreshState(true);return;}
    if(action==='dismiss-error'){actionError='';render();return;}
    if(action==='close-detail'){selectedTaskId=null;render();return;}
    if(action==='new-project'){projectModal(el.dataset.repoUrl || '',el.dataset.repoBranch || '');return;}
    if(action==='project-repos-read'){await readProjectRepos();return;}
    if(action==='pick-folder'){await pickFolder(el.dataset.target||'project-path');return;}
    if(action==='new-role'||action==='edit-role'){roleModal(el.dataset.roleId);return;}
    if(action==='plan'&&p){planModal(p);return;}
    if(action==='start'&&p){startModal(p);return;}
    if(['approve-plan','cancel','integrate'].includes(action)&&(p||t)){confirmModal(action,p,t);return;}
    if(action==='diff'&&t){await diffModal(t);return;}
    if(action==='create-project'){
      const f=formData('project-form');if(!f)return;const v=f.values;
      const args={name:v.name.trim(),goal:v.goal.trim(),criteria:v.criteria.trim()};
      if(v.source==='github'){f.form.dataset.importRequestId ||= crypto.randomUUID();await formAction('create_github_project',{...args,repository:v.repository,requestId:f.form.dataset.importRequestId},data=>{closeModal();pref.projectId=data.id;pref.view='project';pref.tab='document';savePref();toast('ریپو دریافت و پروژه ثبت شد.');});return;}
      args.path=v.path.trim();
      if(v.repoUrl.trim())args.repo={url:v.repoUrl.trim(),branch:v.branch.trim()};
      await formAction('create_project',args,data=>{closeModal();if(data?.id){pref.projectId=data.id;pref.view='project';pref.tab='document';savePref();}toast('پروژه روی سرور ثبت شد؛ کاری شروع نشده است.');});return;
    }
    if(action==='save-role'){
      const f=formData('role-form');if(!f)return;const v=f.values,id=f.form.dataset.roleId || 'role-'+crypto.randomUUID().replaceAll('-','');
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
    if(el.dataset.view){if(el.dataset.view==='outputs'){outputFilters.projectId='';outputFilters.runId='';outputFilters.query='';}setView(el.dataset.view);return;}
    if(el.dataset.autonomousRun){selectedAutonomousRuns.set(el.dataset.projectId,el.dataset.autonomousRun);render();return;}
    if(el.dataset.conversation){selectConversation(el.dataset.conversation).catch(e=>{chatError=e.message;render();});return;}
    if(el.dataset.project){openProject(el.dataset.project);return;}
    if(el.dataset.tab){pref.tab=el.dataset.tab;savePref();render();return;}
    if(el.dataset.filter){taskFilter=el.dataset.filter;render();return;}
    if(el.dataset.task){if(modal.open)closeModal();const t=task(el.dataset.task);if(!t)return;if(pref.view!=='project'||pref.projectId!==t.projectId)openProject(t.projectId,t.id);else{selectedTaskId=t.id;render();}return;}
    if(el.dataset.act)handleAction(el.dataset.act,el).catch(e=>{actionError=e.message;render();});
  });
  document.addEventListener('input',event=>{
    if(event.target.id==='access-path'){accessPath=event.target.value;return;}
    if(event.target.id==='chat-text'){const d=chatDraft();if(d.text!==event.target.value&&!d.unknown)d.requestId=null;d.text=event.target.value;updateChatView();return;}
    if(event.target.id==='output-search'){outputFilters.query=event.target.value;render();return;}
    if(event.target.id==='project-repo-search'){renderProjectRepos();return;}
    if(event.target.id!=='task-search')return;search=event.target.value;const caret=event.target.selectionStart;render();const input=document.getElementById('task-search');input?.focus();try{input?.setSelectionRange(caret,caret);}catch{}
  });
  document.addEventListener('change',event=>{
    const id=event.target.id;
    if(id==='output-project-filter'){outputFilters.projectId=event.target.value;outputFilters.runId='';render();return;}
    if(id==='output-run-filter'){outputFilters.runId=event.target.value;render();return;}
    if(id==='autonomous-coordinator'){const p=project(event.target.dataset.projectId);if(p&&!autonomousReceipts.has(p.id)&&!autonomousRunFor(p)&&account(event.target.value)?.provider==='codex')autonomousCoordinators.set(p.id,event.target.value);render();return;}
    if(id==='project-source'){updateProjectSource();if(event.target.value==='github')readProjectRepos();return;}
    if(id==='project-github'){const form=modal.querySelector('#project-form');form.dataset.repository=event.target.value;form.elements.source.value=event.target.value?'github':'local';updateProjectSource();return;}
    if(id==='chat-files'){addFiles([...event.target.files]);return;}
    if(id==='chat-account'){chatSelection.profileId=event.target.value;chatSelection.model=DEFAULT_MODEL;render();loadModels(chatSelection.profileId).catch(e=>{chatError=e.message;render();});return;}
    if(id==='chat-model'){chatSelection.model=event.target.value;render();return;}
    if(id==='chat-project'){chatSelection.projectId=event.target.value||null;if(!chatSelection.projectId)chatSelection.autoRun=false;render();return;}
    if(id==='chat-auto-run'){chatSelection.autoRun=event.target.checked;render();}
  });
  document.addEventListener('submit',event=>{if(modal.contains(event.target))event.preventDefault();});
  modal.addEventListener('cancel',()=>{modal.dataset.taskId='';modal.dataset.digest='';});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshState(true);else stopRecording(false);});
  window.addEventListener('pagehide',()=>{stopRecording(true);for(const draft of chatDrafts.values())draft.files.forEach(f=>{if(f.preview)URL.revokeObjectURL(f.preview);});});
  render(); refreshState(); if(pref.view==='access')readAccessSites(); setInterval(()=>refreshState(),3000);
  window.TENX_AGENTS = Object.freeze({getState:()=>structuredClone(state),getPresentation:()=>structuredClone(pref),refresh:()=>refreshState(true)});
})();
