// Presentation-only panel settings for the isolated preview.
(() => {
  'use strict';
  const key = '10xagents-layout-v1';
  const defaults = { side: 'left', sidebar: 280, context: 320 };
  const bounds = { sidebar: [200, 480], context: [240, 520] };
  const clamp = (value, panel) => Math.round(Math.max(bounds[panel][0], Math.min(bounds[panel][1], value)));
  let layout = { ...defaults };
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (['left', 'right'].includes(saved?.side)) layout.side = saved.side;
    for (const panel of ['sidebar', 'context']) {
      if (Number.isFinite(saved?.[panel])) layout[panel] = clamp(saved[panel], panel);
    }
  } catch {}
  const save = () => { try { localStorage.setItem(key, JSON.stringify(layout)); } catch {} };
  function apply() {
    const html = document.documentElement;
    html.dataset.layoutSide = layout.side;
    html.style.setProperty('--sidebar-size', `${layout.sidebar}px`);
    html.style.setProperty('--context-size', `${layout.context}px`);
    document.querySelectorAll('button[data-layout-side]').forEach(el => el.setAttribute('aria-pressed', String(el.dataset.layoutSide === layout.side)));
    document.querySelectorAll('[data-layout-value]').forEach(el => { el.textContent = layout[el.dataset.layoutValue].toLocaleString('fa-IR'); });
    document.querySelectorAll('[data-resize-panel]').forEach(el => el.setAttribute('aria-valuenow', String(layout[el.dataset.resizePanel])));
  }
  function resize(panel, value) { layout[panel] = clamp(value, panel); apply(); }
  function sign(panel) { return (panel === 'sidebar') === (layout.side === 'left') ? 1 : -1; }
  function handle(panel) {
    const label = panel === 'sidebar' ? 'تغییر عرض پنل پروژه‌ها' : 'تغییر عرض پنل جزئیات';
    return `<div class="panel-resizer panel-resizer-${panel}" data-resize-panel="${panel}" role="separator" tabindex="0" aria-label="${label}" aria-orientation="vertical" aria-valuemin="${bounds[panel][0]}" aria-valuemax="${bounds[panel][1]}" aria-valuenow="${layout[panel]}" title="برای تغییر اندازه بکشید؛ کلیدهای جهت هم قابل استفاده‌اند"></div>`;
  }
  function controls(icon) {
    const sizeRow = (panel, label) => `<div class="layout-size-row"><span>${label}</span><div><button type="button" data-layout-adjust="${panel}" data-layout-delta="-40" aria-label="کوچک‌تر کردن پنل ${label}">−</button><output data-layout-value="${panel}">${layout[panel].toLocaleString('fa-IR')}</output><button type="button" data-layout-adjust="${panel}" data-layout-delta="40" aria-label="بزرگ‌تر کردن پنل ${label}">+</button></div></div>`;
    return `<details class="layout-controls"><summary aria-label="چیدمان پنل‌ها" title="چیدمان و اندازهٔ پنل‌ها">${icon}</summary><div class="layout-popover" dir="rtl"><div class="layout-side-row"><span>جای پروژه‌ها</span><div><button type="button" data-layout-side="left" aria-pressed="${layout.side === 'left'}">چپ</button><button type="button" data-layout-side="right" aria-pressed="${layout.side === 'right'}">راست</button></div></div>${sizeRow('sidebar','پروژه‌ها')}${sizeRow('context','جزئیات')}<button type="button" class="layout-reset" data-layout-reset>بازنشانی چیدمان</button></div></details>`;
  }
  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) {
      const controls = document.querySelector('.layout-controls[open]');
      if (controls && !controls.contains(event.target)) controls.open = false;
      return;
    }
    if (button.dataset.layoutSide) { layout.side = button.dataset.layoutSide; apply(); save(); }
    else if (button.dataset.layoutAdjust) { const panel = button.dataset.layoutAdjust; resize(panel, layout[panel] + Number(button.dataset.layoutDelta)); save(); }
    else if (button.hasAttribute('data-layout-reset')) { layout = { ...defaults }; apply(); save(); }
  });
  let drag = null;
  document.addEventListener('pointerdown', event => {
    const handle = event.target.closest('[data-resize-panel]');
    if (!handle || event.button !== 0) return;
    const panel = handle.dataset.resizePanel;
    const element = document.querySelector(panel === 'sidebar' ? '.codex-sidebar' : '#workspace-root');
    if (!element) return;
    event.preventDefault();
    drag = { panel, start: event.clientX, width: element.getBoundingClientRect().width, original: layout[panel], pointerId: event.pointerId, direction: sign(panel) };
    document.body.classList.add('panel-resizing');
    handle.focus({ preventScroll: true });
  });
  window.addEventListener('pointermove', event => { if (drag && event.pointerId === drag.pointerId) resize(drag.panel, drag.width + (event.clientX - drag.start) * drag.direction); });
  function endDrag(event, cancelled = false) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (cancelled) resize(drag.panel, drag.original); else save();
    drag = null;
    document.body.classList.remove('panel-resizing');
  }
  window.addEventListener('pointerup', event => endDrag(event));
  window.addEventListener('pointercancel', event => endDrag(event, true));
  window.addEventListener('blur', () => { if (drag) { resize(drag.panel, drag.original); drag = null; document.body.classList.remove('panel-resizing'); } });
  document.addEventListener('keydown', event => {
    const handle = event.target.closest?.('[data-resize-panel]');
    if (!handle || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const panel = handle.dataset.resizePanel;
    const step = event.shiftKey ? 40 : 10;
    const width = event.key === 'Home' ? bounds[panel][0] : event.key === 'End' ? bounds[panel][1] : layout[panel] + (event.key === 'ArrowRight' ? 1 : -1) * sign(panel) * step;
    resize(panel, width); save();
  });
  window.TenXLayout = Object.freeze({ handle, controls });
  apply();
})();

(() => {
  'use strict';
  const root = document.getElementById('app');
  const workspaceRoot = document.getElementById('workspace-root');
  const modal = document.getElementById('modal');
  const PREF_KEY = '10xagents-presentation-v1';
  const views = { overview: 'داشبورد', conversations: 'گفتگوها', outputs: 'خروجی‌ها', projects: 'پروژه‌ها', project: 'فضای پروژه', roles: 'تیم ایجنت‌ها', accounts: 'حساب‌ها', access: 'دسترسی‌ها', api: 'مخزن API', github: 'GitHub', map: 'نقشه سیستم' };
  const icons = {
    trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/>',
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
    layout: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
    attach: '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l7.88-7.88"/>',
    brain: '<path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"/><path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z"/><path d="M12 5v14"/>',
    refresh: '<path d="M20 6v5h-5M4 18v-5h5M5 8a8 8 0 0 1 13-3l2 3M4 16l2 3a8 8 0 0 0 13-3"/>'
  };
  const ico = name => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${icons[name] || icons.circle}</svg>`;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const n = value => Number(value || 0).toLocaleString('fa-IR');
  const arr = value => Array.isArray(value) ? value : [];
  const date = value => Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('fa-IR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tehran' }) : '—';
  const safeUrl = value => { try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) ? url.href : ''; } catch { return ''; } };
  function renderAssistantText(value) {
    if(!window.marked?.parse)return esc(value).replace(/\n/g,'<br>');
    try {
      const html=window.marked.parse(String(value),{gfm:true,breaks:true});
      const parsed=new DOMParser().parseFromString(html,'text/html'),output=document.createElement('div');
      const allowed=new Set(['p','h1','h2','h3','h4','h5','h6','strong','b','em','i','del','s','code','pre','blockquote','ul','ol','li','a','br','hr','table','thead','tbody','tr','th','td']);
      const directed=new Set(['p','h1','h2','h3','h4','h5','h6','blockquote','ul','ol','li','th','td']);
      const clean=node=>{
        if(node.nodeType===Node.TEXT_NODE)return document.createTextNode(node.textContent);
        if(node.nodeType!==Node.ELEMENT_NODE)return document.createDocumentFragment();
        const tag=node.localName.toLowerCase();
        if(!allowed.has(tag)){
          const fragment=document.createDocumentFragment();
          if(!['script','style','iframe','object','embed','svg','math','form','img'].includes(tag))for(const child of node.childNodes)fragment.append(clean(child));
          return fragment;
        }
        const safeHref=tag==='a'?safeUrl(node.getAttribute('href')):'';
        const element=document.createElement(tag==='a'&&!safeHref?'span':tag);
        if(tag==='a'&&safeHref){element.setAttribute('href',safeHref);element.setAttribute('target','_blank');element.setAttribute('rel','noopener noreferrer');}
        if(directed.has(tag))element.setAttribute('dir','auto');
        if(tag==='pre')element.setAttribute('dir','ltr');
        for(const child of node.childNodes)element.append(clean(child));
        return element;
      };
      for(const child of parsed.body.childNodes)output.append(clean(child));
      return output.innerHTML;
    }catch{return esc(value).replace(/\n/g,'<br>');}
  }
  let pref = { view: 'overview', projectId: null, tab: 'tasks', conversationId: null, sidebarCollapsed: false, contextOpen: false, openFolders: [], contextExpandedChats: [], workspaceProjectId: null, workspaceSections: {chats:true,outputs:true,map:true}, chatAccountId: null, chatDefaultModels: {} };
  try {
    const saved = JSON.parse(localStorage.getItem(PREF_KEY));
    if (saved && views[saved.view]) pref.view = saved.view;
    if (typeof saved?.projectId === 'string') pref.projectId = saved.projectId;
    if (typeof saved?.conversationId === 'string') pref.conversationId = saved.conversationId;
    if (saved?.sidebarCollapsed === true) pref.sidebarCollapsed = true;
    if (typeof saved?.contextOpen === 'boolean') pref.contextOpen = saved.contextOpen;
    if (Array.isArray(saved?.openFolders)) {pref.openFolders = saved.openFolders.filter(id=>typeof id==='string').slice(0,100);pref.foldersInitialized=true;}
    if (Array.isArray(saved?.contextExpandedChats)) pref.contextExpandedChats = [...new Set(saved.contextExpandedChats.filter(id=>typeof id==='string'&&/^[0-9a-f-]{36}$/i.test(id)))].slice(-100);
    if (typeof saved?.workspaceProjectId === 'string' && saved.workspaceProjectId.length<=128) pref.workspaceProjectId=saved.workspaceProjectId;
    if (saved?.workspaceSections && typeof saved.workspaceSections==='object') for(const key of ['chats','outputs','map'])if(typeof saved.workspaceSections[key]==='boolean')pref.workspaceSections[key]=saved.workspaceSections[key];
    if (typeof saved?.chatAccountId === 'string') pref.chatAccountId = saved.chatAccountId;
    if (saved?.chatDefaultModels && typeof saved.chatDefaultModels === 'object' && !Array.isArray(saved.chatDefaultModels)) pref.chatDefaultModels = saved.chatDefaultModels;
    if (['execution', 'outputs', 'tasks', 'document', 'team', 'activity', 'git'].includes(saved?.tab)) pref.tab = saved.tab;
  } catch {}
  const urlViewParam = new URLSearchParams(location.search).get('view');
  if (views[urlViewParam]) pref.view = urlViewParam;
  // All operational data comes from the authenticated runtime. Preferences contain no missions or reviews.
  let state = { accounts: [], roles: [], projects: [], tasks: [], events: [], conversations: [], autonomousRuns: [], conversationCapabilities: {}, capabilities: {}, errors: [] };
  let receivedFields = {autonomousRuns:false, conversations:false, apiTasks:false};
  let connected = false, loading = true, lastReceivedAt = 0, connectionError = '', actionError = '', pending = '', readBusy = false;
  let menuOpen = false, selectedTaskId = null, taskFilter = 'all', search = '', toastTimer, stateSignature = '';
  const diffCache = new Map(), gitCache = new Map(), nativeRequests = new Map();
  let accountOverview = null;
  const accountProbes = new Map();
  let github = { status: 'unread', repositories: [], error: '', readAt: null, login: '' };
  let access = {status:'unread',sites:[],error:'',readAt:null},accessSelected='',accessPath='',accessListing=null,accessTest=null,accessProof=null;
  let apiVault={status:'unread',configured:false,keys:[],activeKeyId:null,advanced:false,models:[],model:'',prompt:'',result:null,error:'',readAt:null};
  const DEFAULT_MODEL = 'gpt-5.6-sol';
  const GPT6_MODELS = [{model:'gpt-6.1-sol',displayName:'GPT 6.1 SOL'},{model:'gpt-6-sol',displayName:'GPT 6 SOL'},{model:'gpt-6-astra',displayName:'GPT 6 ASTRA'},{model:'gpt-6-luna',displayName:'GPT 6 LUNA'}];
  const modelsByAccount = new Map(), conversationDetails = new Map(), chatDrafts = new Map(), conversationReadFailures = new Map();
  let chatSelection = { profileId: '', model: DEFAULT_MODEL, reasoningEffort: 'high', apiModel: null, projectId: null, autoRun: false };
  let chatApiCatalog={status:'unread',models:[],error:'',readAt:null};
  let chatError = '', chatReading = false, chatSending = false, modelRequest = 0, recording = null, chatPrimed = false;
  const autonomousReceipts = new Map(), selectedAutonomousRuns = new Map(), autonomousCoordinators = new Map();
  const outputFilters = {projectId:'',runId:'',query:''}, downloadingOutputs = new Set();
  const AUTO_RECEIPTS_KEY = '10xagents-autonomous-transport-receipts-v1';
  // Only transport correlation IDs survive a page reload; API state remains the authority for every run.
  try{for(const entry of arr(JSON.parse(sessionStorage.getItem(AUTO_RECEIPTS_KEY))))if(typeof entry.projectId==='string'&&/^[a-f0-9-]{36}$/i.test(entry.requestId))autonomousReceipts.set(entry.projectId,{requestId:entry.requestId,uncertain:true});}catch{}
  const project = id => state.projects.find(p => p.id === (id || pref.projectId));
  const task = id => state.tasks.find(t => t.id === id)||arr(state.retainedTasks).find(t=>t.id===id);
  const archivedProject = id => project(id)||arr(state.removedProjects).find(p=>p.id===id);
  const account = id => state.accounts.find(a => a.id === id);
  const owner = t => t.profileId || autonomousAgentFor(t)?.profileId || state.roles.find(r => r.id === t.roleId)?.profileId || '';
  const accountName = id => account(id)?.name || id || 'بدون تخصیص';
  const tasksFor = p => state.tasks.filter(t => t.projectId === p?.id);
  const current = () => connected && Date.now() - lastReceivedAt < 15000;
  const capabilityKeys = { plan: 'planning', start: 'isolatedWrite', review: 'manualReview', integrate: 'privateIntegration', remove_role: 'removeRole' };
  const capable = action => {
    if (action === 'github_repos') return state.capabilities.githubCli !== false || state.capabilities.githubToken === true;
    if (action === 'set_role_enabled') return state.capabilities.roleToggle === true;
    if (action === 'create_role') return state.capabilities.roleCreate === true;
    if (['plan','autonomous_run'].includes(action) && state.roles.find(r=>r.id==='cos')?.enabled===false) return false;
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
  const roleSwitch=r=>`<button type="button" class="role-switch ${r.enabled===false?'is-off':'is-on'}" role="switch" aria-checked="${r.enabled!==false}" aria-label="وضعیت ${esc(r.name)}" title="${r.enabled===false?'فعال‌کردن':'غیرفعال‌کردن'} ${esc(r.name)}" data-act="toggle-role" data-role-id="${esc(r.id)}" ${disabled('set_role_enabled')?'disabled':''}><span class="role-switch-track" aria-hidden="true"><span></span></span><span>${r.enabled===false?'غیرفعال':'فعال'}</span></button>`;
  const protocolLabel = value => ({auto:'FTP/FTPS خودکار',ftp:'FTP معمولی','ftps-explicit':'FTPS صریح','ftps-implicit':'FTPS ضمنی',sftp:'SFTP'})[value] || 'FTP/FTPS خودکار';
  const remoteJoin = (base,name) => `${String(base||'').replace(/\/+$/,'')}/${String(name||'').replace(/^\/+/,'')}`.replace(/\/{2,}/g,'/');
  const remoteParent = value => {const path=String(value||'/').replace(/\/+$/,'');const index=path.lastIndexOf('/');return index<=0?'/':path.slice(0,index);};
  const editableRemote = name => ['php','html','htm','css','js','mjs','cjs','ts','tsx','jsx','json','xml','txt','md','sql','ini','yaml','yml','conf','env','htaccess','gitignore'].includes(String(name||'').toLowerCase().split('.').pop());
  const accessProofText = proof => !proof?'':proof.download?`دانلود محلی · ${n(proof.download.bytes)} بایت · SHA-256 ${proof.download.sha256} · ${proof.download.exportPath}`:proof.result?`${proof.result.verified?'readback تأیید شد':'readback تأیید نشد'} · ${n(proof.result.bytes)} بایت · SHA-256 ${proof.result.sha256}${proof.result.backupPath?' · پشتیبان: '+proof.result.backupPath:''}${proof.result.rolledBack?' · نسخهٔ قبلی بازگردانی شد':''}`:proof.message||'';
  const empty = text => `<div class="overview-empty">${esc(loading ? 'در حال خواندن وضعیت…' : text)}</div>`;
  const errorSlot = () => '<p id="form-error" class="error" role="alert"></p>';
  function savePref() { try { localStorage.setItem(PREF_KEY, JSON.stringify(pref)); } catch {} }
  function toast(message) {
    const el = document.getElementById('toast'); el.textContent = message; el.classList.add('visible');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('visible'), 5000);
  }
  function setView(view) { if(view!=='conversations')stopRecording(false);pref.view = view; menuOpen = false; savePref(); render();if(view==='conversations')openChat();if(view==='access')readAccessSites();if(view==='api')readApiVault(); }
  function openProject(id, taskId = null) {
    if (!project(id)) return;stopRecording(false); pref.projectId = id; pref.workspaceProjectId = id; pref.view = 'project'; pref.tab = !taskId&&(autonomousRunFor(project(id))||autonomousReceipts.has(id))?'execution':'tasks'; selectedTaskId = taskId;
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
  // Conversation and project identities are both required: a shared account or
  // project alone is never evidence that an agent belongs to a conversation.
  function contextThreadModel(c, snapshot) {
    const roles = Array.isArray(snapshot.roles) ? snapshot.roles : [];
    const tasks = Array.isArray(snapshot.tasks) ? snapshot.tasks : [];
    const runs = (Array.isArray(snapshot.autonomousRuns) ? snapshot.autonomousRuns : [])
      .filter(r=>r.conversationId===c.id && !!c.projectId && r.projectId===c.projectId);
    const runTasks = new Set(runs.flatMap(r=>Array.isArray(r.taskIds)?r.taskIds:[]));
    const members = c.kind==='group' ? (Array.isArray(c.roleIds)?c.roleIds:[]).map(id=>({id,role:roles.find(r=>r.id===id)||null})) : [];
    const runGroups = runs.map(run=>({run,agents:(Array.isArray(run.agents)?run.agents:[]).map(agent=>({agent,tasks:tasks.filter(t=>t.projectId===run.projectId && runTasks.has(t.id) && (Array.isArray(run.taskIds)?run.taskIds:[]).includes(t.id) && (t.agentId===agent.id || (!t.agentId && t.roleId===agent.id)))}))}));
    const delegated = tasks.filter(t=>!!c.projectId && t.projectId===c.projectId && t.sourceConversationId===c.id && !runTasks.has(t.id));
    return {members,runGroups,delegated};
  }
  function contextThreadDetails(c, model) {
    const group = model.members.length ? `<div class="context-tree-label">اعضای گروه</div>${model.members.map(({id,role})=>`<div class="context-agent"><i class="context-agent-dot ${role?.enabled===false?'off':''}"></i><span><strong dir="auto">${esc(role?.name||'نقش ثبت‌نشده')}</strong><small>${role ? esc(accountName(role.profileId))+(role.enabled===false?' · غیرفعال':' · عضو گروه') : 'این نقش دیگر در فهرست ایجنت‌ها نیست'}</small></span></div>`).join('')}` : c.kind==='group' ? '<p class="context-tree-empty">عضوی برای این گروه ثبت نشده است.</p>' : `<div class="context-agent"><i class="context-agent-dot neutral"></i><span><strong>حساب گفتگو</strong><small dir="auto">${esc(accountName(c.profileId))}${c.model?' · '+esc(c.model):''}</small></span></div>`;
    const runs = model.runGroups.map(({run,agents})=>`<div class="context-tree-label">اجرای مرتبط · ${esc(date(run.createdAt))} · ${esc(autonomousStatus(run.status).label)}</div>${agents.length?agents.map(({agent,tasks})=>`<div class="context-agent"><i class="context-agent-dot neutral"></i><span><strong dir="auto">${esc(agent.name||agent.role||'ایجنت ثبت‌شده')}</strong><small>${esc(agent.role||'نقش اجرا')}${agent.profileId?' · '+esc(accountName(agent.profileId)):''}</small>${tasks.length?tasks.map(t=>`<button type="button" class="context-agent-task" data-task="${esc(t.id)}"><span dir="auto">${esc(t.title||'کار ثبت‌شده')}</span><em>${esc(status(t).label)}</em></button>`).join(''):'<small>تسک قابل مشاهده‌ای وصل نشده است.</small>'}</span></div>`).join(''):'<p class="context-tree-empty">هنوز ایجنتی در این اجرا ثبت نشده است.</p>'}`).join('');
    const delegated = model.delegated.length ? `<div class="context-tree-label">کارهای واگذارشده از گفتگو</div>${model.delegated.map(t=>`<div class="context-agent"><i class="context-agent-dot neutral"></i><span><strong dir="auto">${esc(state.roles.find(r=>r.id===t.roleId)?.name||accountName(t.profileId))}</strong><button type="button" class="context-agent-task" data-task="${esc(t.id)}"><span dir="auto">${esc(t.title||'کار ثبت‌شده')}</span><em>${esc(status(t).label)}</em></button></span></div>`).join('')}` : '';
    return group+runs+delegated;
  }
  function contextThreads() {
    const visibleConversations=pref.view==='conversations'&&pref.conversationId?arr(state.conversations).filter(c=>c.id===pref.conversationId):arr(state.conversations);
    const conversations=visibleConversations.slice().sort((a,b)=>(Date.parse(b.updatedAt)||0)-(Date.parse(a.updatedAt)||0));
    if(!conversations.length)return '<p class="context-tree-empty">هنوز گفتگویی ثبت نشده است.</p>';
    return conversations.map(c=>{
      const model=contextThreadModel(c,state),expanded=pref.contextExpandedChats.includes(c.id),executionAgents=model.runGroups.reduce((sum,item)=>sum+item.agents.length,0);
      const parts=[c.kind==='group'?n(model.members.length)+' عضو':'حساب گفتگو',executionAgents?n(executionAgents)+' ایجنت اجرا':'',model.delegated.length?n(model.delegated.length)+' کار واگذارشده':''].filter(Boolean);
      if(c.status&&c.status!=='idle'&&c.status!=='completed')parts.push(chatStatusLabel(c.status));
      const description=parts.join(' · ');
      return `<div class="context-thread ${pref.view==='conversations'&&pref.conversationId===c.id?'selected':''}"><div class="context-thread-head"><button type="button" class="context-expand" data-context-expand="${esc(c.id)}" aria-expanded="${expanded}" aria-label="${expanded?'بستن':'بازکردن'} ایجنت‌های ${esc(c.title||'گفتگو')}">${ico('chevron')}</button><button type="button" class="context-thread-open" data-conversation="${esc(c.id)}" title="${esc(description)}"><strong dir="auto">${esc(c.title||'گفتگو')}</strong><small>${esc(description)}</small></button></div>${expanded?`<div class="context-thread-children">${contextThreadDetails(c,model)}</div>`:''}</div>`;
    }).join('');
  }
  function workspaceSection(key,title,icon,body,count='') {
    const open=pref.workspaceSections[key];return `<button type="button" class="workspace-section-heading" data-workspace-section="${key}" aria-expanded="${open}"><span>${ico(icon)}<strong>${title}</strong></span><span>${count?`<small>${esc(count)}</small>`:''}${ico('chevron')}</span></button>${open?`<div class="workspace-section-content">${body}</div>`:''}`;
  }
  let archiveInChat = false, chatListOpen = false;
  function workspaceScope() {
    const conversation = pref.view === 'conversations' ? state.conversations.find(c => c.id === pref.conversationId) : null;
    const projectId = pref.view === 'project' ? pref.projectId : conversation ? conversation.projectId : pref.workspaceProjectId;
    return { conversation, project: projectId ? project(projectId) : null, projectId };
  }
  function workspaceOutputs() {
    const { conversation: c, project: p } = workspaceScope();
    const runs = arr(state.autonomousRuns).filter(r => c ? !!c.projectId && r.conversationId === c.id && r.projectId === c.projectId : p ? r.projectId === p.id : true);
    const files = runs.flatMap(r => arr(r.outputs).filter(o => o.deletion?.status !== 'deleted').map(o => ({ run: r, output: o })));
    const cDetails = c && conversationDetails.get(c.id)?.data;
    const conversationApiIds = new Set(arr(cDetails?.messages).flatMap(m => arr(m.apiTasks)).map(t => t.id));
    const api = arr(state.apiTasks).filter(t => t.outputDeletion?.status !== 'deleted' && (c ? conversationApiIds.has(t.id) : p ? t.projectId === p.id : true));
    const entries = [...files.map(({run,output}) => ({ kind:'run', id:run.id, projectId:run.projectId, title:output.title||output.filename||'فایل ثبت‌شده', detail:(archivedProject(run.projectId)?.name||'پروژه')+' · '+outputAgent(output,run), at:run.updatedAt||run.createdAt })), ...api.map(t => ({kind:'api', id:t.id, projectId:t.projectId||'', title:t.prompt||t.model||'پاسخ API', detail:'خروجی مستقل API · '+(archivedProject(t.projectId)?.name||'بدون پروژه'), at:t.updatedAt||t.createdAt}))].sort((a,b)=>(Date.parse(b.at)||0)-(Date.parse(a.at)||0));
    const label = c ? 'این گفتگو' : p ? 'این پروژه' : 'همهٔ پروژه‌ها';
    return `<div class="smart-scope"><span>${esc(label)}</span><span>${c&&!cDetails?'—':n(entries.length)}</span></div>${c&&!cDetails?'<p class="smart-muted">در حال خواندن خروجی API…</p>':''}${entries.slice(0,3).map(x=>`<button type="button" class="smart-output" data-workspace-output="${esc(x.kind)}" data-output-id="${esc(x.id)}" data-project-id="${esc(x.projectId)}" title="${esc(x.detail)}" aria-label="${esc(x.title)} · ${esc(x.detail)}"><span class="smart-output-icon">${ico(x.kind==='api'?'code':'doc')}</span><span><strong dir="auto">${esc(x.title)}</strong>${x.kind==='api'?'<small class="smart-type">API مستقل</small>':''}</span>${ico('chevron')}</button>`).join('')||'<p class="smart-empty">خروجی‌ای ثبت نشده است.</p>'}<button type="button" class="smart-link" data-act="workspace-archive-all">همهٔ خروجی‌ها ${ico('chevron')}</button>`;
  }
  function workspaceProjectMap() {
    const { conversation:c, project:p } = workspaceScope();
    if(!p) return `<p class="smart-caption">${c?'این گفتگو به پروژه‌ای وصل نیست.':'یک پروژه را برای دیدن وضعیت آن انتخاب کن.'}</p>${state.projects.slice(0,3).map(x=>`<button type="button" class="smart-project-select" data-project="${esc(x.id)}">${ico('folder')}<span dir="auto">${esc(x.name)}</span>${ico('chevron')}</button>`).join('')}<button type="button" class="smart-link" data-view="projects">همهٔ پروژه‌ها ${ico('chevron')}</button>`;
    const tasks = tasksFor(p), runs = autonomousRunsFor(p), count = runs.reduce((sum,r)=>sum+arr(r.outputs).filter(o=>o.deletion?.status!=='deleted').length,0);
    return `<div class="smart-project-name" title="${esc(p.goal||'هدف پروژه هنوز ثبت نشده است.')}">${ico('folder')}<div><strong dir="auto">${esc(p.name)}</strong><small>${c?'گفتگو':'پروژه'}</small></div></div><div class="smart-map-grid"><button type="button" data-workspace-map="document" data-project-id="${esc(p.id)}"><strong>هدف</strong><small>${esc(planLabel(p.plan))}</small></button><button type="button" data-workspace-map="tasks" data-project-id="${esc(p.id)}"><strong>کارها</strong><small>${n(tasks.length)} تسک</small></button><button type="button" data-workspace-map="team" data-project-id="${esc(p.id)}"><strong>تیم</strong><small>${n(arr(runs[0]?.agents).length)} ایجنت اجرا</small></button><button type="button" data-workspace-map="outputs" data-project-id="${esc(p.id)}"><strong>خروجی</strong><small>${n(count)} فایل</small></button></div><button type="button" class="smart-link" data-project="${esc(p.id)}">بازکردن پروژه ${ico('chevron')}</button>`;
  }
  function workspaceControls() {
    if(!state.roles.length)return '<p class="workspace-hint">هنوز نقشی ثبت نشده است.</p>';
    return `<p class="workspace-hint">وضعیت هر نقش در همهٔ پروژه‌ها اعمال می‌شود.</p>${state.roles.map(role=>`<div class="workspace-control"><span dir="auto">${esc(role.name)}</span>${roleSwitch(role)}</div>`).join('')}`;
  }
  function contextPanel() {
    return `<aside class="context-panel" id="workspace-context" aria-label="فضای کار مستقل">${window.TenXLayout.handle('context')}<header class="context-heading"><span>${ico('folder')}<strong>پنل جزئیات گفتگو</strong></span><button type="button" class="context-close-btn" data-act="toggle-context" aria-label="بستن پنل جزئیات" title="بستن این پنل و بازشدن کامل فضای چت">${ico('close')}<span>بستن</span></button></header><div class="workspace-body"><div class="workspace-connection"><i class="dot"></i><span class="context-freshness"></span><time class="context-read-at"></time></div><section class="workspace-chats"></section><section class="workspace-outputs"></section><section class="workspace-map"></section></div></aside>`;
  }
  function updateContext() {
    if(!workspaceRoot)return;
    const set=(selector,value)=>{const el=workspaceRoot.querySelector(selector);if(el)el.textContent=value;};
    set('.context-freshness',loading?'در حال خواندن':current()?'متصل':'وضعیت تازه نیست');set('.context-read-at',date(state.readAt));
    workspaceRoot.querySelector('.workspace-connection .dot')?.classList.toggle('offline',!current());
    const patch=(selector,content)=>{
      const el=workspaceRoot.querySelector(selector);if(!el||el._workspaceContent===content)return;
      const scrolls=['.context-thread-list'].map(key=>({key,top:el.querySelector(key)?.scrollTop||0}));
      const focused=el.contains(document.activeElement)?document.activeElement:null;
      const focusKey=['data-workspace-section','data-context-expand','data-conversation','data-role-id'].find(key=>focused?.hasAttribute(key));
      const focusValue=focusKey&&focused.getAttribute(focusKey);
      el.innerHTML=content;el._workspaceContent=content;
      for(const item of scrolls){const next=el.querySelector(item.key);if(next)next.scrollTop=item.top;}
      if(focusKey){const next=[...el.querySelectorAll('button')].find(button=>button.getAttribute(focusKey)===focusValue);next?.focus({preventScroll:true});}
    };
    patch('.workspace-chats',workspaceSection('chats',pref.view==='conversations'&&pref.conversationId?'ایجنت‌های این گفتگو':'ایجنت‌های گفتگوها','agents',pref.workspaceSections.chats?`<div class="context-thread-list">${contextThreads()}</div>`:'',pref.view==='conversations'&&pref.conversationId?'':n(state.conversations.length)));
    patch('.workspace-outputs',workspaceSection('outputs','خروجی‌ها','doc',pref.workspaceSections.outputs?workspaceOutputs():''));
    patch('.workspace-map',workspaceSection('map','نقشهٔ پروژه','grid',pref.workspaceSections.map?workspaceProjectMap():''));
  }
  function renderWorkspace() {
    if(!workspaceRoot)return;if(!workspaceRoot.firstElementChild)workspaceRoot.innerHTML=contextPanel();
    workspaceRoot.hidden=!pref.contextOpen;root.classList.toggle('workspace-open',pref.contextOpen);updateContext();
  }
  function systemMapView() {
    const flows = [
      ['از پروژه تا اجرا','هدف و طرح پروژه به تسک‌ها، نقش‌ها و محیط اجرای آن‌ها وصل می‌شوند.','projects','باز کردن پروژه‌ها'],
      ['از نتیجه تا پذیرش','خروجی و شواهد در پروژه بررسی می‌شوند؛ آماده‌شدن پاسخ، پذیرش دستی نیست.','outputs','دیدن خروجی‌ها'],
      ['گفتگو و تیم','گفتگوی تکی یا گروهی از حساب‌ها، نقش‌ها و مدل‌های انتخاب‌شده استفاده می‌کند.','conversations','باز کردن گفتگوها'],
      ['اتصال‌ها و ابزارها','حساب‌ها، دسترسی‌ها، مخزن API و GitHub از بخش‌های جداگانه مدیریت می‌شوند.','access','مدیریت دسترسی‌ها']
    ];
    return `${head('نقشهٔ سیستم','راهنمای ارتباط بخش‌ها؛ این صفحه وضعیت زندهٔ اجراها را نشان نمی‌دهد.')}<div class="system-map">${flows.map(([title,description,view,label],index)=>`<section class="system-map-card"><span class="map-number">${n(index+1)}</span><div><h2>${esc(title)}</h2><p>${esc(description)}</p><button type="button" data-view="${view}">${esc(label)} ${ico('chevron')}</button></div></section>`).join('')}</div>`;
  }
  function folderChatRow(c) {
    const active=pref.view==='conversations'&&pref.conversationId===c.id;
    return `<div class="codex-chat-row"><button type="button" class="codex-chat ${active?'active':''}" data-conversation="${esc(c.id)}" title="${esc(c.title||'گفتگو')}"><span dir="auto">${esc(c.title||'گفتگو')}</span>${['running','preparing','queued'].includes(c.status)?'<i class="chat-running" title="در حال پردازش"></i>':''}</button><button type="button" class="codex-chat-delete" data-act="chat-delete" data-conversation-id="${esc(c.id)}" aria-label="حذف گفتگو ${esc(c.title||'گفتگو')}" title="حذف گفتگو" ${!!pending||!current()||['running','unknown_delivery'].includes(c.status)?'disabled':''}>${ico('trash')}</button></div>`;
  }
  function sidebarView() {
    const projects=state.projects,conversations=arr(state.conversations),known=new Set(projects.map(p=>p.id));
    const floating=conversations.filter(c=>!c.projectId||!known.has(c.projectId));
    const sidebarAction=matchMedia('(max-width:700px)').matches?'بستن':pref.sidebarCollapsed?'بازکردن':'جمع‌کردن';
    return `<aside class="sidebar codex-sidebar" aria-label="ناوبری">${window.TenXLayout.handle('sidebar')}<div class="codex-brand"><span class="codex-mark"><img src="/app-icon.png" alt=""></span><strong>10XAgents</strong><button type="button" data-act="toggle-sidebar" aria-label="${sidebarAction} نوار کناری" title="${sidebarAction} نوار کناری">${ico('menu')}</button></div>
      <nav class="codex-main-nav" aria-label="بخش‌های اصلی"><button type="button" class="codex-nav ${pref.view==='overview'?'active':''}" data-view="overview" aria-label="داشبورد" title="داشبورد">${ico('grid')}<span>داشبورد</span></button><button type="button" class="codex-nav" data-act="chat-new" aria-label="گفتگوی جدید" title="گفتگوی جدید">${ico('plus')}<span>گفتگوی جدید</span></button><button type="button" class="codex-nav ${pref.view==='roles'?'active':''}" data-view="roles" aria-label="ایجنت‌ها" title="ایجنت‌ها">${ico('agents')}<span>ایجنت‌ها</span></button></nav>
      <div class="codex-tree-wrap"><div class="codex-section-label"><span>پروژه‌ها</span><button type="button" data-act="new-folder" aria-label="پروژه جدید" title="پروژه جدید">${ico('plus')}</button></div><div class="codex-tree">${projects.map((p,index)=>{const open=pref.openFolders.includes(p.id),chats=conversations.filter(c=>c.projectId===p.id);return `<div class="codex-folder"><div class="codex-folder-line"><button type="button" class="codex-folder-toggle" data-folder-toggle="${esc(p.id)}" aria-expanded="${open}" title="${esc(p.name)}">${ico('folder')}<span dir="auto">${esc(p.name)}</span>${ico('chevron')}</button><button type="button" class="folder-new-chat" data-act="folder-new-chat" data-project-id="${esc(p.id)}" aria-label="گفتگوی جدید در ${esc(p.name)}" title="گفتگوی جدید">${ico('plus')}</button><details class="folder-menu"><summary aria-label="عملیات ${esc(p.name)}" title="عملیات پروژه">•••</summary><div><button type="button" data-project="${esc(p.id)}">جزئیات پروژه</button><button type="button" data-act="remove-project" data-project-id="${esc(p.id)}" ${disabled('remove_project')?'disabled':''}>حذف پروژه</button></div></details></div>${open?`<div class="codex-folder-children">${chats.map(folderChatRow).join('')||'<span class="tree-empty">هنوز گفتگویی ندارد</span>'}</div>`:''}</div>`;}).join('')||'<p class="tree-empty">هنوز پروژه‌ای نیست</p>'}</div>${floating.length?`<div class="codex-section-label standalone-label"><span>گفتگوهای مستقل</span></div><div class="codex-standalone">${floating.map(folderChatRow).join('')}</div>`:''}</div>
      <div class="codex-bottom"><button type="button" class="codex-tool unified-settings-btn" data-act="unified-settings">${ico('spark')}<strong>مرکز تنظیمات ۱۰X</strong></button><details class="codex-settings" ${['accounts','access','api','github','map','projects'].includes(pref.view)?'open':''}><summary>${ico('link')}<span>تنظیمات و ابزارها</span>${ico('chevron')}</summary><div>${[['projects','folder','مدیریت پروژه‌ها'],['accounts','link','حساب‌ها'],['access','lock','دسترسی‌ها'],['api','code','مخزن API'],['github','github','GitHub'],['map','activity','نقشهٔ سیستم'],['outputs','doc','همهٔ خروجی‌ها']].map(([v,i,label])=>`<button type="button" class="codex-tool ${pref.view===v?'active':''}" data-view="${v}">${ico(i)}<span>${label}</span></button>`).join('')}<button type="button" class="codex-tool" data-act="chat-group-new">${ico('agents')}<span>گفتگوی گروهی جدید</span></button></div></details><div class="codex-preview-state"><i class="dot ${current()?'':'offline'}"></i><span>${current()?'منبع متصل':'وضعیت تازه در دسترس نیست'}</span></div></div></aside>`;
  }

  function render() {
    const selectState=window.TenXSelects?.capture(root);
    const focusedSelectId=document.activeElement?.closest('.tenx-select')?.querySelector('select')?.id;
    const p = project();
    const scope = `${pref.view}:${pref.projectId}:${pref.tab}:${pref.conversationId}`;
    const sameScope=root.dataset.scope===scope;
    const scroll = sameScope ? root.querySelector('.main-scroll')?.scrollTop || 0 : 0;
    const horizontal=sameScope?[...root.querySelectorAll('.data-scroll,.project-tabs,.workspace-tabs')].map(el=>el.scrollLeft):[];
    const chatScroll=root.querySelector('.chat-messages'),chatTop=chatScroll?.scrollTop||0,chatBottom=chatScroll?chatScroll.scrollHeight-chatScroll.scrollTop-chatScroll.clientHeight<80:true,chatOptionsOpen=sameScope&&root.querySelector('.chat-options')?.open;
    const focusedId=['chat-text','output-search','access-path','api-key','api-prompt'].includes(document.activeElement?.id)?document.activeElement.id:null,caret=focusedId?document.activeElement.selectionStart:null;
    if(!pref.openFolders.length && !pref.foldersInitialized && state.projects.length){pref.openFolders=[state.projects[0].id];pref.foldersInitialized=true;}
    root.innerHTML = `<div class="shell ${menuOpen ? 'nav-open' : ''} ${pref.sidebarCollapsed ? 'sidebar-collapsed' : ''}">${sidebarView()}
      <div class="main"><header class="topbar"><div class="breadcrumb"><button type="button" class="menu-toggle" data-act="menu" aria-label="باز کردن منو">${ico('menu')}</button>${ico(pref.view === 'project' ? 'folder' : 'grid')}<span class="breadcrumb-workspace">فضای کار</span><span class="breadcrumb-separator">/</span><strong dir="auto">${esc(pref.view === 'project' ? p?.name || 'پروژه' : views[pref.view])}</strong></div><div class="top-actions"><span class="prototype-label">نسخه خصوصی</span><button type="button" class="live-badge ${current() ? 'connected' : 'stale'}" data-act="refresh" ${readBusy ? 'disabled' : ''} title="خواندن وضعیت">${ico('refresh')}<span>${loading ? 'خواندن…' : current() ? 'متصل' : 'قطع / کهنه'}</span><small>${date(state.readAt)}</small></button>${window.TenXLayout.controls(ico('layout'))}<button type="button" class="topbar-settings-btn" data-act="unified-settings" title="مرکز تنظیمات یکپارچه ۱۰X">${ico('spark')}<span>تنظیمات ۱۰X</span></button><button type="button" class="context-toggle ${pref.contextOpen?'active':''}" data-act="toggle-context" aria-expanded="${pref.contextOpen}" aria-controls="workspace-context" aria-label="${pref.contextOpen?'بستن':'بازکردن'} جزئیات فضای کار" title="ایجنت‌ها، خروجی و پروژه">${ico('list')}</button></div></header>
      ${connectionNotice()}${actionError ? `<div class="connection-alert" role="alert">${esc(actionError)}${btn('بستن', 'dismiss-error', 'close')}</div>` : ''}
      <div class="workbench-layout no-context"><main class="content workspace-content">${pref.view === 'conversations' ? conversationsView() : pref.view === 'project' && p ? projectView(p) : `<div class="main-scroll overview-scroll"><div class="page-content">${pref.view === 'outputs' ? outputArchive() : pref.view === 'accounts' ? accountsView() : pref.view === 'access' ? accessView() : pref.view === 'api' ? apiVaultView() : pref.view === 'roles' ? rolesView() : pref.view === 'github' ? githubView() : pref.view === 'projects' ? projectsView() : pref.view === 'map' ? systemMapView() : overviewView()}</div></div>`}</main></div>
      <footer class="workspace-footer"><span><i class="dot ${current() ? '' : 'offline'}"></i>${pending ? 'درخواست: ' + esc(pending) : 'وضعیت از API واقعی'}<b>·</b>${date(state.readAt)}</span><span>${ico('lock')}پایان پاسخ ≠ پذیرش نتیجه</span></footer></div></div>`;
    renderWorkspace();root.dataset.scope = scope; const scroller = root.querySelector('.main-scroll'); if (scroller) scroller.scrollTop = scroll;
    if(sameScope)[...root.querySelectorAll('.data-scroll,.project-tabs,.workspace-tabs')].forEach((el,i)=>{el.scrollLeft=horizontal[i]||0;});

    window.TenXSelects?.refresh(root,selectState);
    if(focusedSelectId)document.getElementById(focusedSelectId+'-trigger')?.focus();
    const chatNext=root.querySelector('.chat-messages');if(chatNext)chatNext.scrollTop=chatBottom?chatNext.scrollHeight:chatTop;
    if(chatOptionsOpen){const options=root.querySelector('.chat-options');if(options)options.open=true;}
    if(focusedId){const input=root.querySelector('#'+focusedId);input?.focus();try{input?.setSelectionRange(caret,caret);}catch{}}
    if (modal.open && modal.dataset.taskId) validateDiffModal();
  }
  function helpDetails(text,label='راهنما') {return text?`<details class="hint-disclosure"><summary>${ico('doc')}<span>${esc(label)}</span></summary><p>${esc(text)}</p></details>`:'';}
  function head(title, subtitle, actions = '') { return `<div class="overview-heading"><div><h1>${esc(title)}</h1>${helpDetails(subtitle)}</div><div class="controls-row">${actions}</div></div>`; }
  function section(title, count, body, actions = '') { return `<section class="overview-section"><header class="section-bar"><div><h2>${esc(title)}</h2>${count == null ? '' : `<span>${n(count)}</span>`}</div>${actions}</header>${body}</section>`; }
  function projectTable() {
    if (!state.projects.length) return empty('هنوز پروژه‌ای ثبت نشده است. پروژه را با مسیر Git، هدف و معیار تحویل بسازید.');
    return `<div class="data-scroll"><table class="data-table projects-table"><thead><tr><th>پروژه / مسیر</th><th>طرح / اجرا</th><th>تسک</th><th>اجرا</th><th>بازبینی دستی</th><th>پذیرش دستی</th></tr></thead><tbody>${state.projects.map(p => {
      const ts = workersFor(p);
      return `<tr><td><div class="project-cell"><button type="button" class="cell-link" data-project="${esc(p.id)}">${ico('folder')}<span><strong dir="auto">${esc(p.name)}</strong><small class="code-label">${esc(p.path)}</small></span></button>${btn('','remove-project','trash','small icon-only danger',!!pending||!current(),`data-project-id="${esc(p.id)}" aria-label="حذف پروژه ${esc(p.name)}" title="حذف پروژه"`)}</div></td><td>${esc(autonomousRunFor(p)?autonomousStatus(autonomousRunFor(p).status).label:planLabel(p.plan))}</td><td>${n(ts.length)}</td><td class="running">${n(ts.filter(t => ['running','preparing'].includes(t.status)).length)}</td><td class="review">${n(ts.filter(t => t.status === 'response_ready' && !accepted(t)).length)}</td><td class="green">${n(ts.filter(accepted).length)}</td></tr>`;
    }).join('')}</tbody></table></div>`;
  }
  function taskTable(tasks, showProject = true) {
    if (!tasks.length) return empty(search || taskFilter !== 'all' ? 'تسکی با این فیلتر یافت نشد.' : 'هنوز تسکی ثبت نشده است.');
    return `<div class="data-scroll"><table class="data-table tasks-table"><thead><tr><th>تسک${showProject ? ' / پروژه' : ''}</th><th>مسئول</th><th>مرحله</th><th>آخرین ثبت</th></tr></thead><tbody>${tasks.map(t => `<tr class="${selectedTaskId === t.id ? 'selected' : ''}"><td><button type="button" class="cell-link" data-task="${esc(t.id)}">${ico(status(t).icon)}<span><strong dir="auto">${esc(t.title)}</strong><small>${showProject ? esc(project(t.projectId)?.name || t.projectId) + ' · ' : ''}<span dir="ltr">${esc(t.id.slice(0,12))}</span>${t.readOnly ? ' · سابقهٔ فقط‌خواندنی' : ''}</small></span></button></td><td><span class="table-owner">${avatar(owner(t))}<span>${esc(accountName(owner(t)))}</span></span></td><td>${badge(t)}</td><td><time>${date(t.updatedAt)}</time></td></tr>`).join('')}</tbody></table></div>`;
  }
  function accountTable() {
    if (!state.accounts.length) return empty('حسابی از موتور نصب‌شده خوانده نشده است. خطاهای منبع یا مدیریت حساب‌ها را بررسی کنید.');
    return `<div class="data-scroll"><table class="data-table accounts-table"><thead><tr><th>حساب</th><th>سرویس</th><th>ورود ثبت‌شده</th><th>تسک فعال</th></tr></thead><tbody>${state.accounts.map(a => `<tr><td><span class="table-owner">${avatar(a.id)}<span><strong>${esc(a.name || a.id)}</strong><small dir="ltr">${esc(a.email || a.id)}</small></span></span></td><td dir="ltr">${esc(a.provider || 'نامشخص')}</td><td><span class="state-pill ${a.loggedIn === true ? 'neutral' : 'amber'}">${a.loggedIn === true ? (a.kind==='api'?(a.provider==='cline-cli'?'ورود CLI موجود':'کلید ثبت‌شده'):'ورود موجود') : a.loggedIn === false ? 'بدون ورود' : 'نامشخص'}</span></td><td>${n(state.tasks.filter(t => owner(t) === a.id && ['running','preparing'].includes(t.status)).length)}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function overviewView() {
    const active = state.tasks.filter(t => ['running','preparing'].includes(t.status));
    const loggedInAccounts = state.accounts.filter(a => a.loggedIn === true);
    const recentProjects = state.projects.slice(0, 3);
    const recentOutputs = arr(state.autonomousRuns).flatMap(r => arr(r.outputs)).slice(-4).reverse();

    const metrics = [
      ['پروژه‌ها', n(state.projects.length), 'folder', `${n(state.projects.length)} پروژه ثبت‌شده`],
      ['تسک‌های فعال', n(active.length), 'activity', active.length ? 'در حال اجرای موازی' : 'سیستم آماده'],
      ['حساب‌های متصل', `${n(loggedInAccounts.length)} / ${n(state.accounts.length)}`, 'agents', 'احراز هویت فعال'],
      ['خروجی‌های تأییدشده', n(state.tasks.filter(accepted).length || recentOutputs.length), 'spark', 'ثبت‌شده با هش SHA']
    ];

    const launchpadHtml = `
      <div class="tenx-launchpad">
        <h2 class="tenx-launchpad-title">${ico('spark')}لانچ‌پد عملیات و دسترسی سریع</h2>
        <div class="tenx-launchpad-grid">
          ${recentProjects.length ? recentProjects.map(p => `
            <div class="tenx-launch-card" data-project="${esc(p.id)}">
              <div class="tenx-card-head">
                <span class="tenx-card-icon">${ico('folder')}</span>
                <span class="tenx-card-badge">پروژه فعال</span>
              </div>
              <strong dir="auto">${esc(p.name)}</strong>
              <small class="code-label" dir="ltr">${esc(p.path)}</small>
              <div class="tenx-card-action">
                <span>ورود به میزکار پروژه</span>
                <span>←</span>
              </div>
            </div>
          `).join('') : `
            <div class="tenx-launch-card" data-view="projects">
              <div class="tenx-card-head"><span class="tenx-card-icon">${ico('plus')}</span></div>
              <strong>افزودن اولین پروژه</strong>
              <small>پوشه Git محلی یا ریپازیتوری گیت‌هاب را متصل کنید.</small>
            </div>
          `}
          <div class="tenx-launch-card" data-act="new-chat">
            <div class="tenx-card-head">
              <span class="tenx-card-icon">${ico('chat')}</span>
              <span class="tenx-card-badge amber">گفتگو</span>
            </div>
            <strong>گفتگوی جدید با ایجنت</strong>
            <small>ارسال پرامپت مستقیم و هماهنگی سریع با مدل‌ها</small>
            <div class="tenx-card-action">
              <span>شروع گفتگو</span>
              <span>←</span>
            </div>
          </div>
          <div class="tenx-launch-card" data-view="access">
            <div class="tenx-card-head">
              <span class="tenx-card-icon">${ico('lock')}</span>
              <span class="tenx-card-badge green">امنیت و هاست</span>
            </div>
            <strong>مدیریت سرور و هاستینگ</strong>
            <small>کنترل اتصال‌های cPanel، FTPS و Windows Vault</small>
            <div class="tenx-card-action">
              <span>بررسی دسترسی‌ها</span>
              <span>←</span>
            </div>
          </div>
        </div>
      </div>
    `;

    const guidanceHtml = `
      <div class="tenx-guidance-box">
        <div class="tenx-guidance-header">
          <span class="tenx-guidance-badge">${ico('activity')}</span>
          <div>
            <strong>باکس راهنمای هوشمند و پایش سیستم (10X System Monitor)</strong>
            <small>هسته ویندوزی ۱۰XAgents فعال است و دسترسی به Windows Credential Manager و کارت شبکه فیزیکی برقرار می‌باشد.</small>
          </div>
        </div>
        <div class="tenx-guidance-tags">
          <span class="tenx-tag"><i class="dot"></i> هسته ویندوز: پایدار</span>
          <span class="tenx-tag"><i class="dot"></i> Credential Manager: متصل</span>
          <span class="tenx-tag"><i class="dot"></i> ایزولاسیون Git Worktree: فعال</span>
        </div>
      </div>
    `;

    const activeTasksHtml = `
      <div class="tenx-dashboard-section">
        <div class="tenx-section-head">
          <h3>تسک‌های فعال و در صف</h3>
          <span class="badge ${active.length ? 'running' : 'neutral'}">${n(active.length)} تسک</span>
        </div>
        ${active.length ? `
          <div class="codex-task-list">
            ${active.map(t => `
              <button type="button" class="codex-active-task" data-task="${esc(t.id)}">
                <span>
                  <strong dir="auto">${esc(t.title)}</strong>
                  <small>${esc(project(t.projectId)?.name || 'پروژه')}</small>
                </span>
                ${badge(t)}
              </button>
            `).join('')}
          </div>
        ` : `
          <div class="tenx-empty-state">
            <span class="empty-icon">${ico('spark')}</span>
            <p>تمام تسک‌ها تکمیل شده‌اند یا در انتظار هدف‌گذاری جدید هستند.</p>
          </div>
        `}
      </div>
    `;

    return `
      <div class="codex-dashboard">
        <div class="codex-dashboard-head">
          <div class="dashboard-title-row">
            <h1>داشبورد عملیات ایجنت‌ها</h1>
            <span class="dashboard-status-pill"><span class="pulse-dot"></span> آماده به کار</span>
          </div>
          <p class="dashboard-subtitle">مرکز هدایت چندایجنت، کنترل مخازن Git و استقرار مستقیم پروژه‌ها</p>
        </div>

        <div class="codex-metrics">
          ${metrics.map(([label, value, icon, desc], i) => `
            <div class="codex-metric">
              <span>${ico(icon)}${label}</span>
              <strong>${value}</strong>
              <small>${desc}</small>
            </div>
          `).join('')}
        </div>

        ${guidanceHtml}
        ${launchpadHtml}
        ${activeTasksHtml}
      </div>
    `;
  }
  function projectsView() { return head('پروژه‌ها', 'هر پروژه تب، طرح و سابقهٔ مستقل دارد.', btn('پروژه جدید','new-project','plus','primary',disabled('create_project'))) + section('پروژه‌های ثبت‌شده',state.projects.length,projectTable()); }
  function accountsView() {
    const management=state.accountManagement||{},migration=management.migration;
    const migrationLabel={copying:'در حال کپی',verifying:'در حال بررسی',committing:'در حال ثبت',completed:'کامل شد',failed:'ناموفق',interrupted:'متوقف‌شده'};
    const migrationText=migration?`<p class="source-note">انتقال: ${esc(migrationLabel[migration.status]||migration.status)} · ${n(migration.profiles)} حساب · ${n(migration.files)} فایل · ${n(Math.round((migration.bytes||0)/1048576))} مگابایت${migration.error?' · '+esc(migration.error):''}</p>`:'';
    const rows=state.accounts.map(a=>{if(a.kind==='api')return `<tr><td><strong>${esc(a.name)}</strong><small class="code-label" dir="ltr">${esc(apiProviderName(a.provider))}</small></td><td>${esc(apiProviderName(a.provider))}</td><td>${a.provider==='cline-cli'?(a.loggedIn?'ورود CLI موجود':'ورود CLI در دسترس نیست'):(a.loggedIn?'کلید ثبت‌شده':'کلید در دسترس نیست')}</td><td>سلامت مدل و سهمیه جدا بررسی می‌شود</td><td><button type="button" class="btn small" data-view="api">مخزن API</button></td></tr>`;const live=arr(accountOverview?.profiles).find(x=>x.profile?.id===a.id),probe=accountProbes.get(a.id)||arr(management.probes).find(p=>p.profileId===a.id),attr=`data-profile-id="${esc(a.id)}"`;return `<tr><td><strong>${esc(a.name)}</strong><small class="code-label" dir="ltr">${esc(a.id)}</small></td><td>${esc(a.provider)}</td><td>${a.loggedIn?'ورود ذخیره‌شده':'نیازمند ورود'}${live?.isRunning?' · برنامه باز است':''}</td><td>${probe?`<span class="state-pill ${probe.available?'green':'amber'}">${probe.available?'در آخرین بررسی متصل':'در آخرین بررسی ناموفق'}</span><small>${esc(probe.source||'')} · ${date(probe.at)}${probe.error?' · '+esc(probe.error):''}</small>`:'بررسی نشده'}</td><td class="account-actions">${btn('بررسی اتصال','account-probe','refresh','small',!!pending,attr)}<details class="action-menu account-more"><summary>سایر عملیات</summary><div>${btn('ورود','account-login','link','small',!!pending||!management.nativeAvailable,attr)}${btn('باز کردن','account-launch','play','small',!!pending||!management.nativeAvailable,attr)}${btn('تمرکز','account-focus','activity','small',!!pending||!management.nativeAvailable,attr)}${btn('توقف','account-stop','close','small',!!pending||!management.nativeAvailable,attr)}${btn('پوشه','account-folder','folder','small',!!pending||!management.nativeAvailable,attr)}${btn('ویرایش','account-edit','doc','small',!!pending||!management.nativeAvailable,attr)}</div></details></td></tr>`;}).join('');
    return `${head('مدیریت حساب‌ها','ورود، اتصال و پروفایل‌ها در فضای دادهٔ اختصاصی 10XAgents اداره می‌شوند.',btn('حساب جدید','account-new','plus','primary',!!pending||!management.nativeAvailable)+btn('وارد کردن حساب‌های قبلی','account-import-modal','folder','',!!pending||['copying','verifying','committing'].includes(migration?.status)))}${runtimeErrors()}<p class="source-note" dir="ltr">${esc(management.root||'')}</p>${migrationText}${section('حساب‌ها',state.accounts.length,state.accounts.length?`<div class="data-scroll"><table class="data-table accounts-table"><thead><tr><th>حساب</th><th>سرویس</th><th>وضعیت ورود</th><th>اتصال واقعی</th><th>عملیات</th></tr></thead><tbody>${rows}</tbody></table></div>`:empty('هنوز حسابی در 10XAgents ثبت نشده است.'),btn('خواندن وضعیت برنامه‌ها','account-overview','refresh','small',!!pending||!management.nativeAvailable))}${helpDetails('«ورود ذخیره‌شده» صرفاً وجود دادهٔ احراز هویت است؛ دکمهٔ بررسی اتصال از مسیر واقعی سرویس پاسخ می‌گیرد. ورود تازه در مرورگر ایزولهٔ همان حساب تکمیل می‌شود.','دربارهٔ اتصال')}`;
  }
  function planLabel(plan) {
    if (!plan) return 'بدون طرح';
    if (plan.status === 'blocked') return 'طرح مسدود / نیازمند رفع مانع';
    if (plan.error || plan.status === 'failed') return 'طرح ناموفق / نیازمند بررسی';
    if (plan.approved) return `نسخه ${n(plan.version)} تأییدشده`;
    const labels = { generating:'در حال تولید',ready:'در انتظار تأیید',invalidated:'نقش‌ها تغییر کرده؛ طرح تازه لازم است',stale:'طرح تازه لازم است' };
    return `نسخه ${n(plan.version)} · ${labels[plan.status] || plan.status || 'در انتظار تأیید'}`;
  }
  function projectView(p) {
    const ts = tasksFor(p), active = ts.some(t => ['preparing','running'].includes(t.status));
    const run=autonomousRunFor(p),receipt=autonomousReceipts.get(p.id),hasReceipt=!!run||!!receipt;
    const tabs = [['execution','اجرای پروژه','spark'],['tasks','تسک‌ها','list'],['document','هدف و طرح','doc'],['team','تیم','agents'],['activity','رویدادها','activity'],['git','Git و ادغام','code']];
    return `<div class="project-tabs" role="tablist" aria-label="پروژه‌ها">${state.projects.map(x => `<button type="button" role="tab" aria-selected="${x.id === p.id}" class="project-tab ${x.id === p.id ? 'active' : ''}" data-project="${esc(x.id)}">${ico('folder')}<span dir="auto">${esc(x.name)}</span></button>`).join('')}</div>
      <div class="workbench-head"><div class="project-identity"><span class="project-icon">${ico('folder')}</span><div><h1 dir="auto">${esc(p.name)}</h1><p class="project-meta code-label">${esc(p.path)}</p></div></div><div class="controls-row">${btn(hasReceipt?'وضعیت اجرای خودکار':'اجرای خودکار از هدف',hasReceipt?'autonomous-view':'autonomous-run','spark','primary',hasReceipt?false:disabled('autonomous_run')||active||!p.goal||!p.criteria||!defaultCoordinator(p),`data-project-id="${esc(p.id)}"`)}${canCreateAutonomousRun(p)?btn('اجرای تازه از هدف','autonomous-new-run','plus','',false,`data-project-id="${esc(p.id)}"`):''}<details class="manual-run-controls"><summary>اجرای دستی</summary><div class="controls-row">${btn('طرح با CoS','plan','spark','',disabled('plan') || active || !p.goal || !p.criteria,`data-project-id="${esc(p.id)}"`)}${btn('شروع اجرا','start','play','',disabled('start') || !p.plan?.approved || active || !arr(p.plan.tasks).length,`data-project-id="${esc(p.id)}"`)}</div></details></div></div>
      <div class="workspace-tabs"><div role="tablist" aria-label="نمای پروژه">${tabs.map(([id,label,icon]) => `<button type="button" class="tab ${pref.tab === id ? 'active' : ''}" role="tab" aria-selected="${pref.tab === id}" data-tab="${id}">${ico(icon)}${label}${id === 'tasks' ? `<span>${n(ts.length)}</span>` : ''}</button>`).join('')}</div><span class="workspace-status">${esc(run?autonomousStatus(run.status).label:planLabel(p.plan))}</span></div>
      <div class="main-scroll project-scroll" role="tabpanel">${pref.tab === 'execution' ? `${btn('مشاهدهٔ خروجی‌ها · '+n(autonomousRunsFor(p).reduce((count,r)=>count+arr(r.outputs).length,0))+' فایل','output-project','doc','output-shortcut',false,`data-project-id="${esc(p.id)}"`)}${autonomousView(p)}` : pref.tab === 'outputs' ? outputArchive(p) : pref.tab === 'document' ? documentView(p) : pref.tab === 'team' ? rolesView(p) : pref.tab === 'activity' ? eventsView(p) : pref.tab === 'git' ? gitView(p) : projectTasks(p)}</div>`;
  }
  function projectTasks(p) {
    const all = tasksFor(p), filtered = all.filter(t => (taskFilter === 'all' || status(t).type === taskFilter) && (!search || `${t.title} ${t.id} ${accountName(owner(t))}`.toLowerCase().includes(search.toLowerCase())));
    const selected = all.find(t => t.id === selectedTaskId);
    return `<div class="task-toolbar"><div class="task-filters">${[['all','همه'],['running','اجرا'],['verified','بررسی خودکار'],['review','بازبینی'],['green','پذیرش دستی'],['error','خطا'],['amber','نامشخص / مسدود']].map(([id,label]) => `<button type="button" class="filter-btn ${taskFilter === id ? 'active' : ''}" data-filter="${id}">${label}</button>`).join('')}</div><div class="task-search"><input id="task-search" aria-label="جستجوی تسک‌ها" placeholder="جستجوی تسک" value="${esc(search)}"></div></div><div class="project-task-layout ${selected ? '' : 'no-detail'}"><section class="overview-section">${taskTable(filtered,false)}</section>${selected ? `<aside class="task-detail"><div class="detail-head"><h2>جزئیات تسک</h2><div class="controls-row">${btn('حذف','remove-task','close','small danger',!!pending||!current()||['preparing','running','unknown_delivery'].includes(selected.status),`data-task-id="${esc(selected.id)}" title="حذف از فهرست"`)}${btn('بستن','close-detail','close','small')}</div></div>${taskDetail(selected)}</aside>` : ''}</div>`;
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
    if(p&&(autonomousRunFor(p)||Array.isArray(p.agents)))return head('تیم همین اجرا','اعضای ثبت‌شدهٔ اجرا؛ تنظیم نقش‌های سراسری در ایجنت‌هاست.')+autonomousTeam(autonomousRunFor(p)||{projectId:p.id,agents:p.agents,taskIds:tasksFor(p).map(t=>t.id)});
    return `<div class="codex-agents"><div class="codex-page-title"><div><h1>ایجنت‌ها</h1><p>نقش‌ها و حساب‌ها</p></div>${btn('ایجنت جدید','new-role','plus','primary',disabled('create_role'))}</div><div class="codex-agent-list">${state.roles.length?state.roles.map(r=>`<article class="codex-agent-row"><span class="codex-agent-icon">${ico('agents')}</span><div class="codex-agent-copy"><strong dir="auto">${esc(r.name)}</strong><small dir="auto">${esc(r.description)} · ${esc(accountName(r.profileId))}${r.apiModel?' · '+esc(r.apiModel):''}</small></div><div class="codex-agent-actions">${roleSwitch(r)}${btn('','edit-role','edit','small icon-only',disabled('save_roles'),`data-role-id="${esc(r.id)}" aria-label="ویرایش ${esc(r.name)}" title="ویرایش"`)}${btn('','remove-role','trash','small icon-only danger',disabled('remove_role'),`data-role-id="${esc(r.id)}" aria-label="حذف ${esc(r.name)}" title="حذف"`)}</div></article>`).join(''):empty('هنوز ایجنتی ثبت نشده است.')}</div></div>`;
  }
  function defaultCoordinator(p) {
    const chosen=autonomousCoordinators.get(p?.id);
    if(account(chosen)?.provider==='codex')return chosen;
    return state.accounts.find(a=>a.id==='codex-acc-1'&&a.provider==='codex')?.id || state.accounts.find(a=>a.provider==='codex')?.id || '';
  }
  function autonomousStatus(value) {
    const labels={planning:['انتخاب تیم و برنامه‌ریزی','running'],running:['در حال اجرای کارها','running'],repairing:['ترمیم کار توسط CoS','running'],verifying:['بررسی خروجی‌های واقعی','review'],succeeded:['بررسی خودکار تکمیل شد','green'],blocked:['پایان مرحله / نیازمند بررسی','neutral'],uncertain:['در انتظار همگام‌سازی','amber'],cancelled:['بایگانی‌شده','neutral']};
    const pair=labels[value]||[value||'وضعیت ثبت نشده','amber'];return {label:pair[0],type:pair[1]};
  }
  function canCreateAutonomousRun(p) {
    if(!p||disabled('autonomous_run')||!p.goal||!p.criteria||!defaultCoordinator(p))return false;
    const runs=autonomousRunsFor(p),latest=runs[0],receipt=autonomousReceipts.get(p.id);
    if(!latest||!['succeeded','blocked','cancelled'].includes(latest.status)||runs.some(r=>['planning','running','repairing','verifying','uncertain'].includes(r.status))||tasksFor(p).some(t=>['running','preparing','unknown_delivery'].includes(t.status)))return false;
    return !receipt || (!receipt.pending&&!receipt.uncertain&&runs.some(r=>r.id===receipt.requestId));
  }
  function autonomousTeam(run) {
    const agents=arr(run.agents),ids=new Set(arr(run.taskIds)),agentIds=new Set(agents.map(a=>a.id));
    const unassigned=state.tasks.filter(t=>t.projectId===run.projectId&&ids.has(t.id)&&!agentIds.has(t.agentId||t.roleId));
    if(!agents.length&&!unassigned.length)return empty('تیم هنوز از نتیجهٔ واقعی CoS ثبت نشده است.');
    return `<div class="autonomous-agent-list">${agents.map(a=>{
      const owned=state.tasks.filter(t=>t.projectId===run.projectId&&ids.has(t.id)&&(t.agentId===a.id||(!t.agentId&&t.roleId===a.id)));
      return `<article class="autonomous-agent"><header>${avatar(a.profileId)}<div><h3>${esc(a.name)}</h3><span>${esc(a.role || 'نقش ثبت نشده')} · ${esc(accountName(a.profileId))}</span></div></header><p>${esc(a.description)}</p><div class="agent-task-status">${owned.length?owned.map(t=>`<button type="button" data-task="${esc(t.id)}"><span>${esc(t.title)}</span><span>${badge(t)}${t.verification?.kind==='automated-output'?`<small class="automatic-task-scope">بررسی خودکار: ${t.verification.status==='passed'?'پاس‌شده':t.verification.status==='failed'?'ناموفق':'اثبات نشده'}</small>`:''}</span></button>`).join(''):'<span class="source-note">تسک اجرایی برای این نقش هنوز ثبت نشده است.</span>'}</div></article>`;
    }).join('')}</div>${unassigned.length?`<div class="unassigned-tasks"><strong>کارهای بدون انتساب مشخص به ایجنت این اجرا</strong><p>حساب مشترک به‌تنهایی برای تعیین صاحب کار کافی نیست.</p>${unassigned.map(t=>`<button type="button" data-task="${esc(t.id)}">${esc(t.title)} ${badge(t)}</button>`).join('')}</div>`:''}`;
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
    if(o.deletion)return `<span class="state-pill ${o.deletion.status==='deleted'?'neutral':'error'}">${o.deletion.status==='deleted'?'حذف‌شده':'حذف کامل نشده'}</span>`;
    if(o.manualReview?.accepted&&o.manualReview.sha256===o.sha256&&o.availability?.status==='available')return '<span class="state-pill green">تأیید دستی خروجی</span>';
    if(o.availability?.status&&o.availability.status!=='available')return `<span class="state-pill error">${o.availability.status==='missing'?'فایل ناموجود':'فایل نامعتبر'}</span>`;
    if(o.kind==='run-report')return '<span class="state-pill neutral">گزارش اجرا</span>';
    const t=task(o.taskId);return accepted(t||{})?'<span class="state-pill green">پذیرش دستی</span>':`<span class="state-pill ${automaticallyVerified(t||{})?'green':'amber'}">${automaticallyVerified(t||{})?'بررسی خودکار پاس‌شده':'نیازمند بررسی'}</span><small class="output-quality">${automaticallyVerified(t||{})?'کیفیت: پذیرش دستی ثبت نشده':''}</small>`;
  }
  function outputButtons(o,r,small=true){
    const attrs=`data-run-id="${esc(r.id)}" data-output-id="${esc(o.id)}"`;
    if(o.deletion?.status==='deleted')return '<span class="source-note">فایل از آرشیو حذف شده است.</span>';
    const valid=!o.deletion&&(!o.availability||o.availability.status==='available'),accepted=o.manualReview?.accepted&&o.manualReview.sha256===o.sha256;
    return btn(downloadingOutputs.has(o.id)?'آماده‌سازی…':'دریافت','output-download','doc',small?'small':'primary',!current()||downloadingOutputs.has(o.id)||!valid,attrs)+btn('جزئیات','output-details','list','small',false,attrs)+btn(accepted?'تأییدشده':'تأیید','output-accept','check','small',!!pending||!current()||!valid||accepted,attrs)+btn('حذف کامل','output-delete','trash','small danger',!!pending||!current(),attrs);
  }
  function runDelivery(r,archive=false){
    if(archive&&r.noticeDismissed)return '';

    const final=arr(r.outputs).filter(o=>o.kind!=='run-report'&&!o.deletion),s=autonomousStatus(r.status),complete=r.status==='succeeded'&&!r.deliveryRemovedAt;
    return `<div class="run-delivery"><div><strong>${complete?`${n(final.length)} خروجی نهایی تحویل شده`:`${n(final.length)} فایل در آرشیو ثبت شد`}</strong><p>${esc(archivedProject(r.projectId)?.name||r.projectId)} · ${date(r.createdAt)} <span class="state-pill ${s.type}">${esc(s.label)}</span></p></div><div class="controls-row">${archive?btn('','output-notice-dismiss','close','small',false,`data-run-id="${esc(r.id)}" title="حذف اعلان" aria-label="حذف اعلان اجرا"`):''}${complete?btn('دریافت همه','output-bundle','doc','small primary',disabled('autonomous_bundle'),`data-run-id="${esc(r.id)}"`):''}${archive?'':btn('مشاهده در آرشیو','output-archive','folder','small',false,`data-run-id="${esc(r.id)}" data-project-id="${esc(r.projectId)}"`)}</div>${r.bundleError||r.error?`<p class="source-note delivery-note">${esc(r.bundleError||r.error)}</p>`:''}</div>`;
  }
  function conversationOutputs(c){
    const apiTasks=arr(c.messages).flatMap(message=>arr(message.apiTasks)),api=apiTaskResults(apiTasks);
    const runs=arr(state.autonomousRuns).filter(r=>r.conversationId===c.id&&r.projectId===c.projectId).sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt));
    return (api?`<details class="chat-message system compact-outputs" open aria-label="پاسخ‌های API این گفتگو"><summary><span>${ico('code')}پاسخ‌های API · ${n(apiTasks.length)}</span>${ico('chevron')}</summary><div class="compact-outputs-body">${api}</div></details>`:'')+runs.map(r=>`<details class="chat-message system chat-output-delivery compact-outputs" open aria-label="خروجی‌های این اجرا"><summary><span>${ico('doc')}خروجی‌ها · ${n(arr(r.outputs).length)} فایل</span><small>${esc(autonomousStatus(r.status).label)}</small>${ico('chevron')}</summary><div class="compact-outputs-body">${runDelivery(r)}<div class="chat-output-list">${arr(r.outputs).map(o=>`<article class="chat-output-file"><div><strong>${esc(o.title||o.filename)}</strong><p>${esc(outputAgent(o,r))} · ${esc(outputType(o))} · ${outputSize(o.size)}</p><small dir="ltr">${esc(o.filename)}</small></div><details class="output-actions" open><summary>عملیات</summary><div class="controls-row">${outputButtons(o,r)}</div></details></article>`).join('')||'<p class="source-note">هنوز فایل نهایی ثبت نشده است؛ پاسخ مدل جای فایل خروجی را نمی‌گیرد.</p>'}</div>${helpDetails('بررسی خودکار فایل‌ها از پذیرش دستی کیفیت جداست.','معنای وضعیت')}</div></details>`).join('');
  }
  function apiTaskResults(tasks,compact=false){
    const labels={running:'در حال اجرای مدل API',completed:'پاسخ دریافت شد؛ نیازمند بررسی',failed:'ناموفق',cancelled:'لغوشده',unknown_delivery:'نتیجه نامشخص',provider_limit:'پاسخ در سقف سرویس متوقف شد'};
    return tasks.map(saved=>{
      const task=arr(state.apiTasks).find(t=>t.id===saved.id)||saved,deleted=task.outputDeletion?.status==='deleted',accepted=task.availability?.status==='available'&&task.manualReview?.accepted&&task.manualReview.sha256===(task.bundleSha256||task.outputSha256),attrs=`data-api-task-id="${esc(task.id)}"`;
      if(compact&&task.noticeDismissed)return '';
      const dismiss=compact&&task.noticeDismissible?btn('','output-api-notice-dismiss','close','small',!!pending||!current(),`${attrs} title="حذف اعلان خطا" aria-label="حذف اعلان خطا"`):'';
      return `<section class="chat-message system api-task-output"><header><span>${ico('code')}ایجنت API · <b dir="ltr">${esc(task.model)}</b></span><small>${deleted?'خروجی حذف‌شده':esc(labels[task.status]||task.status)}</small><time>${date(task.updatedAt)}</time>${dismiss}</header>${task.prompt?`<p class="api-prompt">${esc(task.prompt)}</p>`:''}${task.error?(compact?`<details class="api-output-error"><summary>جزئیات خطا</summary><p class="error">${esc(task.error)}</p></details>`:`<p class="error">${esc(task.error)}</p>`):''}${!compact&&task.executionPath?`<p class="source-note" dir="ltr">${esc(task.executionPath)}</p>`:''}${helpDetails(n(arr(task.events).length)+' فعالیت ثبت‌شده · '+n(arr(task.changedFiles).length)+' فایل تغییرکرده · '+(accepted?'تأیید دستی خروجی ثبت شده':'پذیرش کیفیت ثبت نشده'),'جزئیات')}${deleted?'<p class="source-note">فایل‌ها و کپی‌های تحویل از آرشیو برنامه پاک شده‌اند.</p>':`${task.outputDeletion?.error?`<p class="error">${esc(task.outputDeletion.error)}</p>`:''}${arr(task.events).length?`<details><summary>فعالیت ابزارها</summary>${task.events.map(event=>`<p dir="ltr">${esc(event.tool)} · ${esc(event.path||'')} · ${esc(event.status)}${event.error?' · '+esc(event.error):''}</p>`).join('')}</details>`:''}${task.text?`<details><summary>پاسخ کامل مدل API</summary><pre class="response-box" dir="auto">${esc(task.text)}</pre></details>`:''}<div class="controls-row">${/^\/api\/api-tasks\/[0-9a-f-]+\/output$/i.test(task.url||'')?`<a class="btn small" href="${esc(task.url)}" download="${esc(task.filename||`api-${task.id}.json`)}">${ico('doc')}${task.filename?.endsWith('.zip')?(task.deliveryKind==='partial'?'دریافت فایل‌های ناقص (ZIP)':'دریافت فایل‌های برنامه (ZIP)'):'دریافت خروجی API'}</a>`:''}${task.sha256||task.bundleSha256||task.outputSha256?btn(accepted?'تأییدشده':'تأیید','output-api-accept','check','small',!!pending||!current()||!task.url||accepted,attrs)+btn('حذف کامل','output-api-delete','trash','small danger',!!pending||!current()||task.status==='running',attrs):''}</div>`}</section>`;
    }).join('');
  }
  function outputArchive(p=null){
    const projectId=p?.id||outputFilters.projectId,runs=arr(state.autonomousRuns).filter(r=>!projectId||r.projectId===projectId).sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt));
    if(outputFilters.runId&&!runs.some(r=>r.id===outputFilters.runId))outputFilters.runId='';
    const shown=runs.filter(r=>!outputFilters.runId||r.id===outputFilters.runId),query=outputFilters.query.trim().toLowerCase();
    const rows=shown.flatMap(r=>arr(r.outputs).filter(o=>o.deletion?.status!=='deleted').map(o=>({r,o}))).filter(({r,o})=>!query||`${o.title} ${o.filename} ${outputAgent(o,r)} ${archivedProject(r.projectId)?.name}`.toLowerCase().includes(query));
    return `${head('خروجی‌ها',p?`آرشیو فایل‌های نهایی ${p.name}`:'جست‌وجو و مدیریت خروجی‌های پروژه‌ها؛ فایل‌ها به همان اجرای ثبت‌شده متصل‌اند.')}
      <div class="archive-scope"><strong>API مستقل</strong>${helpDetails('پاسخ‌های مستقل API در این بخش جدا هستند؛ فیلتر اجرا فقط بر فایل‌های اجرا اثر می‌گذارد.','فیلترها')}</div>${apiTaskResults(arr(state.apiTasks).filter(task=>task.outputDeletion?.status!=='deleted').filter(task=>(!projectId||task.projectId===projectId)&&(!query||`${task.model} ${task.prompt}`.toLowerCase().includes(query))).sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)),true)}
      <div class="output-toolbar"><div class="field"><label for="output-search">جست‌وجوی خروجی</label><input id="output-search" type="search" value="${esc(outputFilters.query)}" placeholder="عنوان، فایل یا ایجنت"></div>${p?'':`<div class="field"><label for="output-project-filter">پروژه</label><select id="output-project-filter"><option value="">همهٔ پروژه‌ها</option>${[...state.projects,...arr(state.removedProjects)].map(x=>`<option value="${esc(x.id)}" ${projectId===x.id?'selected':''}>${esc(x.name)}</option>`).join('')}</select></div>`}<div class="field"><label for="output-run-filter">اجرا</label><select id="output-run-filter"><option value="">همهٔ اجراها</option>${runs.map(r=>`<option value="${esc(r.id)}" ${outputFilters.runId===r.id?'selected':''}>${date(r.createdAt)} · ${esc(archivedProject(r.projectId)?.name||r.projectId)} · ${esc(autonomousStatus(r.status).label)}</option>`).join('')}</select></div></div>
      <div class="archive-runs"><div class="archive-scope"><strong>اعلان‌های اجرا</strong>${helpDetails('اعلان‌ها بر اساس فیلتر پروژه و اجرا هستند؛ جست‌وجوی متنی روی فایل‌ها اعمال می‌شود.','فیلترها')}</div>${shown.map(r=>runDelivery(r,true)).join('')}</div>${section('فایل‌های ثبت‌شده',rows.length,rows.length?`<div class="data-scroll"><table class="data-table output-table"><thead><tr><th>خروجی / فایل</th><th>پروژه / ایجنت</th><th>اجرا</th><th>نوع / اندازه</th><th>بررسی</th><th>دریافت</th></tr></thead><tbody>${rows.map(({r,o})=>`<tr><td><strong>${esc(o.title||o.filename)}</strong><small dir="ltr">${esc(o.filename)}</small></td><td>${esc(archivedProject(r.projectId)?.name||r.projectId)}<small>${esc(outputAgent(o,r))}</small></td><td>${date(r.createdAt)}<small dir="ltr">${esc(r.id.slice(0,8))}</small></td><td>${esc(outputType(o))}<small dir="ltr">${outputSize(o.size)}</small></td><td>${outputState(o)}</td><td><div class="controls-row">${outputButtons(o,r)}</div></td></tr>`).join('')}</tbody></table></div>`:empty(query?'خروجی مطابق جست‌وجو یافت نشد.':'در این محدوده هنوز فایل نهایی ثبت نشده است.'))}${helpDetails('آرشیو از سوابق سرور خوانده می‌شود. دانلود فایل به‌معنی پذیرش دستی کیفیت آن نیست.','دربارهٔ خروجی')}`;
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
    const s=autonomousStatus(run.status),selectedTaskIds=new Set(arr(run.taskIds)),missing=arr(run.taskIds).filter(id=>!task(id)&&!arr(state.hiddenTaskIds).includes(id)),tasks=state.tasks.filter(t=>t.projectId===p.id&&selectedTaskIds.has(t.id));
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
      if(!response.ok||result?.ok!==true||!Array.isArray(result.data?.sites))throw new Error(result?.error||'فهرست هستهٔ داخلی دسترسی‌ها معتبر نبود.');
      access={status:'read',sites:result.data.sites,error:'',readAt:result.data.readAt,backend:result.data.backend};
      if(!access.sites.some(site=>site.id===accessSelected)){accessSelected=access.sites[0]?.id||'';accessPath=access.sites[0]?.remotePath||'';accessListing=null;accessTest=null;}
    } catch(error){access={...access,status:'error',error:error.message||'ارتباط با هستهٔ داخلی دسترسی‌های 10XAgents برقرار نشد.'};}
    render();
  }
  async function readAccessPath(path=accessPath){
    accessPath=path||'/';
    accessListing=await requestAction('access_ftp_list',{siteId:accessSelected,remotePath:accessPath});
    render();
    return accessListing;
  }
  function accessView() {
    const site=access.sites.find(item=>item.id===accessSelected);
    const credential=(enabled,stored)=>!enabled?'تعریف نشده':stored?'<span class="state-pill green">ذخیره‌شده</span>':'<span class="state-pill amber">اعتبارنامه ندارد</span>';
    const rows=access.sites.map(item=>`<tr class="${item.id===accessSelected?'selected':''}"><td><strong>${esc(item.name)}</strong><small class="code-label" dir="ltr">${esc(item.domain||item.id)}</small><small>${esc(protocolLabel(item.ftp?.protocol))}</small></td><td>${credential(item.services?.ftp,item.credentials?.ftp)}</td><td>${credential(item.services?.cpanel,item.credentials?.cpanel)}</td><td><div class="controls-row">${btn('انتخاب سایت','access-select','folder','small',false,`data-site-id="${esc(item.id)}"`)}${btn('ویرایش','access-edit','edit','small',false,`data-site-id="${esc(item.id)}"`)}</div></td></tr>`).join('');
    const listing=accessListing?.siteId===accessSelected?accessListing:null,test=accessTest?.siteId===accessSelected?accessTest:null;
    const breadcrumbs=accessPath.split('/').filter(Boolean).map((part,index,parts)=>`<button type="button" data-act="access-folder" data-access-path="/${parts.slice(0,index+1).join('/')}">${esc(part)}</button>`).join('<span>/</span>');
    const files=listing?.success?`<div class="data-scroll access-files"><table class="data-table"><thead><tr><th>نام</th><th>نوع</th><th>اندازه</th><th>تغییر</th><th>عملیات</th></tr></thead><tbody>${listing.items.map(item=>`<tr><td><button type="button" class="cell-link" data-act="${item.directory?'access-folder':'access-file-edit'}" data-access-path="${esc(item.path)}" data-access-name="${esc(item.name)}">${ico(item.directory?'folder':'doc')}<span dir="auto">${esc(item.name)}</span></button></td><td>${item.directory?'پوشه':'فایل'}</td><td>${item.directory?'—':n(item.size)}</td><td dir="ltr">${esc(item.modified||'—')}</td><td><div class="controls-row access-row-actions">${item.directory?'':btn(editableRemote(item.name)?'ویرایش':'خواندن','access-file-edit','edit','small',false,`data-access-path="${esc(item.path)}" data-access-name="${esc(item.name)}"`)+btn('دانلود','access-download','doc','small',false,`data-access-path="${esc(item.path)}"`)+btn('کپی/انتقال','access-transfer','link','small',false,`data-access-path="${esc(item.path)}" data-access-name="${esc(item.name)}"`)}${btn('حذف','access-delete','trash','small danger',false,`data-access-path="${esc(item.path)}" data-directory="${item.directory}" data-access-name="${esc(item.name)}"`)}</div></td></tr>`).join('')}</tbody></table></div>${listing.truncated?'<p class="source-note">فقط ۵۰۰ مورد نخست نمایش داده شد.</p>':''}`:listing?`<p class="error" role="alert">${esc(listing.message||'خواندن پوشه ناموفق بود.')}</p>`:'';
    return `${head('دسترسی‌ها','سایت‌ها و اعتبارنامه‌ها در هستهٔ خود 10XAgents مدیریت می‌شوند؛ رمزها در Windows Credential Manager می‌مانند.',btn('تازه‌خوانی','access-refresh','refresh','primary',access.status==='loading')+btn('سایت جدید','access-new','plus','',!!pending)+`<details class="action-menu"><summary>ابزارها و سابقه</summary><div>${btn('مخزن اعتبارنامه','access-credentials','lock','',!!pending)}${btn('مسیر اتصال','access-network','link','',!!pending)}${btn('تنظیمات قدیمی','access-legacy-sites','doc','',!!pending)}${btn('انتقال تاریخچهٔ 10xAccess','access-import-history','doc','',!!pending)}${btn('همهٔ رویدادها','access-history','activity','',!!pending)}</div></details>`)}
      ${access.backend?`<p class="source-note">هستهٔ داخلی 10XAgents · نسخهٔ ${esc(access.backend.version)} · اعتبارنامه‌های مستقل ویندوز</p>`:''}
      ${access.status==='error'?`<div class="connection-alert" role="alert">${esc(access.error)}</div>`:''}
      ${access.status==='loading'?'<p class="source-note">در حال خواندن از هستهٔ دسترسی 10XAgents…</p>':''}
      ${access.status==='unread'?'<p class="source-note">فهرست سایت‌ها هنوز خوانده نشده است.</p>':''}
      ${access.status==='read'?section('سایت‌های متصل',access.sites.length,access.sites.length?`<div class="data-scroll"><table class="data-table"><thead><tr><th>سایت</th><th>انتقال فایل</th><th>cPanel</th><th>جزئیات</th></tr></thead><tbody>${rows}</tbody></table></div>`:empty('سایتی هنوز تعریف نشده است.')):''}
      ${site?section('هاب فایل‌های هاست',null,`<div class="access-detail"><div class="access-hub-head"><p><strong>${esc(site.name)}</strong> <span dir="ltr">${esc(site.domain||site.id)}</span> · ${esc(protocolLabel(site.ftp?.protocol))}</p><div class="controls-row">${btn('بررسی '+protocolLabel(site.ftp?.protocol),'access-test','refresh','small',!!pending||!site.services?.ftp,`data-service="ftp"`)}${btn('بررسی cPanel','access-test','refresh','small',!!pending||!site.services?.cpanel,`data-service="cpanel"`)}${btn('cPanel UAPI','access-cpanel','code','small',!!pending||!site.services?.cpanel)}</div></div>${test?`<p class="${test.success?'source-note':'error'}" role="status">${test.success?'اتصال برقرار شد':'اتصال ناموفق بود'} · ${esc(test.message)} · ${date(test.checkedAt)}</p>`:''}<label class="access-path-label" for="access-path">مسیر پوشهٔ انتقال</label><div class="controls-row access-path-row"><input id="access-path" class="access-path-input" dir="ltr" value="${esc(accessPath)}" placeholder="${esc(site.remotePath||'/')}" aria-label="مسیر پوشهٔ انتقال">${btn('بازکردن','access-list','folder','small',!!pending||!site.services?.ftp)}${btn('پیش‌فرض','access-default','refresh','small',!!pending||!site.services?.ftp)}</div><nav class="access-breadcrumb" aria-label="مسیر هاست"><button type="button" data-act="access-folder" data-access-path="/">ریشه</button>${breadcrumbs?'<span>/</span>'+breadcrumbs:''}</nav><div class="controls-row access-toolbar">${btn('بالا','access-up','chevron','small',!!pending||accessPath==='/')}${btn('فایل جدید','access-new-file','doc','small',!!pending)}${btn('پوشه جدید','access-mkdir','plus','small',!!pending)}${btn('آپلود','access-upload','plus','small primary',!!pending)}${btn('رویدادها','access-activity','activity','small',!!pending)}</div>${listing?`<p class="source-note">${esc(listing.message||'')} · ${date(listing.readAt)}${listing.success?' · '+n(listing.count)+' مورد':''}</p>`:''}${accessProof?`<p class="access-proof ${accessProof.success===false?'error':'source-note'}" role="status">${esc(accessProof.message||'')}${accessProofText(accessProof)?' · '+esc(accessProofText(accessProof)):''}</p>`:''}${files}</div>`) : ''}
      ${helpDetails('نوشتن و آپلود ابتدا از نسخهٔ قبلی پشتیبان می‌گیرند و سپس همان فایل را دوباره از هاست می‌خوانند؛ فقط تطابق SHA-256 به‌عنوان موفقیت نمایش داده می‌شود.','دربارهٔ انتقال')}`;
  }
  async function readApiVault() {
    if(!current())return;
    apiVault.status='loading';apiVault.error='';render();
    try{
      const status=await requestAction('api_status');
      apiVault.configured=status?.configured===true;apiVault.keys=arr(status?.keys);apiVault.activeKeyId=status?.activeKeyId||null;apiVault.status='read';
      if(!apiVault.configured){apiVault.models=[];apiVault.model='';}render();
    }catch(e){apiVault.status='error';apiVault.error=e.message;render();}
  }
  async function readApiModels() {
    apiVault.error='';
    try{
      const data=await requestAction('api_models');
      if(!Array.isArray(data?.models))throw new Error('فهرست مدل‌های سرویس معتبر نیست.');
      apiVault.models=data.models;apiVault.readAt=data.readAt;
      if(!apiVault.models.some(model=>model.id===apiVault.model))apiVault.model=apiVault.models[0]?.id||'';
    }catch(e){apiVault.models=[];apiVault.model='';apiVault.error=e.message;}
    render();
  }
  const apiProviderName = provider => ({openrouter:'OpenRouter','cline-cli':'Cline · CLI رایگان','openai-compatible':'API سازگار با OpenAI'}[provider]||provider||'API');
  function apiKeyModal(keyId='') {
    const key=apiVault.keys.find(item=>item.id===keyId);
    showModal(key?'ویرایش عنوان':'افزودن حساب API',`<form id="api-key-form" data-key-id="${esc(key?.id||'')}"><div class="field"><label for="api-key-name">عنوان حساب</label><input id="api-key-name" name="name" required maxlength="80" value="${esc(key?.name||'')}" placeholder="مثلاً حساب شخصی"></div>${key?'':`<div class="field"><label for="api-provider">سرویس</label><select id="api-provider" name="provider"><option value="openrouter">OpenRouter</option><option value="cline-cli">Cline · مدل‌های رایگان از CLI رسمی</option><option value="openai-compatible">API سازگار با OpenAI</option></select></div><div class="field" id="api-endpoint-field" hidden><label for="api-base-url">آدرس پایهٔ API</label><input id="api-base-url" name="baseUrl" dir="ltr" placeholder="https://example.com/v1/"><label><input type="checkbox" name="freeOnly" checked> فقط مدل‌های دارای قیمت صفر</label><small>با برداشتن این گزینه، هزینهٔ مدل طبق سرویس است؛ رایگان‌بودن تضمین نمی‌شود.</small></div><div class="field" id="api-secret-field"><label for="api-key-secret">کلید API</label><input id="api-key-secret" name="key" type="password" required autocomplete="new-password" spellcheck="false" dir="ltr" placeholder="کلید را وارد کنید"></div>`}<p class="source-note" id="api-provider-note">${key?'مقدار کلید و نوع اتصال تغییر نمی‌کند.':'کلید در Windows Credential Manager ذخیره می‌شود؛ حساب‌های قبلی حفظ می‌شوند.'}</p>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn(key?'ذخیرهٔ عنوان':'افزودن حساب','api-save','check','primary',!!pending)}`);
  }
  function updateApiProvider(){
    const f=modal.querySelector('#api-key-form');if(!f)return;const cli=f.elements.provider.value==='cline-cli',custom=f.elements.provider.value==='openai-compatible';
    f.querySelector('#api-secret-field').hidden=cli;f.elements.key.required=!cli;f.querySelector('#api-endpoint-field').hidden=!custom;f.elements.baseUrl.required=custom;
    f.querySelector('#api-provider-note').textContent=cli?'از ورود فعلی Cline CLI استفاده می‌شود؛ کلید API لازم نیست. فقط نام این اتصال ذخیره می‌شود و مدل‌های رایگان از فهرست رسمی خوانده می‌شوند.':'کلید در Windows Credential Manager ذخیره می‌شود؛ حساب‌های قبلی حفظ می‌شوند.';
    window.TenXSelects?.refresh(modal);
  }
  function apiVaultView() {
    const configured=apiVault.configured,models=arr(apiVault.models),result=apiVault.result;
    const keys=apiVault.keys.map(key=>`<article class="api-key-item"><div class="api-key-label"><strong dir="auto">${esc(key.name)}</strong><small>${esc(apiProviderName(key.provider))}</small></div><span class="state-pill ${!key.configured?'error':key.active?'green':'neutral'}">${!key.configured?'در مخزن موجود نیست':key.active?'پیش‌فرض':'ذخیره‌شده'}</span><div class="controls-row api-key-actions">${btn('','api-key-rename','edit','small',!!pending,`data-key-id="${esc(key.id)}" title="ویرایش عنوان" aria-label="ویرایش عنوان ${esc(key.name)}"`)}${btn('بررسی اتصال','api-test','activity','small',!!pending||!key.configured,`data-key-id="${esc(key.id)}"`)}${key.active?'':btn('استفاده','api-key-select','check','small',!!pending||!key.configured,`data-key-id="${esc(key.id)}"`)}${btn('','api-remove','close','small danger',!!pending,`data-key-id="${esc(key.id)}" title="حذف کلید" aria-label="حذف کلید ${esc(key.name)}"`)}</div></article>`).join('');
    return `${head('مخزن API','کلیدهای ذخیره‌شده برای استفادهٔ ایجنت اصلی.',btn('افزودن کلید','api-key-new','plus','primary',!!pending))}
      ${apiVault.error?`<div class="connection-alert" role="alert">${esc(apiVault.error)}</div>`:''}
      ${section('کلیدها',apiVault.keys.length,`<div class="api-key-list">${keys||empty(apiVault.status==='loading'?'در حال خواندن کلیدها…':'هنوز کلیدی ثبت نشده است.')}</div>`,btn('تازه‌خوانی','api-refresh','refresh','small',!!pending))}
      ${helpDetails('فقط عنوان و سرویس نمایش داده می‌شود؛ کلیدها در Windows Credential Manager و ورود Cline در CLI رسمی خودش نگه‌داری می‌شوند.','امنیت کلید')}
      <details class="api-vault-advanced" ${apiVault.advanced?'open':''}><summary>آزمون مستقیم مدل (اختیاری)</summary>${section('درخواست مستقیم API',models.length,`<div class="api-vault-panel"><div class="controls-row">${btn('خواندن مدل‌ها','api-models','refresh','small',!!pending||!configured)}</div><div class="field"><label for="api-model">مدل</label><select id="api-model" ${!models.length?'disabled':''}>${models.length?models.map(model=>`<option value="${esc(model.id)}" ${model.id===apiVault.model?'selected':''}>${esc(model.name||model.id)}</option>`).join(''):'<option>ابتدا مدل‌ها را بخوانید</option>'}</select></div><div class="field"><label for="api-prompt">درخواست</label><textarea id="api-prompt" rows="4" placeholder="درخواست خود را بنویسید…">${esc(apiVault.prompt)}</textarea></div><div class="controls-row">${btn('ارسال درخواست','api-complete','send','primary',!!pending||!configured||!models.length||!apiVault.prompt.trim())}</div>${result?`<div class="api-result"><p class="source-note" dir="ltr">${esc(result.model)} · ${date(result.completedAt)}</p><pre class="response-box" dir="auto">${esc(result.text)}</pre></div>`:''}</div>`)}</details>`;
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
  function reasoningLabel(effort) {
    if (effort === 'low') return 'فکر: سریع (Low)';
    if (effort === 'medium') return 'فکر: متعادل (Med)';
    return 'فکر: عمیق (High)';
  }
  function modelReady() { const catalog=modelsByAccount.get(chatSelection.profileId);return catalog?.available===true && arr(catalog.models).some(m=>modelId(m)===chatSelection.model); }
  function configurationChanged(c) { return !!c && c.kind!=='group' && (c.profileId!==chatSelection.profileId || c.model!==chatSelection.model || (c.apiModel||null)!==(chatSelection.apiModel||null) || (c.projectId||null)!==(chatSelection.projectId||null) || !!c.autoRun!==!!chatSelection.autoRun); }
  function chatApiSelection(busy){
    const selected=chatSelection.apiModel,models=arr(chatApiCatalog.models),missing=selected&&!models.some(model=>model.id===selected);
    return `<div class="chat-api-selection"><div class="field"><label for="chat-api-model">مدل API برای این گفتگو</label><select id="chat-api-model" ${busy||chatSending||chatApiCatalog.status==='loading'?'disabled':''}><option value="" ${!selected?'selected':''}>انتخاب خودکار توسط CoS</option>${missing?`<option value="${esc(selected)}" selected disabled>${esc(selected)} · ${chatApiCatalog.status==='loading'?'در حال بررسی':'در فهرست زنده موجود نیست'}</option>`:''}${models.map(model=>`<option value="${esc(model.id)}" ${selected===model.id?'selected':''}>${esc(model.name||model.id)}</option>`).join('')}</select></div>${btn('مدل‌های API','chat-api-models','refresh','small',busy||chatApiCatalog.status==='loading')}<p class="${chatApiCatalog.error?'error':'source-note'}">${esc(chatApiCatalog.error|| (chatApiCatalog.status==='loading'?'در حال خواندن مدل‌های رایگان…':selected?'فقط همین مدل برای کارهای API استفاده می‌شود؛ در صورت خطا جایگزین نمی‌شود.':'ایجنت اصلی چت، مدل API مناسب هر تسک را انتخاب می‌کند.'))}</p></div>`;
  }
  async function loadChatApiModels(force=false){
    if(chatApiCatalog.status==='loading'||!force&&chatApiCatalog.status==='read'&&Date.now()-Date.parse(chatApiCatalog.readAt)<60000)return;
    chatApiCatalog={...chatApiCatalog,status:'loading',error:''};if(pref.view==='conversations')render();
    try{const data=await readApi('/api/free-models');chatApiCatalog={status:'read',models:arr(data.models),error:data.error||'',readAt:new Date().toISOString()};}
    catch(e){chatApiCatalog={status:'error',models:[],error:e.message,readAt:null};}
    if(pref.view==='conversations')render();
  }
  function chatStatusLabel(value) { return ({idle:'آمادهٔ گفتگو',queued:'در صف پاسخ',running:'در حال پردازش',preparing:'آماده‌سازی',stopping:'درخواست توقف',error:'خطای ثبت‌شده',failed:'ناموفق',unknown_delivery:'دریافت / نتیجه نامشخص',cancelled:'لغو ثبت‌شده',interrupted:'وقفهٔ تأییدشده',complete:'پاسخ ثبت‌شده',completed:'پاسخ ثبت‌شده',proposal:'پیشنهاد / اجرا نشده'})[value] || value || 'وضعیت ثبت نشده'; }
  function conversationList() {
    return arr(state.conversations).length ? state.conversations.map(c=>`<div class="conversation-row"><button type="button" class="conversation-item ${c.id===pref.conversationId?'active':''}" data-conversation="${esc(c.id)}"><strong>${c.kind==='group'?ico('agents'):''}${esc(c.title || 'گفتگو')}</strong><small>${esc(typeof c.lastMessage==='string'?c.lastMessage:c.lastMessage?.text || chatStatusLabel(c.status))}</small><time>${date(c.updatedAt)}</time></button>${btn('','chat-delete','trash','small conversation-delete',!!pending||!current()||['running','unknown_delivery'].includes(c.status),`data-conversation-id="${esc(c.id)}" aria-label="حذف گفتگو ${esc(c.title)}" title="حذف گفتگو"`)}</div>`).join('') : '<p class="conversation-list-empty">هنوز گفتگویی ثبت نشده است.</p>';
  }
  const chatAccounts = () => state.accounts.filter(a=>a.loggedIn&&arr(state.conversationCapabilities.brainProviders).includes(a.provider));
  function preferredChatProfileId(){
    const accounts=chatAccounts();
    return accounts.some(a=>a.id===pref.chatAccountId)?pref.chatAccountId:accounts.some(a=>a.id===chatSelection.profileId)?chatSelection.profileId:accounts.find(a=>a.provider==='codex')?.id||accounts[0]?.id||'';
  }
  function preferredChatModel(profileId,models=arr(modelsByAccount.get(profileId)?.models)){
    const saved=pref.chatDefaultModels?.[profileId];
    return modelId(models.find(m=>modelId(m)===saved)||models.find(m=>modelId(m)===DEFAULT_MODEL)||models[0]||{model:saved||DEFAULT_MODEL});
  }
  function rememberChatPreference(profileId,model){
    if(!profileId)return;pref.chatAccountId=profileId;
    if(model)pref.chatDefaultModels={...pref.chatDefaultModels,[profileId]:model};
    savePref();
  }
  let allChatModelsLoading=false;
  async function loadAllChatModels(force=false){
    if(allChatModelsLoading)return;allChatModelsLoading=true;
    try{await Promise.allSettled(chatAccounts().map(a=>loadModels(a.id,force)));
      if(!pref.conversationId){chatSelection.profileId=preferredChatProfileId();const catalog=modelsByAccount.get(chatSelection.profileId);if(catalog?.models?.length&&!modelReady()){chatSelection.model=preferredChatModel(chatSelection.profileId,catalog.models);rememberChatPreference(chatSelection.profileId,chatSelection.model);}}
    }finally{allChatModelsLoading=false;if(pref.view==='conversations')render();}
  }
  function chatAccountOptions(){
    const accounts=chatAccounts(),found=accounts.some(a=>a.id===chatSelection.profileId);
    return `${!found?`<option value="" selected disabled>${accounts.length?'حساب را انتخاب کنید':'حساب متصل در دسترس نیست'}</option>`:''}${accounts.map(a=>`<option value="${esc(a.id)}" ${a.id===chatSelection.profileId?'selected':''}>${esc(a.name||a.id)} · ${esc(a.kind==='api'?apiProviderName(a.provider):a.provider)}</option>`).join('')}`;
  }
  function chatModelOptions(){
    const catalog=modelsByAccount.get(chatSelection.profileId),models=arr(catalog?.models),found=models.some(m=>modelId(m)===chatSelection.model);
    if(!models.length)return `<option value="" selected disabled>${catalog?.loading||allChatModelsLoading||!catalog?'در حال دریافت مدل‌ها…':catalog?.error||'مدلی برای این حساب در دسترس نیست'}</option>`;
    return `${!found?`<option value="${esc(chatSelection.model)}" selected disabled>مدل را انتخاب کنید</option>`:''}${models.map(m=>`<option value="${esc(modelId(m))}" ${modelId(m)===chatSelection.model?'selected':''}>${esc(modelName(m))}</option>`).join('')}`;
  }
  function groupModal(c=null){
    const selected=new Set(arr(c?.roleIds)),roles=[...state.roles,...arr(c?.roleIds).filter(id=>!state.roles.some(r=>r.id===id)).map(id=>({id,name:id,description:'این ایجنت دیگر در فهرست ایجنت‌ها نیست.',profileId:null}))];
    const contacts=roles.map(r=>`<label class="group-contact"><input type="checkbox" name="group-role" value="${esc(r.id)}" ${selected.has(r.id)?'checked':''} ${(!r.profileId||r.enabled===false)&&!selected.has(r.id)?'disabled':''}><span class="group-contact-copy"><strong>${esc(r.name)}</strong><small>${esc(r.description||'')}${r.profileId?' · '+esc(accountName(r.profileId)):' · حساب متصل ندارد'}${r.enabled===false?' · غیرفعال':''}</small></span></label>`).join('');
    showModal(c?'اعضای گروه':'گروه جدید',`<form id="group-form" data-conversation-id="${esc(c?.id||'')}"><div class="field"><label for="group-title">نام گروه</label><input id="group-title" name="title" maxlength="120" value="${esc(c?.title||'')}" placeholder="نام گروه"></div><div class="field"><label for="group-project">پروژه</label><select id="group-project" name="projectId"><option value="">گفتگوی مستقل</option>${state.projects.map(p=>`<option value="${esc(p.id)}" ${c?.projectId===p.id?'selected':''}>${esc(p.name)}</option>`).join('')}</select></div><p class="source-note">ایجنت‌ها را تیک بزنید؛ نقش و حسابشان از تعریف فعلی خوانده می‌شود.</p><div class="group-contacts">${contacts||'<p class="source-note">ابتدا در بخش ایجنت‌ها یک ایجنت تعریف کنید.</p>'}</div><p id="form-error" class="error"></p></form>`,`${btn('انصراف','close','close')}${btn(c?'ذخیرهٔ اعضا':'ساخت گروه','chat-group-save','check','primary',!roles.some(r=>r.profileId))}`);
  }
  function groupRoleIssue(c) {
    if(c?.kind!=='group')return '';
    const invalid=arr(c.roleIds).map(id=>state.roles.find(r=>r.id===id)).filter(r=>!r||!r.profileId||r.enabled===false);
    return invalid.length?'عضو غیرفعال یا ناموجود در گروه است؛ او را فعال یا از گروه خارج کنید.':'';
  }
  function conversationsView() {
    const c = chatConversation(), draft = chatDraft(), busy = conversationBusy(c), group = c?.kind === 'group', audio = state.conversationCapabilities.audio;
    const captureAvailable = !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder && (window.AudioContext || window.webkitAudioContext));
    const loading = allChatModelsLoading, errors = state.accounts.map(a => ({ account: a, catalog: modelsByAccount.get(a.id) })).filter(x => x.catalog?.error);
    const nativeChat = account(chatSelection.profileId)?.provider === 'antigravity';
    const activeGrant = busy && arr(c?.messages).at(-1)?.accessGrant;
    const activeAcc = account(chatSelection.profileId);
    const activeAccountDisplayName = activeAcc ? (activeAcc.name || activeAcc.id) : 'انتخاب حساب';
    const activeCatalog = modelsByAccount.get(chatSelection.profileId);
    const activeModelObj = arr(activeCatalog?.models).find(m => modelId(m) === chatSelection.model);
    const activeModelDisplayName = activeModelObj ? modelName(activeModelObj) : (chatSelection.model === DEFAULT_MODEL ? 'GPT 5.6 SOL' : chatSelection.model || 'انتخاب مدل');

    return `<section class="chat-shell simple-chat${group ? ' group-chat' : ''} ${chatListOpen ? 'chat-list-open' : 'chat-list-closed'}">
      <aside id="conversation-list-panel" class="conversation-rail" ${chatListOpen ? '' : 'inert aria-hidden="true"'}>
        <header>
          <h2>گفتگوها</h2>
          <div class="group-rail-actions">
            ${btn('', 'chat-list-toggle', 'close', 'small icon-only', false, 'aria-label="بستن فهرست گفتگوها"')}
            ${btn('گروه', 'chat-group-new', 'agents', 'small', chatSending)}
            ${btn('جدید', 'chat-new', 'plus', 'small', chatSending)}
          </div>
        </header>
        <div class="conversation-items">${conversationList()}</div>
      </aside>

      <div class="chat-workspace unified-chat-workspace">
        <header class="chat-head">
          <div class="chat-head-info">
            <h1 dir="auto">${esc(c?.title || 'گفتگوی جدید')}</h1>
            ${!c && chatSelection.projectId ? `<p class="chat-state">${esc(project(chatSelection.projectId)?.name || 'پروژه')}</p>` : ''}
            ${group ? `<p class="chat-state">گروه · ${n(arr(c.roleIds).length)} ایجنت${busy ? ' · ' + esc(chatStatusLabel(c.status)) : ''}</p>` : busy ? `<p class="chat-state">${esc(chatStatusLabel(c.status))}</p>` : ''}
          </div>
          <div class="controls-row">
            ${btn('گفتگوها', 'chat-list-toggle', 'chat', 'small chat-list-trigger', false, `aria-expanded="${chatListOpen}" aria-controls="conversation-list-panel"`)}
            ${!group && configurationChanged(c) ? btn('ذخیره تنظیمات', 'chat-save', 'check', 'small', busy || chatSending || !current()) : ''}
            ${group ? btn('اعضا', 'chat-group-edit', 'agents', 'small', busy || chatSending) : ''}
            ${!group && !nativeChat && chatSelection.projectId && !busy ? btn('ارسال با مجوز سایت','chat-access-scope','lock','small',chatSending||draft.unknown) : ''}
            ${activeGrant && !activeGrant.revokedAt && activeGrant.expiresAt>Date.now() ? btn('لغو مجوز سایت','chat-access-revoke','close','small danger',false,`data-grant-id="${esc(activeGrant.id)}" data-request-id="${esc(activeGrant.requestId)}"`) : ''}
            ${busy ? btn('توقف', 'chat-stop', 'close', 'small danger', chatSending || !current()) : ''}
          </div>
        </header>

        <div class="chat-error" role="alert">${esc(chatError || c?.error || groupRoleIssue(c))}</div>

        <div class="chat-messages" role="log" aria-label="پیام‌های گفتگو" aria-live="polite" aria-relevant="additions text">
          ${conversationMessages(c)}
        </div>

        <div class="chat-live-activity">${conversationActivity(c)}</div>

        <div class="chat-composer modern-composer">
          <div class="draft-attachments">${draftAttachments(draft)}</div>
          
          <div class="composer-textarea-container">
            <label for="chat-text" class="sr-only">دستور یا پیام</label>
            <textarea id="chat-text" rows="3" placeholder="دستور، وظیفه یا سؤالتان را بنویسید… (Enter برای ارسال · Shift+Enter برای خط بعد)" ${chatSending || draft.unknown ? 'readonly' : ''}>${esc(draft.text)}</textarea>
          </div>
          
          <div class="composer-error error" role="alert">${esc(draft.error)}</div>
          
          <div class="composer-toolbar">
            <div class="composer-tools-left">
              ${group ? `<span class="group-composer-label">${ico('agents')} ${n(arr(c.roleIds).length)} ایجنت</span>` : `
                <div class="composer-pill-select account-pill" title="انتخاب حساب و سرویس فعال">
                  <span class="pill-icon">${ico('agents')}</span>
                  <span class="pill-label">${esc(activeAccountDisplayName)}</span>
                  <select id="chat-account-choice" class="composer-native-select" ${busy || chatSending ? 'disabled' : ''}>
                    ${chatAccountOptions()}
                  </select>
                  <span class="pill-chevron">${ico('chevron')}</span>
                </div>

                <div class="composer-pill-select model-pill" title="انتخاب مدل هوش مصنوعی">
                  <span class="pill-icon">${ico('spark')}</span>
                  <span class="pill-label">${esc(activeModelDisplayName)}</span>
                  <select id="chat-model-choice" class="composer-native-select" ${busy || chatSending || !chatSelection.profileId ? 'disabled' : ''}>
                    ${chatModelOptions()}
                  </select>
                  <span class="pill-chevron">${ico('chevron')}</span>
                </div>

                <button type="button" class="composer-pill reasoning-pill ${chatSelection.reasoningEffort || 'high'}" data-act="toggle-reasoning" title="سطح تفکر و استدلال هوش مصنوعی (کلیک برای تغییر)">
                  <span class="pill-icon brain-icon">${ico('brain')}</span>
                  <span class="reasoning-dot"></span>
                  <span class="pill-text">${reasoningLabel(chatSelection.reasoningEffort || 'high')}</span>
                </button>
              `}

              <button type="button" class="composer-icon-btn" data-act="chat-models" title="تازه‌خوانی مدل‌های زنده" ${loading || busy || chatSending ? 'disabled' : ''}>
                ${ico('refresh')}
              </button>

              <details class="composer-options-popover">
                <summary class="composer-icon-btn" title="تنظیمات بیشتر گفتگو و پروژه">${ico('settings')}</summary>
                <div class="composer-popover-content">
                  <div class="popover-reasoning-section">
                    <label class="popover-section-label">سطح تفکر و استدلال</label>
                    <div class="popover-reasoning-options">
                      <button type="button" class="popover-reasoning-btn ${(chatSelection.reasoningEffort||'high')==='high'?'active':''}" data-act="set-reasoning" data-reasoning="high"><span class="reasoning-dot high"></span>تفکر عمیق (High)</button>
                      <button type="button" class="popover-reasoning-btn ${(chatSelection.reasoningEffort||'high')==='medium'?'active':''}" data-act="set-reasoning" data-reasoning="medium"><span class="reasoning-dot medium"></span>متعادل (Medium)</button>
                      <button type="button" class="popover-reasoning-btn ${(chatSelection.reasoningEffort||'high')==='low'?'active':''}" data-act="set-reasoning" data-reasoning="low"><span class="reasoning-dot low"></span>سریع (Low)</button>
                    </div>
                  </div>
                  <div class="field">
                    <label for="chat-project">اتصال به پروژه</label>
                    <select id="chat-project" ${busy || chatSending ? 'disabled' : ''}>
                      <option value="">گفتگوی مستقل (بدون پروژه)</option>
                      ${state.projects.map(p => `<option value="${esc(p.id)}" ${p.id === chatSelection.projectId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
                    </select>
                  </div>
                  <label class="auto-run-control">
                    <input id="chat-auto-run" type="checkbox" ${chatSelection.autoRun ? 'checked' : ''} ${busy || chatSending || !chatSelection.projectId || nativeChat ? 'disabled' : ''}>
                    <span>اجرای خودکار کار در ورک‌تری پروژه</span>
                  </label>
                  ${errors.map(x => `<p class="source-note">${esc(x.account.name)}: ${esc(x.catalog.error)}</p>`).join('')}
                </div>
              </details>
            </div>

            <div class="composer-tools-right">
              <button type="button" class="composer-icon-btn" data-act="chat-attach" title="پیوست تصویر یا فایل" ${chatSending || draft.unknown || draft.files.length >= attachmentLimit() ? 'disabled' : ''}>
                ${ico('attach')}
              </button>
              ${recording ? `
                <button type="button" class="composer-icon-btn recording" data-act="chat-record-stop" title="پایان ضبط">${ico('mic')}</button>
                <button type="button" class="composer-icon-btn" data-act="chat-record-cancel" title="لغو ضبط">${ico('close')}</button>
              ` : `
                <button type="button" class="composer-icon-btn" data-act="chat-record" title="ورودی صوتی" ${!captureAvailable || audio?.available !== true || chatSending || draft.unknown || draft.files.length >= attachmentLimit() ? 'disabled' : ''}>${ico('mic')}</button>
              `}
              <button type="button" class="composer-send-btn ${canSendChat() ? 'active' : ''}" data-act="chat-send" title="ارسال پیام (Enter)" ${!canSendChat() ? 'disabled' : ''}>
                ${ico('send')}
              </button>
            </div>
          </div>
          ${recording ? '<p class="recording-time" role="status"><span class="recording-pulse"></span> در حال ضبط صدا…</p>' : ''}
          <input id="chat-files" type="file" multiple hidden>
        </div>
      </div>
    </section>`;
  }
  function attachmentUrl(a) { return typeof a?.url==='string' && /^\/api\/attachments\/[a-zA-Z0-9-]+$/.test(a.url)?a.url:''; }
  function attachedMedia(a) {
    const url=attachmentUrl(a);if(!url)return `<span class="attachment-unavailable">${esc(a.name)} · مسیر پیوست معتبر نیست</span>`;
    return `<div class="message-attachment">${a.kind==='image'?`<a href="${esc(url)}" target="_blank" rel="noreferrer"><img src="${esc(url)}" alt="${esc(a.name)}" loading="lazy"></a>`:a.kind==='audio'?`<audio controls preload="metadata" src="${esc(url)}" aria-label="${esc(a.name)}"></audio>`:`<a class="file-link" href="${esc(url)}" target="_blank" rel="noreferrer">${ico('doc')}${esc(a.name)}</a>`}<small>${esc(a.name)} · ${n(Math.ceil((a.size||0)/1024))} KB</small>${a.transcript?`<details><summary>رونویسی ثبت‌شده</summary><p>${esc(a.transcript)}</p></details>`:''}</div>`;
  }
  function accessActivity(message){
    const grant=message.accessGrant;
    const summary=grant?`<p class="source-note">مجوز این کار · ${esc(grant.siteId)} · ${esc(grant.operations.join('، '))} · ${grant.revokedAt?'لغوشده':message.status!=='running'?'کار پایان یافته':grant.expiresAt<=Date.now()?'منقضی شده':'تا '+date(new Date(grant.expiresAt).toISOString())}</p>`:'';
    if(!arr(message.accessActivity).length)return summary;
    const labels={tenx_access_sites:'فهرست سایت‌ها',tenx_access_test:'بررسی اتصال',tenx_access_list:'فهرست فایل‌ها'};
    return summary+`<details class="message-access-activity" open><summary>فعالیت دسترسی‌ها · هستهٔ داخلی</summary>${message.accessActivity.map(e=>`<p class="${e.success===false?'error':'source-note'}"><strong>${esc(e.operation||labels[e.tool]||'دسترسی')}</strong> ${esc(e.siteId||'')} · ${e.status==='running'?'در حال بررسی…':esc(e.grantId?(e.status==='unknown_delivery'?'نتیجه نامشخص':e.success?'موفق':'رد یا ناموفق'):e.message)} ${e.grantId?esc((e.roleId||'هماهنگ‌کننده')+' · '+e.profileId+' · '+e.agentId):''} ${Number.isInteger(e.count)?' · '+n(e.count)+' مورد':''}</p>`).join('')}</details>`;
  }
  function conversationMessages(c) {
    if(!c || !arr(c?.messages).length){
      return `<div class="chat-empty-state">
        <div class="empty-spark-icon">${ico('spark')}</div>
        <h2>چه کاری می‌خواهید انجام دهیم؟</h2>
        <p>مدل هوش مصنوعی و سطح استدلال را مشخص کنید و دستور خود را بنویسید.</p>
        <div class="empty-prompt-chips">
          <button type="button" class="prompt-chip" data-prompt="تحلیل ساختار و معماری پروژه و ارزیابی بخش‌های تکمیل‌نشده">${ico('code')}<span>تحلیل معماری پروژه</span></button>
          <button type="button" class="prompt-chip" data-prompt="بررسی خطاهای زمان اجرا و رفع مشکلات ساخت">${ico('activity')}<span>بررسی خطاهای زمان اجرا</span></button>
          <button type="button" class="prompt-chip" data-prompt="بررسی اتصالات هاستینگ و وضعیت دسترسی سرویس‌ها">${ico('lock')}<span>بررسی اتصال سرویس‌ها</span></button>
        </div>
      </div>`;
    }
    return c.messages.map(m=>{
      const agent=c.kind==='group'&&m.role==='assistant'&&m.agentName;
      const header=agent?`<header class="group-agent-head"><span class="group-agent-avatar" aria-hidden="true">${esc(Array.from(m.agentName)[0]||'A')}</span><span class="group-agent-identity"><strong>${esc(m.agentName)}</strong><small>${esc(accountName(m.profileId))}${m.model?' · '+esc(m.model):''}</small></span><time>${date(m.createdAt)}</time>${m.status==='completed'?'':`<small class="group-agent-status">${esc(chatStatusLabel(m.status))}</small>`}</header>`:`<header><span>${m.role==='user'?'شما':m.role==='assistant'?esc(m.model||c.model||'دستیار'):'رویداد سیستم'}</span><time>${date(m.createdAt)}</time><small>${esc(chatStatusLabel(m.status))}</small></header>`;
      return `<article class="chat-message ${esc(m.role)}${agent?' group-agent-message':''}" data-message-id="${esc(m.id||'')}">${header}${m.text?`<div class="message-text" dir="auto">${m.role==='assistant'?renderAssistantText(m.text):esc(m.text)}</div>`:m.status==='running'||m.status==='queued'?'<p class="message-wait">در انتظار پاسخ…</p>':''}${m.error?`<p class="error">${esc(m.error)}</p>`:''}${accessActivity(m)}${arr(m.attachments).length?`<div class="message-attachments">${m.attachments.map(attachedMedia).join('')}</div>`:''}${m.delegation?`<div class="message-delegation"><span>${esc(m.delegation.status==='running'?'واگذاری ثبت‌شده':chatStatusLabel(m.delegation.status))} · طرح ${n(m.delegation.planVersion)}</span>${project(m.delegation.projectId)?`<button type="button" data-project="${esc(m.delegation.projectId)}">مشاهدهٔ پروژه ${ico('chevron')}</button>`:''}${arr(m.delegation.taskIds).map(id=>{const t=task(id);return t?`<button type="button" data-task="${esc(id)}">${esc(t.title)} ${badge(t)}</button>`:`<span class="source-note">شناسهٔ کار ثبت‌شده: ${esc(id)}؛ وضعیت هنوز خوانده نشده است.</span>`;}).join('')}</div>`:''}</article>`;
    }).join('')+conversationOutputs(c);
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
  function canSendChat() { const c=chatConversation(),d=chatDraft();return current()&&!pending&&!chatSending&&!recording&&!d.unknown&&!conversationBusy(c)&&(c?.kind==='group'?arr(c.roleIds).length>0&&!groupRoleIssue(c):modelReady()&&arr(state.conversationCapabilities.brainProviders).includes(account(chatSelection.profileId)?.provider))&&!!(d.text.trim()||d.files.length); }
  function updateChatView() {
    if(pref.view!=='conversations'||!root.querySelector('.chat-shell'))return;
    const c=chatConversation(),d=chatDraft(),list=root.querySelector('.conversation-items');if(list)list.innerHTML=conversationList();updateContext();
    const messages=root.querySelector('.chat-messages'),signature=JSON.stringify([c?.messages||[],arr(state.autonomousRuns).filter(r=>r.conversationId===c?.id&&r.projectId===c?.projectId).map(r=>({id:r.id,status:r.status,outputs:r.outputs,bundleError:r.bundleError,error:r.error}))]);
    if(messages&&messages.dataset.signature!==signature){const atBottom=messages.scrollHeight-messages.scrollTop-messages.clientHeight<80,top=messages.scrollTop;messages.innerHTML=conversationMessages(c);messages.dataset.signature=signature;messages.scrollTop=atBottom?messages.scrollHeight:top;}
    const activity=root.querySelector('.chat-live-activity');if(activity)activity.innerHTML=conversationActivity(c);
    const stateEl=root.querySelector('.chat-state');if(stateEl)stateEl.textContent=c?.kind==='group'?`گروه · ${n(arr(c.roleIds).length)} ایجنت${conversationBusy(c)?' · '+chatStatusLabel(c.status):''}`:c?chatStatusLabel(c.status):'حساب، مدل و زمینه را انتخاب کنید';
    const err=root.querySelector('.chat-error');if(err)err.textContent=chatError||c?.error||groupRoleIssue(c);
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
    if(id){await readConversation(id,true);const c=conversationDetails.get(id)?.data;if(c&&c.kind!=='group'){chatSelection={profileId:c.profileId,model:c.model,apiModel:c.apiModel||null,projectId:c.projectId||null,autoRun:!!c.autoRun};}}
    else {chatSelection.profileId=preferredChatProfileId();chatSelection.model=preferredChatModel(chatSelection.profileId);}
    if(pref.view==='conversations')render();await loadAllChatModels();
  }
  async function selectConversation(id) {archiveInChat=false;stopRecording(false);const linked=state.conversations.find(c=>c.id===id)?.projectId;if(linked&&!pref.openFolders.includes(linked))pref.openFolders.push(linked);pref.foldersInitialized=true;pref.conversationId=id;pref.view='conversations';pref.contextExpandedChats=[];savePref();chatError='';render();await openChat(id);}
  function clearDraft(draft) {draft.files.forEach(f=>{if(f.preview)URL.revokeObjectURL(f.preview);});Object.assign(draft,{text:'',files:[],requestId:null,unknown:false,reviewScope:false});}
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
    if(c?.kind==='group')return c;
    const args={...chatSelection};if(!arr(state.conversationCapabilities.brainProviders).includes(account(args.profileId)?.provider))throw new Error('سرویس انتخاب‌شده برای گفتگو پشتیبانی نمی‌شود.');
    const data=await requestAction(c?'conversation_update':'conversation_create',c?{conversationId:c.id,...args}:args);
    if(!data?.id)throw new Error('گفتگوی معتبر از سرور برنگشت.');
    const oldKey=chatKey(),oldDraft=chatDraft();pref.conversationId=data.id;if(data.projectId&&!pref.openFolders.includes(data.projectId)){pref.openFolders.push(data.projectId);pref.foldersInitialized=true;}savePref();if(oldKey==='__new__'){chatDrafts.set(data.id,oldDraft);chatDrafts.delete('__new__');}
    conversationDetails.set(data.id,{data,at:Date.now()});chatError='';await refreshState(true);return data;
  }
  async function sendChat(accessScope=null) {
    if(!canSendChat())return;let draft=chatDraft();
    if(draft.reviewScope && !accessScope){await openTaskScope();return;}
    draft.reviewScope=!!accessScope;
    chatSending=true;draft.error='';render();
    try{
      let c=chatConversation();if(!c||configurationChanged(c)){c=await saveConversation();draft=chatDraft();}
      const attachments=[];for(const f of draft.files)attachments.push(await uploadDraftFile(f));
      const requestId=draft.requestId||crypto.randomUUID();draft.requestId=requestId;
      const data=await requestAction('conversation_send',{conversationId:c.id,text:draft.text.trim(),attachmentIds:attachments.map(a=>a.id),requestId,...(accessScope?{accessScope}:{}),...(c.kind==='group'?{preferredModels:Object.fromEntries(arr(c.roleIds).map(id=>state.roles.find(r=>r.id===id)?.profileId).filter(Boolean).filter(id=>pref.chatDefaultModels?.[id]).map(id=>[id,pref.chatDefaultModels[id]]))}:{})});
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
  async function openTaskScope() {
    if(!canSendChat())throw new Error('ابتدا متن کار را وارد و یک مدل آماده انتخاب کنید.');
    const context={projectId:chatSelection.projectId,profileId:chatSelection.profileId,model:chatSelection.model};
    const draft=chatDraft(),text=draft.text;
    const sites=await requestAction('conversation_access_options',{});
    if(!sites.length)throw new Error('سایتی در هستهٔ دسترسی ثبت نشده است.');
    const roles=state.roles.flatMap(role=>{
      const selected=account(role.profileId);
      if(role.enabled===false||!selected?.loggedIn)return [];
      if(selected.provider==='codex'&&modelsByAccount.get(role.profileId)?.available)return [{...role,approvedModel:preferredChatModel(role.profileId)}];
      if(selected.kind==='api'&&role.apiModel&&(!chatSelection.apiModel||role.apiModel===chatSelection.apiModel))return [{...role,approvedModel:role.apiModel}];
      return [];
    });
    const checks=roles.map(role=>`<label class="group-contact"><input type="checkbox" name="role" value="${esc(role.id)}"><span>${esc(role.name)} · ${esc(accountName(role.profileId))} · ${esc(role.approvedModel)}</span></label>`).join('');
    showModal('مجوز خواندن برای همین پیام',`<form id="task-access-form">
      <p>${esc(project(context.projectId)?.name)} · ${esc(accountName(context.profileId))} · ${esc(context.model)}</p><p dir="auto">${esc(text)}</p>
      <div class="field"><label for="grant-site">سایت</label><select id="grant-site" name="site">${sites.map(site=>`<option value="${esc(site.id)}">${esc(site.name)} · ${esc(site.domain||site.id)}</option>`).join('')}</select></div>
      <div class="field"><label for="grant-dirs">پوشه‌های FTP برای فهرست‌خوانی، هر مسیر کامل در یک خط</label><textarea id="grant-dirs" name="directories" dir="ltr" aria-describedby="grant-root"></textarea><small id="grant-root"></small></div>
      <div class="field"><label for="grant-files">فایل‌های FTP که اجازهٔ ارسال متن آن‌ها به عامل‌ها را می‌دهید، هر مسیر کامل در یک خط</label><textarea id="grant-files" name="files" dir="ltr"></textarea></div>
      <label class="group-contact"><input type="checkbox" name="operation" value="cpanel.domain">اطلاعات دامنه در cPanel</label>
      <label class="group-contact"><input type="checkbox" name="operation" value="database.schema">نام و اندازهٔ پایگاه دادهٔ سایت</label>
      <label class="group-contact"><input type="checkbox" name="operation" value="database.privileges">مجوزهای کاربر ثبت‌شدهٔ پایگاه داده</label>
      ${checks?`<fieldset><legend>زیرعامل‌های مجاز برای این پیام</legend>${checks}</fieldset>`:''}
      <div class="field"><label for="grant-minutes">اعتبار (دقیقه)</label><input id="grant-minutes" type="number" name="minutes" min="1" max="480" value="30" required></div>${errorSlot()}</form>`,
      btn('انصراف','close','close')+btn('تأیید محدوده و ارسال','chat-access-submit','check','primary'));
    const form=modal.querySelector('#task-access-form');
    const displayRoot=()=>{
      const selected=sites.find(site=>site.id===form.elements.site.value);
      const path='/'+(selected?.remotePath||'').split('/').filter(Boolean).join('/');
      form.elements.directories.placeholder=path;
      form.querySelector('#grant-root').textContent='ریشهٔ FTP این سایت · '+path;
    };
    displayRoot();form.elements.site.addEventListener('change',displayRoot);
    form.onsubmit=event=>event.preventDefault();
    form.submitScope=async()=>{
      if(!form.reportValidity())return;
      if(chatDraft()!==draft||draft.text!==text||Object.entries(context).some(([key,value])=>chatSelection[key]!==value))throw new Error('مشخصات کار تغییر کرده است. محدوده را دوباره باز کنید.');
      const values=new FormData(form),paths=key=>values.get(key).split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
      const site=sites.find(s=>s.id===values.get('site')),directories=paths('directories'),files=paths('files');
      const operations=[...(directories.length?['ftp.list']:[]),...(files.length?['ftp.read']:[]),...values.getAll('operation')];
      if(!operations.length){form.querySelector('#form-error').textContent='دست‌کم یک عملیات یا مسیر را انتخاب کنید.';return;}
      const delegates=roles.filter(role=>values.getAll('role').includes(role.id)).map(role=>({id:role.id,profileId:role.profileId,model:role.approvedModel}));
      closeModal();
      await sendChat({...context,siteId:site.id,revision:site.revision,operations,files,directories,delegates,minutes:Number(values.get('minutes'))});
    };
  }
  async function handleChatAction(action,el) {
    if(action==='chat-access-scope'){await openTaskScope();return;}
    if(action==='chat-access-submit'){await modal.querySelector('#task-access-form')?.submitScope();return;}
    if(action==='chat-access-revoke'){
      const c=chatConversation();
      await requestAction('conversation_access_revoke',{conversationId:c.id,requestId:el.dataset.requestId,grantId:el.dataset.grantId});
      await readConversation(c.id,true);render();return;
    }
    if(action==='chat-list-toggle'){chatListOpen=!chatListOpen;render();return;}
    if(action==='chat-group-new'){chatListOpen=false;groupModal();return;}
    if(action==='chat-group-edit'){const c=chatConversation();if(c?.kind==='group')groupModal(c);return;}
    if(action==='chat-group-save'){
      const form=modal.querySelector('#group-form');if(!form)return;
      const roleIds=[...form.querySelectorAll('input[name="group-role"]:checked')].map(input=>input.value);
      if(!roleIds.length){form.querySelector('#form-error').textContent='دست‌کم یک ایجنت را تیک بزنید.';return;}
      const id=form.dataset.conversationId,title=form.querySelector('#group-title').value.trim()||'گروه جدید',projectId=form.querySelector('#group-project').value||null;
      await formAction(id?'conversation_update':'conversation_create',{...(id?{conversationId:id}:{}),kind:'group',title,roleIds,projectId},data=>{closeModal();pref.conversationId=data.id;pref.view='conversations';if(projectId&&!pref.openFolders.includes(projectId))pref.openFolders.push(projectId);savePref();conversationDetails.set(data.id,{data,at:Date.now()});chatError='';render();});return;
    }
    if(action==='chat-delete'){
      const c=state.conversations.find(c=>c.id===el.dataset.conversationId);if(!c)return;
      showModal('حذف گفتگو',`<form id="conversation-delete-form" data-conversation-id="${esc(c.id)}"><h3>${esc(c.title)}</h3><p>گفتگو از فهرست حذف می‌شود. خروجی‌های فایل آن در آرشیو باقی می‌مانند و با حذف گفتگو پاک نمی‌شوند.</p>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('حذف گفتگو','chat-delete-confirm','trash','danger',!!pending)}`);return;
    }
    if(action==='chat-delete-confirm'){
      const form=modal.querySelector('#conversation-delete-form');if(!form)return;const id=form.dataset.conversationId;
      await formAction('conversation_remove',{conversationId:id},()=>{conversationDetails.delete(id);chatDrafts.delete(id);if(pref.conversationId===id){pref.conversationId=null;savePref();}closeModal();toast('گفتگو از فهرست حذف شد.');});return;
    }
    if(action==='chat-new'){archiveInChat=false;chatListOpen=false;stopRecording(false);pref.view='conversations';pref.conversationId=null;const profileId=preferredChatProfileId();chatSelection={profileId,model:preferredChatModel(profileId),apiModel:null,projectId:null,autoRun:false};chatError='';savePref();render();await loadAllChatModels();return;}
    if(action==='chat-refresh'){await refreshState(true);if(pref.conversationId)await readConversation(pref.conversationId,true);else await loadModels(chatSelection.profileId,true);return;}
    if(action==='chat-models'){await loadAllChatModels(true);return;}
    if(action==='chat-api-models'){await loadChatApiModels(true);return;}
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
    if (!modal.open) modal.showModal(); window.TenXSelects?.refresh(modal);modal.querySelector('input:not([type="hidden"]),textarea,.tenx-select-trigger')?.focus();
  }
  function unifiedSettingsModal(activeTab='models'){
    const tabs=[
      {id:'models',label:'هوش مصنوعی و مدل‌ها',icon:'spark'},
      {id:'workspaces',label:'پروژه‌ها و کتابخانه',icon:'folder'},
      {id:'hosting',label:'هاستینگ و سرورها',icon:'lock'},
      {id:'layout',label:'چیدمان و ظاهر',icon:'grid'}
    ];
    let body='';
    if(activeTab==='models'){
      const defaultProfile=preferredChatProfileId();
      body=`<div class="settings-grid">
        <div class="settings-card">
          <div class="card-head"><span class="card-badge green">موتورهای فعال</span><h3>سرویس‌های هوش مصنوعی شناسایی‌شده</h3></div>
          <p class="source-note">سرویس‌های متصل به سیستم برای اجرای دستورات و گفتگو:</p>
          <div class="settings-accounts-list">${state.accounts.map(a=>`<div class="settings-account-item"><div class="account-info"><strong>${esc(a.name||a.id)}</strong><small dir="ltr">${esc(a.provider)} · ${a.loggedIn?'ورود معتبر':'بدون ورود'}</small></div><span class="state-pill ${a.loggedIn?'green':'amber'}">${a.loggedIn?'متصل':'بررسی اتصال'}</span></div>`).join('')||'<p class="source-note">هنوز حسابی متصل نشده است.</p>'}</div>
          <div class="controls-row" style="margin-top:14px;"><button type="button" class="btn small primary" data-act="chat-models">${ico('refresh')}<span>تازه‌خوانی مدل‌ها</span></button><button type="button" class="btn small" data-act="api-key-new">${ico('plus')}<span>افزودن کلید API</span></button></div>
        </div>
        <div class="settings-card">
          <div class="card-head"><h3>حساب پیش‌فرض گفتگو</h3></div>
          <div class="field"><label for="settings-default-account">انتخاب حساب پیش‌فرض برای چت</label><select id="settings-default-account">${state.accounts.map(a=>`<option value="${esc(a.id)}" ${a.id===defaultProfile?'selected':''}>${esc(a.name||a.id)} (${esc(a.provider)})</option>`).join('')}</select></div>
          <p class="source-note">هنگام شروع گفتگوی تازه، سیستم به صورت هوشمند این حساب را به کار می‌گیرد.</p>
        </div>
      </div>`;
    }else if(activeTab==='workspaces'){
      body=`<div class="settings-grid"><div class="settings-card wide">
        <div class="card-head"><h3>پروژه‌های ثبت‌شده در کتابخانه</h3><span class="badge">${n(state.projects.length)} پروژه</span></div>
        <div class="settings-projects-table">${state.projects.map(p=>`<div class="settings-project-row"><div class="project-meta"><strong dir="auto">${esc(p.name)}</strong><code dir="ltr">${esc(p.path)}</code></div><div class="controls-row"><button type="button" class="btn small" data-project="${esc(p.id)}">نمایش پروژه</button></div></div>`).join('')||'<p class="source-note">پروژه‌ای ثبت نشده است.</p>'}</div>
        <div class="controls-row" style="margin-top:14px;"><button type="button" class="btn primary small" data-act="new-project">${ico('plus')}<span>ثبت پروژه جدید</span></button><button type="button" class="btn small" data-view="projects">${ico('folder')}<span>مدیریت کامل پروژه‌ها</span></button></div>
      </div></div>`;
    }else if(activeTab==='hosting'){
      body=`<div class="settings-grid"><div class="settings-card wide">
        <div class="card-head"><span class="card-badge blue">10X Internal Access Core</span><h3>هاستینگ، سرورها و اتصالات cPanel</h3></div>
        <p class="source-note">احراز هویت سرورها مستقیماً در Windows Credential Manager نگهداری می‌شود و خارج از دسترسی‌های ناامن قرار دارد.</p>
        <div class="controls-row" style="margin-top:14px;"><button type="button" class="btn primary small" data-act="access-new">${ico('plus')}<span>افزودن سرور / اتصال FTP/cPanel جدید</span></button><button type="button" class="btn small" data-view="access">${ico('lock')}<span>مدیریت کامل دسترسی‌ها</span></button></div>
      </div></div>`;
    }else if(activeTab==='layout'){
      body=`<div class="settings-grid"><div class="settings-card wide">
        <div class="card-head"><h3>تنظیمات فضا و چیدمان رابط کاربری</h3></div>
        <div class="settings-toggle-row"><div><strong>پنل جزئیات گفتگو (سایدبار دوم سمت چپ)</strong><small>نمایش مشخصات، ایجنت‌ها و خروجی‌های سریع کنار چت</small></div><button type="button" class="btn small ${pref.contextOpen?'primary':''}" data-act="toggle-context">${pref.contextOpen?'اکنون باز است (کلیک برای بستن)':'اکنون بسته است (کلیک برای بازکردن)'}</button></div>
        <div class="settings-toggle-row" style="margin-top:14px;"><div><strong>نوار ناوبری اصلی (سایدبار راست)</strong><small>جمع کردن نوار ابزار اصلی برای ایجاد حداکثر فضا برای چت و کد</small></div><button type="button" class="btn small ${pref.sidebarCollapsed?'primary':''}" data-act="toggle-sidebar">${pref.sidebarCollapsed?'جمع‌شده (فقط آیکون)':'کامل (عادی)'}</button></div>
      </div></div>`;
    }
    const modalHtml=`<div class="unified-settings-container"><div class="settings-tabs-header">${tabs.map(t=>`<button type="button" class="settings-tab-btn ${t.id===activeTab?'active':''}" data-act="settings-tab" data-tab="${t.id}">${ico(t.icon)}<span>${t.label}</span></button>`).join('')}</div><div class="settings-tab-body">${body}</div></div>`;
    showModal('مرکز تنظیمات یکپارچه ۱۰X',modalHtml,`${btn('بستن','close','close')}`);
  }
  function closeModal() { window.TenXSelects?.close();modal.close(); modal.dataset.taskId = ''; modal.dataset.digest = ''; }
  function accountOptions(selected, provider) { return `<option value="">حساب را انتخاب کنید</option>${state.accounts.filter(a => !provider || a.provider === provider).map(a => `<option value="${esc(a.id)}" ${a.id === selected ? 'selected' : ''}>${esc(a.name || a.id)} · ${esc(a.provider)}</option>`).join('')}`; }
  function accountModal(profileId=''){
    const item=arr(accountOverview?.profiles).find(x=>x.profile?.id===profileId)?.profile;
    const a=account(profileId);
    showModal(profileId?'ویرایش حساب':'حساب جدید',`<form id="account-form" data-profile-id="${esc(profileId)}" class="form-grid"><div class="field wide"><label for="account-name">نام حساب</label><input id="account-name" name="name" maxlength="100" required value="${esc(item?.name||a?.name||'')}"></div><div class="field"><label for="account-kind">سرویس</label><select id="account-kind" name="appKind" ${profileId?'disabled':''}><option value="codex" ${a?.provider==='codex'?'selected':''}>Codex</option><option value="antigravity" ${a?.provider==='antigravity'?'selected':''}>Antigravity</option><option value="antigravity-ide" ${a?.provider==='antigravity-ide'?'selected':''}>Antigravity IDE</option></select></div><div class="field wide"><label for="account-notes">یادداشت (اختیاری)</label><textarea id="account-notes" name="notes" maxlength="2000" rows="3">${esc(item?.notes||'')}</textarea></div>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('ذخیرهٔ حساب','account-save','check','primary')}`);
  }
  function accessModal(siteId=''){
    const site=access.sites.find(item=>item.id===siteId);
    const selectedProtocol=site?.ftp?.protocol||'auto';
    showModal(site?'ویرایش سایت':'سایت جدید',`<form id="access-form" class="form-grid">
      <div class="field"><label for="access-id">شناسهٔ سایت</label><input id="access-id" name="siteId" dir="ltr" required pattern="[A-Za-z0-9_-]{1,80}" maxlength="80" value="${esc(site?.id||'')}" ${site?'readonly':''}></div>
      <div class="field"><label for="access-name">نام سایت</label><input id="access-name" name="name" required maxlength="120" value="${esc(site?.name||'')}"></div>
      <div class="field"><label for="access-domain">دامنه</label><input id="access-domain" name="domain" dir="ltr" maxlength="255" value="${esc(site?.domain||'')}"></div>
      <div class="field"><label for="access-local">مسیر محلی پروژه</label><input id="access-local" name="localPath" dir="ltr" maxlength="2048" value="${esc(site?.localPath||'')}"></div>
      <div class="field"><label for="access-remote">پوشهٔ پیش‌فرض انتقال</label><input id="access-remote" name="remotePath" dir="ltr" maxlength="512" value="${esc(site?.remotePath||'public_html')}"></div>
      <h3 class="wide">انتقال فایل</h3>
      <div class="field"><label id="access-protocol-label">پروتکل</label><input type="hidden" name="ftpProtocol" id="access-protocol-value" value="${esc(selectedProtocol)}"><details class="protocol-picker" data-previous-protocol="${esc(selectedProtocol)}"><summary id="access-protocol" role="button" aria-labelledby="access-protocol-label access-protocol">${esc(protocolLabel(selectedProtocol))}</summary><div class="protocol-options" role="group" aria-label="انتخاب پروتکل انتقال">${['auto','ftp','ftps-explicit','ftps-implicit','sftp'].map(p=>`<button type="button" data-act="access-protocol-choice" data-protocol="${p}" ${selectedProtocol===p?'aria-current="true"':''}>${esc(protocolLabel(p))}</button>`).join('')}</div></details></div>
      <div class="field"><label for="access-host">هاست</label><input id="access-host" name="ftpHost" dir="ltr" maxlength="255" value="${esc(site?.ftp?.host||'')}"></div>
      <div class="field"><label for="access-user">نام کاربری</label><input id="access-user" name="ftpUser" dir="ltr" maxlength="250" value="${esc(site?.ftp?.user||'')}"></div>
      <div class="field"><label for="access-port">پورت</label><input id="access-port" name="ftpPort" dir="ltr" type="number" min="1" max="65535" value="${esc(site?.ftp?.port||21)}"></div>
      <div class="field"><label for="access-ftp-password">رمز اتصال ${site?.credentials?.ftp?'(خالی بماند، رمز قبلی حفظ می‌شود)':''}</label><input id="access-ftp-password" name="ftpPassword" type="password" autocomplete="new-password"></div>
      <div class="field"><label for="access-host-key">اثر انگشت کلید سرور SFTP</label><input id="access-host-key" name="ftpHostKeySha256" dir="ltr" placeholder="SHA256:..." maxlength="80" value="${esc(site?.ftp?.hostKeySha256||'')}"></div>
      <div class="field"><label for="access-private-key">مسیر کلید خصوصی SFTP (اختیاری)</label><input id="access-private-key" name="ftpPrivateKeyPath" dir="ltr" maxlength="512" value="${esc(site?.ftp?.privateKeyPath||'')}"></div>
      <div class="field wide"><label for="access-key-passphrase">عبارت عبور کلید ${site?.ftp?.hasPrivateKeyPassphrase?'(خالی بماند، مقدار قبلی حفظ می‌شود)':''}</label><input id="access-key-passphrase" name="ftpPrivateKeyPassphrase" type="password" autocomplete="new-password"><p class="source-note">برای SFTP، اثر انگشت SHA256 سرور را از ارائه‌دهندهٔ هاست بگیرید و ثبت کنید؛ اتصال با کلید ناشناس رد می‌شود.</p></div>
      <h3 class="wide">cPanel</h3>
      <div class="field"><label for="access-cpanel-url">URL پنل</label><input id="access-cpanel-url" name="cpanelUrl" dir="ltr" type="url" placeholder="https://..." maxlength="500" value="${esc(site?.cpanel?.url||'')}"></div>
      <div class="field"><label for="access-cpanel-user">نام کاربری</label><input id="access-cpanel-user" name="cpanelUser" dir="ltr" maxlength="250" value="${esc(site?.cpanel?.username||'')}"></div>
      <div class="field wide"><label for="access-cpanel-token">توکن cPanel ${site?.credentials?.cpanel?'(خالی بماند، توکن قبلی حفظ می‌شود)':''}</label><input id="access-cpanel-token" name="cpanelToken" type="password" autocomplete="new-password"></div>
      <h3 class="wide">اطلاعات SSH</h3>
      <div class="field"><label for="access-ssh-host">هاست SSH</label><input id="access-ssh-host" name="sshHost" dir="ltr" maxlength="255" value="${esc(site?.ssh?.host||'')}"></div>
      <div class="field"><label for="access-ssh-user">نام کاربری SSH</label><input id="access-ssh-user" name="sshUser" dir="ltr" maxlength="250" value="${esc(site?.ssh?.username||'')}"></div>
      <div class="field"><label for="access-ssh-port">پورت SSH</label><input id="access-ssh-port" name="sshPort" type="number" min="1" max="65535" value="${esc(site?.ssh?.port||22)}"></div>
      <div class="field"><label for="access-ssh-key">مسیر کلید خصوصی SSH</label><input id="access-ssh-key" name="sshKey" dir="ltr" maxlength="512" value="${esc(site?.ssh?.privateKeyPath||'')}"></div>
      <div class="field wide"><label for="access-ssh-secret">رمز SSH ${site?.credentials?.ssh?'(خالی بماند، رمز قبلی حفظ می‌شود)':''}</label><input id="access-ssh-secret" name="sshPassword" type="password" autocomplete="new-password"></div>
      <h3 class="wide">اطلاعات پایگاه داده</h3>
      <div class="field"><label for="access-db-host">هاست پایگاه داده</label><input id="access-db-host" name="dbHost" dir="ltr" maxlength="255" value="${esc(site?.database?.host||'')}"></div>
      <div class="field"><label for="access-db-user">نام کاربری پایگاه داده</label><input id="access-db-user" name="dbUser" dir="ltr" maxlength="250" value="${esc(site?.database?.user||'')}"></div>
      <div class="field"><label for="access-db-name">نام پایگاه داده</label><input id="access-db-name" name="dbName" dir="ltr" maxlength="250" value="${esc(site?.database?.name||'')}"></div>
      <div class="field"><label for="access-db-port">پورت پایگاه داده</label><input id="access-db-port" name="dbPort" type="number" min="1" max="65535" value="${esc(site?.database?.port||3306)}"></div>
      <div class="field wide"><label for="access-db-secret">رمز پایگاه داده ${site?.credentials?.database?'(خالی بماند، رمز قبلی حفظ می‌شود)':''}</label><input id="access-db-secret" name="dbPassword" type="password" autocomplete="new-password"></div>
      ${site&&(site.ssh||site.database||site.wordpress)?`<details class="wide"><summary>اطلاعات ثبت‌شدهٔ SSH، پایگاه داده و وردپرس</summary><p class="source-note">این اطلاعات در این بخش برای مشاهده هستند و با ذخیرهٔ فرم حفظ می‌شوند.</p><pre class="response-box" dir="ltr">${esc(JSON.stringify({ssh:site.ssh,database:site.database,wordpress:site.wordpress},null,2))}</pre></details>`:''}
      <p class="source-note wide">رمز، عبارت عبور کلید یا توکن در فایل سایت‌ها ذخیره نمی‌شود و پس از ذخیره در فرم نمایش داده نمی‌شود.</p>${errorSlot()}
    </form>`,`${site?btn('حذف پروفایل سایت','access-site-delete','trash','danger',!!pending,`data-site-id="${esc(site.id)}"`):''}${btn('انصراف','close','close')}${btn('ذخیرهٔ سایت','access-save','check','primary')}`);
  }
  function accessEditorModal(file,{create=false}={}){
    const path=file?.remotePath||remoteJoin(accessPath,'new-file.txt'),name=path.split('/').filter(Boolean).pop()||'فایل';
    showModal(create?'فایل جدید':'ویرایش فایل',`<form id="access-editor-form" data-expected-sha="${esc(create?'absent':file?.sha256||'')}" class="form-grid"><div class="field wide"><label for="access-editor-path">مسیر دقیق روی هاست</label><input id="access-editor-path" name="remotePath" dir="ltr" required maxlength="512" value="${esc(path)}" ${create?'':'readonly'}></div><div class="field wide"><div class="access-editor-meta"><span>${esc(name)}</span><span>${create?'فایل هنوز ساخته نشده است':`${n(file?.bytes)} بایت · SHA-256 ${esc(file?.sha256||'—')}`}</span></div><label for="access-editor-content">محتوا</label><textarea id="access-editor-content" class="access-editor" name="content" dir="ltr" rows="20" spellcheck="false">${esc(file?.content||'')}</textarea><p class="source-note">ذخیره فقط وقتی انجام می‌شود که نسخهٔ روی هاست از زمان بازشدن این ویرایشگر تغییر نکرده باشد. سپس backup و readback انجام می‌شود.</p></div>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('ذخیره امن روی هاست','access-editor-save','check','primary',!!pending)}`);
  }
  function accessUploadModal(){
    showModal('آپلود فایل',`<form id="access-upload-form" class="form-grid"><div class="field wide"><label for="access-upload-local">فایل محلی</label><div class="path-picker"><input id="access-upload-local" name="localPath" dir="ltr" required maxlength="2048" autocomplete="off">${btn('انتخاب فایل','pick-file','doc','',!window.chrome?.webview,`data-target="access-upload-local"`)}</div></div><div class="field wide"><label for="access-upload-remote">مسیر دقیق مقصد روی هاست</label><input id="access-upload-remote" name="remotePath" dir="ltr" required maxlength="512" value="${esc(remoteJoin(accessPath,'file.ext'))}"><p class="source-note">اگر مقصد وجود داشته باشد، قبل از جایگزینی نسخهٔ فعلی پشتیبان گرفته می‌شود؛ موفقیت فقط بعد از readback و تطابق SHA-256 ثبت می‌شود.</p></div>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('آپلود و بررسی','access-upload-confirm','check','primary',!!pending)}`);
  }
  function accessMkdirModal(){
    showModal('پوشه جدید',`<form id="access-mkdir-form" class="form-grid"><div class="field wide"><label for="access-mkdir-path">مسیر پوشه روی هاست</label><input id="access-mkdir-path" name="remotePath" dir="ltr" required maxlength="512" value="${esc(remoteJoin(accessPath,'new-folder'))}"><p class="source-note">پس از ساخت، وجود پوشه با فهرست مجدد والد بررسی می‌شود.</p></div>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('ساخت پوشه','access-mkdir-confirm','plus','primary',!!pending)}`);
  }
  function accessTransferModal(path,name){
    showModal('کپی یا انتقال فایل',`<form id="access-transfer-form" data-source-path="${esc(path)}" class="form-grid"><div class="field wide"><label>فایل مبدأ</label><input dir="ltr" value="${esc(path)}" readonly></div><div class="field"><label for="access-transfer-mode">عملیات</label><select id="access-transfer-mode" name="mode"><option value="copy">کپی</option><option value="move">انتقال</option></select></div><div class="field wide"><label for="access-transfer-destination">مسیر کامل مقصد</label><input id="access-transfer-destination" name="destinationPath" dir="ltr" required maxlength="512" value="${esc(remoteJoin(accessPath,'copy-'+name))}"><p class="source-note">مقصد با hash readback بررسی می‌شود. در انتقال، مبدأ فقط بعد از تأیید مقصد و با backup حذف می‌شود.</p></div>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('اجرای امن','access-transfer-confirm','check','primary',!!pending)}`);
  }
  function accessDeleteModal(path,name,isDirectory){
    showModal(`حذف ${isDirectory?'پوشهٔ خالی':'فایل'}`,`<form id="access-delete-form" data-remote-path="${esc(path)}" data-directory="${isDirectory}"><h3>${esc(name||path)}</h3><p>${isDirectory?'فقط پوشهٔ خالی حذف می‌شود.':'قبل از حذف، بایت‌های فعلی در پوشهٔ خصوصی backup برنامه ذخیره می‌شوند.'}</p><div class="field"><label for="access-delete-confirm">برای تأیید، همین مسیر را وارد کنید</label><input id="access-delete-confirm" name="confirmPath" dir="ltr" required value=""></div>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('حذف از هاست','access-delete-confirm','trash','danger',!!pending)}`);
  }
  function accessSiteDeleteModal(siteId){
    const site=access.sites.find(item=>item.id===siteId);if(!site)return;
    showModal('حذف پروفایل سایت',`<form id="access-site-delete-form" data-site-id="${esc(siteId)}"><h3>${esc(site.name)}</h3><p>این کار فقط پروفایل محلی 10XAgents و اعتبارنامه‌های متعلق به آن را از Windows Credential Manager حذف می‌کند؛ هیچ فایل هاستی حذف نمی‌شود.</p><div class="field"><label for="access-site-delete-confirm">برای تأیید شناسهٔ سایت را وارد کنید</label><input id="access-site-delete-confirm" name="confirmSiteId" dir="ltr" required></div>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('حذف پروفایل','access-site-delete-confirm','trash','danger',!!pending)}`);
  }
  function accessActivityModal(logs,meta={}){
    const body=logs.length?`<div class="access-log-list">${logs.map(log=>`<article class="access-log ${esc(log.type)}"><time>${date(log.at)}</time><p>${esc(log.message)}</p></article>`).join('')}</div>`:empty('برای این سایت رویدادی ثبت نشده است.');
    const offset=Number(meta.offset)||0,total=Number(meta.total)||0,scope=meta.scope||'site';
    showModal('رویدادهای دسترسی',`<p class="source-note">${n(total)} رویداد · ${n(offset+1)} تا ${n(Math.min(offset+logs.length,total))}</p>${body}`,`${offset>0?btn('جدیدتر','access-history-page','chevron','',false,`data-offset="${Math.max(0,offset-100)}" data-scope="${scope}"`):''}${offset+logs.length<total?btn('قدیمی‌تر','access-history-page','chevron','',false,`data-offset="${offset+100}" data-scope="${scope}"`):''}${scope==='all'?btn('پاک‌کردن نمایش','access-clear-history','trash','danger',!!pending):''}${btn('بستن','close','close')}`);
  }
  function accessCpanelModal(result=null){
    if(result){showModal(`نتیجهٔ cPanel · ${esc(result.module)}.${esc(result.function)}`,`<p class="${result.success?'source-note':'error'}">${esc(result.message||'')}</p><pre class="response-box" dir="ltr">${esc(JSON.stringify(result.data,null,2))}</pre>`,btn('بستن','close','close'));return;}
    showModal('اجرای cPanel UAPI',`<form id="access-cpanel-form" class="form-grid"><div class="field"><label for="access-cpanel-module">ماژول</label><input id="access-cpanel-module" name="module" dir="ltr" required pattern="[A-Za-z][A-Za-z0-9_]{0,79}" maxlength="80" placeholder="Fileman"></div><div class="field"><label for="access-cpanel-function">تابع</label><input id="access-cpanel-function" name="function" dir="ltr" required pattern="[A-Za-z][A-Za-z0-9_]{0,79}" maxlength="80" placeholder="list_files"></div><div class="field wide"><label for="access-cpanel-parameters">پارامترها به‌شکل JSON ساده</label><textarea id="access-cpanel-parameters" name="parameters" dir="ltr" rows="7" spellcheck="false">{}</textarea></div><div class="field wide"><label for="access-cpanel-confirm">برای تأیید، Module.Function را دقیق وارد کنید</label><input id="access-cpanel-confirm" name="confirmOperation" dir="ltr" required><p class="source-note">UAPI عمومی می‌تواند وضعیت هاست را تغییر دهد. فقط همان ماژول و تابعی اجرا می‌شود که اینجا صریحاً تأیید می‌کنید؛ توکن cPanel نمایش داده نمی‌شود.</p></div>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('اجرای UAPI','access-cpanel-confirm','check','danger',!!pending)}`);
  }
  function accountImportModal(){
    showModal('انتقال حساب‌های فعلی',`<form id="account-import-form" class="form-grid"><div class="field wide"><label for="account-source">پوشهٔ دادهٔ حساب‌های قبلی</label><input id="account-source" name="sourceRoot" dir="ltr" required placeholder="مسیر پوشه‌ای که profiles.json و profiles دارد"><p class="source-note">کپی و بررسی در پس‌زمینهٔ همین برنامه انجام می‌شود. حساب‌ها پس از تکمیل بررسی ظاهر می‌شوند و پوشهٔ مبدأ حفظ می‌شود.</p></div>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('شروع انتقال','account-import-start','play','primary')}`);
  }
  function projectModal(repoUrl = '', branch = '') {
    showModal('پروژه جدید', `<form id="project-form" class="form-grid"><div class="field wide"><label for="project-name">نام پروژه</label><input id="project-name" name="name" required maxlength="100"></div><div class="field wide"><label for="project-source">منبع پروژه</label><select id="project-source" name="source"><option value="local">پوشهٔ Git روی سیستم</option><option value="github" ${repoUrl?'selected':''}>انتخاب مستقیم از GitHub</option></select></div><div class="field wide" data-project-github><div class="repo-picker-head"><label for="project-github">ریپوی GitHub</label>${btn('تازه‌خوانی ریپوها','project-repos-read','refresh','small',disabled('github_repos'))}</div><input id="project-repo-search" type="search" placeholder="جست‌وجوی ریپو با نام یا مالک" aria-label="جست‌وجوی ریپو"><select id="project-github" name="repository" dir="ltr"><option value="">ریپو را از فهرست زنده انتخاب کنید</option></select><small id="project-repo-status" role="status"></small><p class="source-note">با ثبت پروژه، شاخهٔ پیش‌فرض در پوشهٔ خصوصی 10XAgents دریافت می‌شود. اجرای ایجنت‌ها پس از ثبت جداگانه آغاز می‌شود.</p></div><div class="field wide" data-project-local><label for="project-path">مسیر واقعی ریشهٔ Git</label><div class="path-picker"><input id="project-path" name="path" dir="ltr" required maxlength="2000" autocomplete="off">${btn('انتخاب پوشه','pick-folder','folder','',!window.chrome?.webview)}</div><small>${window.chrome?.webview?'پوشه از پنجرهٔ ویندوز انتخاب می‌شود.':'در مرورگر، مسیر کامل پوشه را تایپ کنید.'}</small></div><div class="field wide"><label for="project-goal">هدف و خروجی درخواستی</label><textarea id="project-goal" name="goal" rows="4" required maxlength="4000"></textarea></div><div class="field wide"><label for="project-criteria">معیار تحویل</label><textarea id="project-criteria" name="criteria" rows="3" required maxlength="4000"></textarea></div><div class="field"><label for="project-repo">URL مخزن (اختیاری)</label><input id="project-repo" name="repoUrl" dir="ltr" type="url" value="${esc(repoUrl)}" maxlength="2000"></div><div class="field"><label for="project-branch">شاخهٔ مخزن (اختیاری)</label><input id="project-branch" name="branch" dir="ltr" value="${esc(branch)}" maxlength="200"></div><p class="source-note wide" data-project-local>ثبت URL به‌تنهایی باعث Clone نمی‌شود. ایجاد پروژه هیچ کار اجرایی شروع نمی‌کند.</p>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('ثبت پروژه','create-project','plus','primary',disabled('create_project'))}`);
    if(repoUrl){const selected=github.repositories.find(r=>r.url===repoUrl);if(selected)modal.querySelector('#project-form').dataset.repository=selected.nameWithOwner;}
    updateProjectSource();if(github.status!=='read')readProjectRepos();
  }
  function updateProjectSource() {
    const form=modal.querySelector('#project-form');if(!form)return;const remote=form.elements.source.value==='github';
    form.querySelectorAll('[data-project-local]').forEach(el=>el.hidden=remote);
    form.querySelectorAll('[data-project-github]').forEach(el=>el.hidden=!remote);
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
    window.TenXSelects?.refresh(modal);
  }
  async function readProjectRepos() {
    github.status='loading';github.error='';renderProjectRepos();
    try{const data=await requestAction('github_repos');if(!data?.available||!Array.isArray(data.repos))throw new Error(data?.error||'خواندن زندهٔ ریپوها ناموفق بود.');github={status:'read',repositories:data.repos,error:'',readAt:data.readAt||new Date().toISOString(),login:data.login||''};}
    catch(error){github={status:'error',repositories:[],error:error.message,readAt:null,login:''};}renderProjectRepos();
  }
  function roleModal(id) {
    const r = state.roles.find(x => x.id === id);
    showModal(r ? 'ویرایش نقش' : 'نقش جدید',`<form id="role-form" data-role-id="${esc(r?.id || '')}" class="form-grid"><div class="field"><label for="role-name">نام نقش</label><input id="role-name" name="name" required maxlength="80" value="${esc(r?.name || '')}"></div><div class="field"><label for="role-account">حساب ایجنت</label><select id="role-account" name="profileId" required>${accountOptions(r?.profileId,r?.id==='cos'?'codex':undefined)}</select></div><div class="field wide" id="role-api-settings" hidden><label for="role-api-model">مدل ایجنت API</label><select id="role-api-model" name="apiModel" dir="ltr"></select><small id="role-api-status" role="status"></small></div><div class="field wide"><label for="role-description">مسئولیت</label><textarea id="role-description" name="description" required maxlength="1000">${esc(r?.description || '')}</textarea></div>${r?'':`<label class="role-initial-state field wide"><input type="checkbox" name="enabled" checked><span>این نقش برای کارهای تازه فعال باشد</span></label>`}${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('ذخیره روی سرور','save-role','check','primary',disabled(r?'save_roles':'create_role'))}`);
    loadRoleApiModels(r?.apiModel||'');
  }
  function roleDeleteModal(id) {
    const r=state.roles.find(x=>x.id===id);if(!r)return;
    const linked=state.tasks.filter(t=>t.roleId===r.id),activeLinked=linked.filter(t=>['preparing','running','unknown_delivery'].includes(t.status));
    const plannerBusy=state.tasks.some(t=>t.roleId==='cos'&&['preparing','running','unknown_delivery'].includes(t.status));
    const blocked=activeLinked.length>0||plannerBusy;
    const warning=activeLinked.length?`${n(activeLinked.length)} اجرای فعال یا نامشخص با این ایجنت وجود دارد.`:plannerBusy?'برنامه‌ریزی CoS در حال انجام است؛ پس از پایان آن دوباره اقدام کنید.':'';
    showModal('حذف ایجنت',`<form id="role-delete-form" data-role-id="${esc(r.id)}"><h3 dir="auto">${esc(r.name)}</h3><p>ایجنت از فهرست نقش‌ها و تخصیص‌های آینده حذف می‌شود. سابقهٔ تسک‌ها و خروجی‌های قبلی باقی می‌ماند. طرح جاری وابسته، برای جلوگیری از اجرای اشتباه نامعتبر می‌شود.</p>${linked.length?`<p class="source-note">${n(linked.length)} تسک ثبت‌شده در سابقه حفظ می‌شود.</p>`:''}${warning?`<p class="error">${esc(warning)}</p>`:''}${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('حذف ایجنت','remove-role-confirm','trash','danger',blocked||disabled('remove_role'))}`);
  }
  async function loadRoleApiModels(selected='') {
    const form=modal.querySelector('#role-form');if(!form)return;
    const target=account(form.elements.profileId.value),group=form.querySelector('#role-api-settings'),select=form.elements.apiModel,status=form.querySelector('#role-api-status');
    const isApi=target?.kind==='api';group.hidden=!isApi;select.required=isApi;
    select.innerHTML='<option value="">مدل را انتخاب کنید</option>';
    window.TenXSelects?.refresh(modal);if(!isApi)return;
    const keyId=target.apiKeyId;status.textContent='در حال خواندن مدل‌های این حساب…';
    try{
      const response=await fetch('/api/free-models?keyId='+encodeURIComponent(keyId),{cache:'no-store'}),body=await response.json();
      if(!response.ok||!body.ok)throw new Error(body.error||'خواندن مدل‌ها ناموفق بود.');
      if(!form.isConnected||account(form.elements.profileId.value)?.apiKeyId!==keyId)return;
      const models=arr(body.data?.models).filter(m=>arr(m.supportedParameters).includes('tools')||m.toolSupport==='unknown'&&m.apiFormat==='openai-chat-completions');
      select.innerHTML='<option value="">مدل را انتخاب کنید</option>'+models.map(m=>`<option value="${esc(m.id)}" ${m.id===selected?'selected':''}>${esc(m.name||m.id)}</option>`).join('');
      status.textContent=models.length?'این نقش با همین کلید و مدل اجرا می‌شود.':'مدل مجازِ دارای ابزار برای این حساب موجود نیست.';
    }catch(error){if(form.isConnected&&account(form.elements.profileId.value)?.apiKeyId===keyId)status.textContent=error.message;}
    window.TenXSelects?.refresh(modal);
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
    labels['remove-project']=['حذف پروژه','پروژه و تسک‌های آن از فهرست برنامه حذف می‌شوند. پوشهٔ کد، سوابق گفتگو و خروجی‌ها حفظ می‌شوند و اجراهای شروع‌نشده لغو خواهند شد.'];
    labels['remove-task']=['حذف از فهرست','تسک از فهرست حذف می‌شود؛ گزارش‌ها و خروجی‌ها حفظ می‌شوند. تسک شروع‌نشده لغو می‌شود و طرح فعال باید دوباره بررسی شود.'];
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
      const response = await fetch('/api/action',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...args}),signal:AbortSignal.timeout(action==='create_github_project'?135000:action==='account_probe'||action==='account_login'?95000:action==='api_complete'?660000:action.startsWith('access_')?180000:30000)});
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
    const wasFresh=current(),oldChatControls=JSON.stringify([state.accounts,state.projects,state.roles,state.conversationCapabilities]);readBusy = true;
    try {
      const response = await fetch('/api/state',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(8000)});
      if ([401,403].includes(response.status)) throw new Error('نشست خصوصی معتبر نیست؛ برنامه را از مسیر اصلی ویندوز دوباره باز کنید.');
      const data = await response.json();
      if (!response.ok || data.ok !== true) throw new Error(data.error || 'خواندن وضعیت ناموفق بود.');
      if (!['accounts','roles','projects','tasks','events'].every(k => Array.isArray(data[k]))) throw new Error('ساختار وضعیت با قرارداد برنامه تطبیق ندارد.');
      const signature = JSON.stringify({...data,readAt:null}); const changed = signature !== stateSignature || !connected || loading;
      receivedFields={autonomousRuns:Array.isArray(data.autonomousRuns),conversations:Array.isArray(data.conversations),apiTasks:Array.isArray(data.apiTasks)};
      state = {...data,autonomousRuns:arr(data.autonomousRuns),conversations:arr(data.conversations),conversationCapabilities:data.conversationCapabilities || {},errors:arr(data.errors),capabilities:data.capabilities || {}};
      for(const [projectId,receipt] of autonomousReceipts){if(state.autonomousRuns.some(r=>r.id===receipt.requestId&&r.projectId===projectId)){receipt.pending=false;receipt.uncertain=false;receipt.error='';}}
      connected=true; loading=false; lastReceivedAt=Date.now(); connectionError=''; stateSignature=signature;
      if (changed || force) {if(pref.view==='conversations'&&chatPrimed&&wasFresh&&root.querySelector('.chat-shell')&&!force&&oldChatControls===JSON.stringify([state.accounts,state.projects,state.roles,state.conversationCapabilities]))updateChatView();else render();} else { const timeEl=root.querySelector('.live-badge small'); if(timeEl)timeEl.textContent=date(state.readAt); }
      updateContext();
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
  async function pickFile(targetId='access-upload-local') {
    if (!window.chrome?.webview) { modal.querySelector('#'+targetId)?.focus(); return; }
    const reqId=crypto.randomUUID();
    const promise=new Promise((resolve,reject)=>{const timer=setTimeout(()=>{nativeRequests.delete(reqId);reject(new Error('انتخاب فایل پاسخ نداد. مسیر را دستی وارد کنید.'));},60000);nativeRequests.set(reqId,{resolve,reject,timer});});
    try {
      window.chrome.webview.postMessage(JSON.stringify({action:'pick_file',reqId}));
      const result=await promise;if(result.ok!==true)throw new Error(result.message||'انتخاب فایل انجام نشد.');
      const input=modal.querySelector('#'+targetId);if(input&&typeof result.data?.path==='string')input.value=result.data.path;
      const remote=modal.querySelector('#access-upload-remote');if(remote&&result.data?.path)remote.value=remoteJoin(accessPath,result.data.path.split(/[\\/]/).pop());
    } catch(e) { const err=modal.querySelector('#form-error'); if(err)err.textContent=e.message; }
  }
  if (window.chrome?.webview) window.chrome.webview.addEventListener('message',event=>{
    let result=event.data; if(typeof result === 'string')try{result=JSON.parse(result);}catch{return;}
    const request=nativeRequests.get(result?.reqId); if(!request)return;
    clearTimeout(request.timer); nativeRequests.delete(result.reqId); request.resolve(result);
  });
  async function handleAction(action,el) {
    if(action==='toggle-reasoning'){
      const current = chatSelection.reasoningEffort || 'high';
      chatSelection.reasoningEffort = current === 'high' ? 'medium' : current === 'medium' ? 'low' : 'high';
      pref.reasoningEffort = chatSelection.reasoningEffort;
      savePref();
      toast(reasoningLabel(chatSelection.reasoningEffort));
      render();
      return;
    }
    if(action==='workspace-archive-toggle'||action==='workspace-archive-all'||action==='output-archive'){
      const targetEl = root.querySelector('.chat-output-delivery, .compact-outputs');
      if(targetEl){
        targetEl.open = true;
        targetEl.scrollIntoView({behavior:'smooth', block:'center'});
        toast('بخش خروجی‌ها و فایل‌های این گفتگو نمایش داده شد.');
      } else {
        toast('هنوز خروجی فایلی در این گفتگو ثبت نشده است.');
      }
      return;
    }
    if(action==='chat-tab-messages'){archiveInChat=false;savePref();render();return;}
    if(action==='chat-tab-outputs'){archiveInChat=true;outputFilters.projectId=chatConversation()?.projectId||'';outputFilters.runId='';outputFilters.query='';savePref();render();return;}
    if(action==='unified-settings'||action==='settings-tab'){unifiedSettingsModal(el.dataset.tab||'models');return;}
    if(action==='workspace-archive-all'||action==='workspace-archive-toggle'){if(action==='workspace-archive-all'||pref.view!=='conversations'){archiveInChat=true;outputFilters.projectId='';outputFilters.runId='';outputFilters.query='';pref.view='conversations';}else{archiveInChat=!archiveInChat;if(archiveInChat){outputFilters.projectId=chatConversation()?.projectId||'';outputFilters.runId='';outputFilters.query='';}}savePref();render();if(archiveInChat)openChat();return;}
    if(action==='api-refresh'){await readApiVault();return;}
    if(action==='api-key-new'||action==='api-key-rename'){apiKeyModal(action==='api-key-rename'?el.dataset.keyId:'');return;}
    if(action==='api-save'){
      const f=formData('api-key-form');if(!f)return;const keyId=f.form.dataset.keyId;let saved=false;
      await formAction(keyId?'api_rename_key':'api_save_key',{name:f.values.name.trim(),...(keyId?{keyId}:{key:f.values.key.trim(),provider:f.values.provider,baseUrl:f.values.baseUrl?.trim()||undefined,freeOnly:f.form.elements.freeOnly?.checked!==false})},()=>{saved=true;closeModal();toast(keyId?'عنوان ذخیره شد.':'حساب جدید اضافه شد؛ حساب‌های قبلی حفظ شدند.');});if(saved)await readApiVault();return;
    }
    if(action==='api-remove'){
      const key=apiVault.keys.find(item=>item.id===el.dataset.keyId);if(!key)return;
      showModal('حذف اتصال',`<form id="api-key-delete-form" data-key-id="${esc(key.id)}"><h3>${esc(key.name)}</h3><p>${key.provider==='cline-cli'?'این اتصال از فهرست حذف می‌شود؛ ورود Cline CLI حفظ می‌شود.':'این کلید از فهرست و Windows Credential Manager حذف می‌شود.'}</p>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('حذف اتصال','api-key-delete-confirm','close','danger',!!pending)}`);return;
    }
    if(action==='api-key-delete-confirm'){const f=formData('api-key-delete-form');if(!f)return;let removed=false;await formAction('api_remove_key',{keyId:f.form.dataset.keyId},()=>{removed=true;closeModal();toast('کلید انتخاب‌شده حذف شد.');});if(removed)await readApiVault();return;}
    if(action==='api-key-select'){await requestAction('api_select_key',{keyId:el.dataset.keyId});apiVault.models=[];apiVault.model='';apiVault.result=null;await readApiVault();toast('کلید پیش‌فرض برای کارهای جدید انتخاب شد.');return;}
    if(action==='api-test'){const data=await requestAction('api_test',el.dataset.keyId?{keyId:el.dataset.keyId}:{});if(data?.connected!==true)throw new Error('اتصال سرویس تأیید نشد.');toast(data.authenticationVerified===false?'فهرست مدل‌ها دریافت شد؛ اجرای مدل هنوز بررسی نشده است.':'اتصال '+apiProviderName(data.provider)+' تأیید شد.');return;}
    if(action==='api-models'){await readApiModels();return;}
    if(action==='api-complete'){
      apiVault.error='';apiVault.result=null;
      const data=await requestAction('api_complete',{model:apiVault.model,prompt:apiVault.prompt.trim(),...(apiVault.activeKeyId?{keyId:apiVault.activeKeyId}:{})});
      if(!data?.text)throw new Error('پاسخ معتبری از سرویس نرسید.');apiVault.result=data;render();return;
    }
    if(action==='access-protocol-choice'){
      const picker=modal.querySelector('.protocol-picker'),value=modal.querySelector('#access-protocol-value'),port=modal.querySelector('#access-port');
      if(!picker||!value)return;
      const defaults={auto:21,ftp:21,'ftps-explicit':21,'ftps-implicit':990,sftp:22},next=el.dataset.protocol;
      if(!(next in defaults))return;
      if(port&&Number(port.value)===defaults[value.value])port.value=defaults[next];
      value.value=next;picker.dataset.previousProtocol=next;
      picker.querySelector('summary').textContent=protocolLabel(next);
      picker.querySelectorAll('[data-protocol]').forEach(option=>option.dataset.protocol===next?option.setAttribute('aria-current','true'):option.removeAttribute('aria-current'));
      picker.open=false;picker.querySelector('summary').focus();return;
    }
    if(action==='access-refresh'){await readAccessSites();return;}
    if(action==='access-select'){const site=access.sites.find(item=>item.id===el.dataset.siteId);if(site){accessSelected=site.id;accessPath=site.remotePath||'';accessListing=null;accessTest=null;accessProof=null;render();}return;}
    if(action==='access-default'){accessPath=access.sites.find(item=>item.id===accessSelected)?.remotePath||'';accessListing=null;render();return;}
    if(action==='access-new'){accessModal();return;}
    if(action==='access-edit'){accessModal(el.dataset.siteId);return;}
    if(action==='access-save'){
      const f=formData('access-form');if(!f)return;
      const v=f.values,id=v.siteId.trim();
      await formAction('access_save_site',{siteId:id,site:{name:v.name,domain:v.domain,localPath:v.localPath,remotePath:v.remotePath,ftp:{host:v.ftpHost,user:v.ftpUser,port:Number(v.ftpPort),protocol:v.ftpProtocol,password:v.ftpPassword,hostKeySha256:v.ftpHostKeySha256,privateKeyPath:v.ftpPrivateKeyPath,privateKeyPassphrase:v.ftpPrivateKeyPassphrase},cpanel:{url:v.cpanelUrl,username:v.cpanelUser,apiToken:v.cpanelToken},ssh:{host:v.sshHost,username:v.sshUser,port:Number(v.sshPort),privateKeyPath:v.sshKey,password:v.sshPassword},database:{host:v.dbHost,user:v.dbUser,name:v.dbName,port:Number(v.dbPort),password:v.dbPassword,useWpCli:access.sites.find(s=>s.id===id)?.database?.useWpCli!==false}}},()=>{closeModal();accessSelected=id;accessListing=null;accessTest=null;toast('سایت ذخیره شد.');});
      await readAccessSites();return;
    }
    if(action==='access-test'){accessTest=await requestAction('access_test',{siteId:accessSelected,service:el.dataset.service});render();return;}
    if(action==='access-list'||action==='access-folder'){await readAccessPath(action==='access-folder'?el.dataset.accessPath||'/':accessPath);return;}
    if(action==='access-up'){await readAccessPath(remoteParent(accessPath));return;}
    if(action==='access-new-file'){accessEditorModal(null,{create:true});return;}
    if(action==='access-file-edit'){
      const data=await requestAction('access_ftp_read',{siteId:accessSelected,remotePath:el.dataset.accessPath,maxBytes:4194304});
      if(data?.success!==true||!data.file)throw new Error(data?.message||'خواندن فایل ناموفق بود.');accessEditorModal(data.file);return;
    }
    if(action==='access-editor-save'){
      const f=formData('access-editor-form');if(!f)return;const data=await requestAction('access_ftp_write',{siteId:accessSelected,remotePath:f.values.remotePath,content:f.values.content,expectedSha256:f.form.dataset.expectedSha});
      if(data?.success!==true)throw new Error(data?.message||'ذخیرهٔ فایل تأیید نشد.');accessProof=data;closeModal();toast('ذخیره و readback فایل تأیید شد.');await readAccessPath(remoteParent(f.values.remotePath));return;
    }
    if(action==='access-upload'){accessUploadModal();return;}
    if(action==='pick-file'){await pickFile(el.dataset.target||'access-upload-local');return;}
    if(action==='access-upload-confirm'){
      const f=formData('access-upload-form');if(!f)return;const data=await requestAction('access_ftp_upload',{siteId:accessSelected,localPath:f.values.localPath,remotePath:f.values.remotePath});
      if(data?.success!==true)throw new Error(data?.message||'آپلود تأیید نشد.');accessProof=data;closeModal();toast('آپلود و readback تأیید شد.');await readAccessPath(remoteParent(f.values.remotePath));return;
    }
    if(action==='access-download'){
      const data=await requestAction('access_ftp_download',{siteId:accessSelected,remotePath:el.dataset.accessPath});
      if(data?.success!==true||!data.download)throw new Error(data?.message||'دانلود تأیید نشد.');accessProof=data;toast('دانلود با SHA-256 ثبت شد.');render();return;
    }
    if(action==='access-mkdir'){accessMkdirModal();return;}
    if(action==='access-mkdir-confirm'){
      const f=formData('access-mkdir-form');if(!f)return;const data=await requestAction('access_ftp_mkdir',{siteId:accessSelected,remotePath:f.values.remotePath});
      if(data?.success!==true)throw new Error(data?.message||'ساخت پوشه تأیید نشد.');accessProof=data;closeModal();toast('ساخت پوشه با readback تأیید شد.');await readAccessPath(remoteParent(f.values.remotePath));return;
    }
    if(action==='access-transfer'){accessTransferModal(el.dataset.accessPath,el.dataset.accessName||'file');return;}
    if(action==='access-transfer-confirm'){
      const f=formData('access-transfer-form');if(!f)return;const api=f.values.mode==='move'?'access_ftp_move':'access_ftp_copy',data=await requestAction(api,{siteId:accessSelected,sourcePath:f.form.dataset.sourcePath,destinationPath:f.values.destinationPath});
      if(data?.success!==true)throw new Error(data?.message||'انتقال فایل تأیید نشد.');accessProof=data;closeModal();toast(f.values.mode==='move'?'انتقال با readback تأیید شد.':'کپی با readback تأیید شد.');await readAccessPath(accessPath);return;
    }
    if(action==='access-delete'){accessDeleteModal(el.dataset.accessPath,el.dataset.accessName,el.dataset.directory==='true');return;}
    if(action==='access-delete-confirm'){
      const f=formData('access-delete-form');if(!f)return;const remotePath=f.form.dataset.remotePath;if(f.values.confirmPath!==remotePath){modal.querySelector('#form-error').textContent='مسیر تأیید با مقصد حذف تطابق ندارد.';return;}
      const data=await requestAction('access_ftp_delete',{siteId:accessSelected,remotePath,isDirectory:f.form.dataset.directory==='true',confirmPath:f.values.confirmPath});
      if(data?.success!==true)throw new Error(data?.message||'حذف تأیید نشد.');accessProof=data;closeModal();toast('حذف و readback تأیید شد.');await readAccessPath(accessPath);return;
    }
    if(action==='access-credentials'){
      const data=await requestAction('access_credentials',{});if(data?.success!==true)throw new Error('خواندن مخزن اعتبارنامه ناموفق بود.');
      const rows=arr(data.credentials).map(c=>`<tr><td dir="ltr">${esc(c.target)}</td><td dir="ltr">${esc(c.username||'—')}</td><td>${date(c.lastWritten)}</td></tr>`).join('');
      showModal('مخزن اعتبارنامه‌های دسترسی',`<p class="source-note">فقط شناسه، نام کاربری و زمان ثبت نمایش داده می‌شود؛ رمزها در Windows Credential Manager باقی می‌مانند.</p><div class="data-scroll"><table class="data-table"><thead><tr><th>شناسه</th><th>نام کاربری</th><th>آخرین ثبت</th></tr></thead><tbody>${rows}</tbody></table></div>`,`${btn('ثبت اعتبارنامه','access-credential-new','plus')}${btn('بستن','close','close')}`);return;
    }
    if(action==='access-credential-new'){
      const options=access.sites.map(s=>`<option value="${esc(s.id)}">${esc(s.name)} · ${esc(s.id)}</option>`).join('');
      showModal('ثبت اعتبارنامهٔ سایت',`<form id="access-credential-form" class="form-grid"><div class="field"><label for="credential-site">سایت</label><select id="credential-site" name="siteId" required>${options}</select></div><div class="field"><label for="credential-kind">نوع اعتبارنامه</label><input id="credential-kind" name="kind" dir="ltr" required pattern="[A-Za-z0-9_-]{1,64}" placeholder="ftp، ssh، db یا نام دلخواه"></div><div class="field"><label for="credential-user">نام کاربری</label><input id="credential-user" name="username" dir="ltr" maxlength="250"></div><div class="field"><label for="credential-secret">رمز یا توکن</label><input id="credential-secret" name="secret" type="password" required autocomplete="new-password"></div><p class="source-note wide">اعتبارنامه فقط در محدودهٔ 10XAgents و سایت انتخاب‌شده ذخیره می‌شود. اگر همین شناسه وجود داشته باشد مقدار آن جایگزین خواهد شد.</p>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('ذخیره','access-credential-save','check','primary',!options)}`);return;
    }
    if(action==='access-credential-save'){
      const f=formData('access-credential-form');if(!f)return;const data=await requestAction('access_save_credential',{siteId:f.values.siteId,kind:f.values.kind,username:f.values.username,secret:f.values.secret});
      if(data?.success!==true)throw new Error('ثبت اعتبارنامه ناموفق بود.');closeModal();toast('اعتبارنامه در Windows Credential Manager ذخیره شد.');return;
    }
    if(action==='access-legacy-sites'){
      const data=await requestAction('access_legacy_sites',{});if(data?.success!==true)throw new Error('خواندن تنظیمات قدیمی ناموفق بود.');
      showModal('تنظیمات ثبت‌شدهٔ 10xAccess',`<p>تنظیمات فعلی حفظ می‌شوند. با ادغام، فقط موارد خالی از نسخهٔ قبلی پر می‌شوند و ابتدا پشتیبان گرفته می‌شود.</p><pre class="response-box" dir="ltr">${esc(JSON.stringify(data.sites,null,2))}</pre>`,`${btn('بستن','close','close')}${btn('افزودن موارد خالی','access-merge-missing','check','primary',!!pending)}`);return;
    }
    if(action==='access-merge-missing'){
      const data=await requestAction('access_merge_missing',{});if(data?.success!==true)throw new Error('ادغام موارد خالی ناموفق بود.');
      await readAccessSites();showModal('نتیجهٔ ادغام',`<p>مقادیر موجود حفظ شدند. موارد افزوده‌شده:</p><pre class="response-box" dir="ltr">${esc(JSON.stringify(data.changes,null,2))}</pre>`,btn('بستن','close','close'));return;
    }
    if(action==='access-network'){
      const data=await requestAction('access_network',{});if(data?.success!==true)throw new Error('خواندن کارت‌های شبکه ناموفق بود.');
      const options=arr(data.adapters).map(a=>`<option value="${esc(a.id)}" ${a.id===data.selectedId?'selected':''}>${esc(a.name)} · ${esc(a.address)}</option>`).join('');
      showModal('مسیر اتصال مستقیم',`<form id="access-network-form"><p>وقتی چند کارت فعال است، کارت مستقیم موردنظر را انتخاب کنید. مسیر عمومی سیستم و VPN تغییر نمی‌کنند.</p><div class="field"><label for="access-network-adapter">کارت شبکه</label><select id="access-network-adapter" name="adapterId" required><option value="">انتخاب کارت</option>${options}</select></div>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('ثبت مسیر','access-network-save','check','primary',!options)}`);return;
    }
    if(action==='access-network-save'){
      const f=formData('access-network-form');if(!f)return;const data=await requestAction('access_select_network',{adapterId:f.values.adapterId});
      if(data?.success!==true)throw new Error('ثبت کارت شبکه ناموفق بود.');closeModal();toast('کارت شبکهٔ مستقیم برای دسترسی‌ها ثبت شد.');return;
    }
    if(action==='access-clear-history'){
      showModal('پاک‌کردن نمایش رویدادها',`<form id="access-clear-history-form"><p>پیش از پاک‌شدن نمایش، نسخهٔ پشتیبان محلی تهیه می‌شود و آرشیو 10xAccess حفظ می‌شود.</p><div class="field"><label for="access-clear-confirm">برای تأیید CLEAR را وارد کنید</label><input id="access-clear-confirm" name="confirm" required></div>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn('پاک‌کردن نمایش','access-clear-history-confirm','trash','danger',!!pending)}`);return;
    }
    if(action==='access-clear-history-confirm'){
      const f=formData('access-clear-history-form');if(!f)return;if(f.values.confirm!=='CLEAR')throw new Error('برای تأیید، CLEAR را دقیق وارد کنید.');
      const data=await requestAction('access_clear_history',{confirm:f.values.confirm});if(data?.success!==true)throw new Error('پاک‌کردن نمایش ناموفق بود.');
      showModal('نمایش رویدادها پاک شد',`<p>پشتیبان نگهداری شد و آرشیو قدیمی حفظ شده است.</p><p dir="ltr">${esc(data.backupPath||'')}</p>`,btn('بستن','close','close'));return;
    }
    if(action==='access-import-history'){
      const data=await requestAction('access_import_history',{});if(data?.success!==true)throw new Error('انتقال تاریخچه ناموفق بود.');
      showModal('انتقال تاریخچه',`<p>یک کپی از تاریخچهٔ 10xAccess ثبت و با SHA-256 بررسی شد. مبدأ حفظ شده است.</p><p>${n(data.receipt?.lines)} رکورد · ${n(data.receipt?.valid)} قابل‌خواندن · ${n(data.receipt?.invalid)} نامعتبر</p><p dir="ltr">SHA-256: ${esc(data.receipt?.sha256||'')}</p>`,btn('بستن','close','close'));return;
    }
    if(action==='access-activity'||action==='access-history'||action==='access-history-page'){
      const scope=action==='access-history'?'all':action==='access-activity'?'site':el.dataset.scope,offset=action==='access-history-page'?Number(el.dataset.offset)||0:0;
      const data=await requestAction(scope==='all'?'access_history':'access_activity',scope==='all'?{limit:100,offset}:{siteId:accessSelected,limit:100,offset});
      if(data?.success!==true)throw new Error(data?.message||'خواندن رویدادها ناموفق بود.');accessActivityModal(arr(data.logs),{total:data.total,offset,scope});return;
    }
    if(action==='access-cpanel'){accessCpanelModal();return;}
    if(action==='access-cpanel-confirm'){
      const f=formData('access-cpanel-form');if(!f)return;const operation=`${f.values.module}.${f.values.function}`;
      if(f.values.confirmOperation!==operation){modal.querySelector('#form-error').textContent='تأیید عملیات باید دقیقاً با Module.Function برابر باشد.';return;}
      let parameters;try{parameters=JSON.parse(f.values.parameters||'{}');}catch{modal.querySelector('#form-error').textContent='JSON پارامترها معتبر نیست.';return;}
      if(!parameters||Array.isArray(parameters)||typeof parameters!=='object'){modal.querySelector('#form-error').textContent='پارامترها باید یک شیء JSON ساده باشند.';return;}
      const data=await requestAction('access_cpanel_call',{siteId:accessSelected,module:f.values.module,function:f.values.function,parameters,confirmOperation:f.values.confirmOperation});
      if(data?.success!==true)throw new Error(data?.message||'فراخوانی cPanel تأیید نشد.');accessProof={success:true,message:`cPanel UAPI ${operation} با موفقیت اجرا شد.`};accessCpanelModal(data);return;
    }
    if(action==='access-site-delete'){accessSiteDeleteModal(el.dataset.siteId);return;}
    if(action==='access-site-delete-confirm'){
      const f=formData('access-site-delete-form');if(!f)return;const siteId=f.form.dataset.siteId;if(f.values.confirmSiteId!==siteId){modal.querySelector('#form-error').textContent='شناسهٔ تأیید با سایت انتخاب‌شده تطابق ندارد.';return;}
      const data=await requestAction('access_delete_site',{siteId,confirmSiteId:f.values.confirmSiteId});if(data?.success!==true)throw new Error('حذف پروفایل سایت تأیید نشد.');closeModal();accessSelected='';accessListing=null;accessProof=null;await readAccessSites();toast('پروفایل محلی سایت حذف شد؛ فایل‌های هاست تغییر نکردند.');return;
    }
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
    if(action==='output-notice-dismiss'){
      const run=arr(state.autonomousRuns).find(r=>r.id===el.dataset.runId);if(!run)return;await requestAction('dismiss_run_notice',{runId:run.id,signature:run.noticeSignature});await refreshState(true);toast('اعلان حذف شد؛ فایل‌های خروجی محفوظ‌اند.');return;
    }
    if(action==='output-api-notice-dismiss'){
      const task=arr(state.apiTasks).find(t=>t.id===el.dataset.apiTaskId);if(!task)return;await requestAction('dismiss_api_notice',{taskId:task.id,signature:task.noticeSignature});await refreshState(true);toast('باکس خطا حذف شد؛ سابقه و فایل‌ها محفوظ‌اند.');return;
    }
    if(action==='output-project'){outputFilters.projectId=el.dataset.projectId||'';outputFilters.runId='';outputFilters.query='';archiveInChat=true;pref.view='conversations';savePref();render();openChat();return;}
    if(action==='output-archive'){outputFilters.projectId=el.dataset.projectId||'';outputFilters.runId=el.dataset.runId||'';outputFilters.query='';archiveInChat=true;pref.view='conversations';savePref();render();openChat();return;}
    if(['output-accept','output-delete','output-api-accept','output-api-delete'].includes(action)){
      const isApi=action.startsWith('output-api-'),remove=action.endsWith('delete'),record=isApi?arr(state.apiTasks).find(t=>t.id===el.dataset.apiTaskId):outputRecord(el.dataset.runId,el.dataset.outputId).output;
      if(!record)throw new Error('خروجی در آرشیو یافت نشد.');
      const title=remove?'حذف کامل خروجی':'تأیید دستی خروجی',hash=record.sha256||record.bundleSha256||record.outputSha256;
      showModal(title,`<form id="output-review-form" data-api="${isApi}" data-remove="${remove}" data-task-id="${esc(record.id)}" data-run-id="${esc(el.dataset.runId||'')}" data-sha256="${esc(hash)}"><h3>${esc(record.title||record.filename||record.model)}</h3><p>${remove?'فایل و تمام کپی‌های تحویل تحت مدیریت برنامه، از جمله ZIP تجمیعیِ حاوی آن، از دیسک پاک می‌شوند. این کار برگشت‌پذیر نیست. کد پروژه، ورک‌تری و تاریخچهٔ Git حذف نمی‌شوند؛ کپی‌هایی که خودتان بیرون برنامه دریافت کرده‌اید هم باقی می‌مانند.':'این تأیید دستی فقط برای همین فایل و SHA-256 ثبت می‌شود و از موفقیت بررسی‌های فنی و تأیید کد برای ادغام جداست.'}</p><small class="code-label">${esc(hash)}</small>${errorSlot()}</form>`,`${btn('انصراف','close','close')}${btn(title,'output-review-confirm',remove?'trash':'check',remove?'danger':'primary',!!pending)}`);return;
    }
    if(action==='output-review-confirm'){
      const form=modal.querySelector('#output-review-form');if(!form)return;const d=form.dataset,isApi=d.api==='true',remove=d.remove==='true';
      const name=isApi?(remove?'output_api_delete':'output_api_accept'):(remove?'output_delete':'output_accept');
      await formAction(name,{sha256:d.sha256,...(isApi?{taskId:d.taskId}:{runId:d.runId,outputId:d.taskId})},()=>{closeModal();toast(remove?'خروجی و کپی‌های تحویل از دیسک پاک شدند.':'تأیید دستی همین خروجی ثبت شد.');});return;
    }
    if(action==='output-download'||action==='output-details'){
      const {run,output}=outputRecord(el.dataset.runId,el.dataset.outputId);if(!run||!output)throw new Error('خروجی در وضعیت فعلی آرشیو یافت نشد.');
      if(action==='output-download')await downloadOutput(output);else showModal('جزئیات خروجی',outputCard(output,run)+'<p class="source-note">'+esc(run.successScope||'پذیرش کیفیت هنوز ثبت نشده است.')+'</p>',btn('بستن','close','close'));return;
    }
    if(action==='output-bundle'){
      const run=arr(state.autonomousRuns).find(r=>r.id===el.dataset.runId);if(!run||run.status!=='succeeded')throw new Error('این اجرا هنوز تحویل کامل ندارد.');
      const bundle=await requestAction('autonomous_bundle',{runId:run.id});await refreshState(true);await downloadOutput(bundle);return;
    }
    if(action==='new-folder'){projectModal();return;}
    if(action==='folder-new-chat'){const id=el.dataset.projectId;if(!project(id))return;await handleChatAction('chat-new',el);chatSelection.projectId=id;pref.openFolders=[...new Set([...pref.openFolders,id])];pref.foldersInitialized=true;savePref();render();return;}
    if(action.startsWith('chat-')){try{await handleChatAction(action,el);}catch(e){chatError=e.message;render();}return;}
    const p=project(el.dataset.projectId),t=task(el.dataset.taskId);
    if(action==='autonomous-run'){await startAutonomous(p);return;}
    if(action==='autonomous-new-run'){await startAutonomous(p,true);return;}
    if(action==='autonomous-view'||action==='autonomous-inspect'){if(p){pref.projectId=p.id;pref.view='project';pref.tab='execution';savePref();render();if(action==='autonomous-inspect')await refreshState(true);}return;}
    if(action==='close'){closeModal();return;}
    if(action==='menu'){menuOpen=!menuOpen;render();return;}
    if(action==='toggle-sidebar'){if(matchMedia('(max-width:700px)').matches)menuOpen=false;else pref.sidebarCollapsed=!pref.sidebarCollapsed;savePref();render();return;}
    if(action==='toggle-context'){pref.contextOpen=!pref.contextOpen;savePref();render();return;}
    if(action==='refresh'){await refreshState(true);return;}
    if(action==='dismiss-error'){actionError='';render();return;}
    if(action==='close-detail'){selectedTaskId=null;render();return;}
    if(action==='new-project'){projectModal(el.dataset.repoUrl || '',el.dataset.repoBranch || '');return;}
    if(action==='project-repos-read'){await readProjectRepos();return;}
    if(action==='pick-folder'){await pickFolder(el.dataset.target||'project-path');return;}
    if(action==='toggle-role'){
      const role=state.roles.find(r=>r.id===el.dataset.roleId);if(!role)return;
      const enabled=role.enabled===false,result=await requestAction('set_role_enabled',{roleId:role.id,enabled});
      if(result?.id!==role.id||result?.enabled!==enabled)throw new Error('تأیید وضعیت ایجنت از سرور دریافت نشد.');
      state.roles=state.roles.map(item=>item.id===role.id?{...item,...result}:item);render();await refreshState(true);toast(enabled?'ایجنت فعال شد.':'ایجنت غیرفعال شد؛ سابقه حفظ شد.');return;
    }
    if(action==='new-role'||action==='edit-role'){roleModal(el.dataset.roleId);return;}
    if(action==='remove-role'){roleDeleteModal(el.dataset.roleId);return;}
    if(action==='remove-role-confirm'){
      const f=formData('role-delete-form');if(!f)return;
      await formAction('remove_role',{roleId:f.form.dataset.roleId},()=>{closeModal();toast('ایجنت حذف شد؛ سابقهٔ تسک‌ها و خروجی‌ها حفظ شد.');});return;
    }
    if(action==='plan'&&p){planModal(p);return;}
    if(action==='start'&&p){startModal(p);return;}
    if(['approve-plan','cancel','integrate','remove-task','remove-project'].includes(action)&&(p||t)){confirmModal(action,p,t);return;}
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
      const next={id,name:v.name.trim(),description:v.description.trim(),profileId:v.profileId,apiModel:account(v.profileId)?.kind==='api'?v.apiModel:null};
      if(!f.form.dataset.roleId){next.enabled=f.form.elements.enabled?.checked===true;await formAction('create_role',{role:next},()=>{closeModal();toast('نقش جدید روی سرور ثبت شد.');});return;}
      const roles=state.roles.map(r=>r.id===id?{...r,...next}:{...r});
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
      else if(a==='remove-project')await formAction('remove_project',{projectId:pid},()=>{if(pref.projectId===pid){pref.projectId=null;pref.view='projects';savePref();}closeModal();toast('پروژه از فهرست حذف شد؛ فایل‌های پروژه حفظ شدند.');});
      else if(a==='remove-task')await formAction('remove_task',{taskId:f.form.dataset.taskId},()=>{selectedTaskId=null;closeModal();toast('تسک از فهرست حذف شد؛ خروجی‌ها حفظ شدند.');});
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
    const picker=modal.querySelector('.protocol-picker[open]');
    if(picker&&!picker.contains(event.target))picker.open=false;
    const el=event.target.closest('button');if(!el||el.disabled)return;
    if(el.dataset.prompt){
      const d=chatDraft();
      d.text=el.dataset.prompt;
      const textarea=root.querySelector('#chat-text');
      if(textarea){textarea.value=d.text;textarea.focus();}
      updateChatView();
      return;
    }
    if(el.dataset.reasoning){
      const effort=el.dataset.reasoning;
      if(['high','medium','low'].includes(effort)){
        chatSelection.reasoningEffort=effort;
        pref.reasoningEffort=effort;
        savePref();
        toast('سطح استدلال: ' + reasoningLabel(effort));
        render();
        return;
      }
    }
    if(el.dataset.folderToggle){const id=el.dataset.folderToggle;pref.openFolders=pref.openFolders.includes(id)?pref.openFolders.filter(x=>x!==id):[...pref.openFolders,id];pref.foldersInitialized=true;savePref();render();[...root.querySelectorAll('[data-folder-toggle]')].find(x=>x.dataset.folderToggle===id)?.focus({preventScroll:true});return;}
    if(el.dataset.workspaceOutput){outputFilters.projectId=el.dataset.projectId||'';outputFilters.runId=el.dataset.workspaceOutput==='run'?el.dataset.outputId:'';const api=el.dataset.workspaceOutput==='api'?arr(state.apiTasks).find(t=>t.id===el.dataset.outputId):null;outputFilters.query=api?(api.prompt||api.model||''):'';const run=arr(state.autonomousRuns).find(r=>r.id===outputFilters.runId);if(run?.conversationId&&state.conversations.some(c=>c.id===run.conversationId&&c.projectId===run.projectId))pref.conversationId=run.conversationId;archiveInChat=true;pref.view='conversations';savePref();render();openChat();return;}
    if(el.dataset.workspaceMap){const p=project(el.dataset.projectId);if(!p)return;if(el.dataset.workspaceMap==='outputs'){outputFilters.projectId=p.id;outputFilters.runId='';outputFilters.query='';archiveInChat=true;pref.view='conversations';savePref();render();openChat();}else{pref.projectId=p.id;pref.view='project';pref.tab=el.dataset.workspaceMap;savePref();render();}return;}
    if(el.dataset.workspaceSection){const key=el.dataset.workspaceSection;if(!['chats','outputs','map'].includes(key))return;pref.workspaceSections[key]=!pref.workspaceSections[key];savePref();updateContext();workspaceRoot.querySelector(`[data-workspace-section="${key}"]`)?.focus();return;}
    if(el.dataset.contextExpand){const id=el.dataset.contextExpand;if(!state.conversations.some(c=>c.id===id))return;pref.contextExpandedChats=pref.contextExpandedChats.includes(id)?pref.contextExpandedChats.filter(item=>item!==id):[...pref.contextExpandedChats,id].slice(-100);savePref();updateContext();const replacement=[...workspaceRoot.querySelectorAll('[data-context-expand]')].find(item=>item.dataset.contextExpand===id);replacement?.focus();return;}
    if(el.dataset.view){if(el.dataset.view==='outputs'){outputFilters.projectId='';outputFilters.runId='';outputFilters.query='';archiveInChat=true;setView('conversations');return;}setView(el.dataset.view);return;}
    if(el.dataset.autonomousRun){selectedAutonomousRuns.set(el.dataset.projectId,el.dataset.autonomousRun);render();return;}
    if(el.dataset.conversation){chatListOpen=false;selectConversation(el.dataset.conversation).catch(e=>{chatError=e.message;render();});return;}
    if(el.dataset.project){openProject(el.dataset.project);return;}
    if(el.dataset.tab){pref.tab=el.dataset.tab;savePref();render();return;}
    if(el.dataset.filter){taskFilter=el.dataset.filter;render();return;}
    if(el.dataset.task){if(modal.open)closeModal();const t=task(el.dataset.task);if(!t)return;if(pref.view!=='project'||pref.projectId!==t.projectId)openProject(t.projectId,t.id);else{selectedTaskId=t.id;render();}return;}
    if(el.dataset.act)handleAction(el.dataset.act,el).catch(e=>{const err=modal.open&&modal.querySelector('#form-error');if(err)err.textContent=e.message;else{actionError=e.message;render();}});
  });
  document.addEventListener('input',event=>{

    if(event.target.id==='api-prompt'){apiVault.prompt=event.target.value;render();return;}
    if(event.target.id==='access-path'){accessPath=event.target.value;return;}
    if(event.target.id==='chat-text'){const d=chatDraft();if(d.text!==event.target.value&&!d.unknown)d.requestId=null;d.text=event.target.value;updateChatView();return;}
    if(event.target.id==='output-search'){outputFilters.query=event.target.value;render();return;}
    if(event.target.id==='project-repo-search'){renderProjectRepos();return;}
    if(event.target.id!=='task-search')return;search=event.target.value;const caret=event.target.selectionStart;render();const input=document.getElementById('task-search');input?.focus();try{input?.setSelectionRange(caret,caret);}catch{}
  });
  document.addEventListener('keydown',event=>{if(event.target.id==='chat-text'&&event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();sendChat();}});
  document.addEventListener('change',event=>{
    const id=event.target.id;
    if(id==='api-provider'){updateApiProvider();return;}
    if(id==='role-account'){loadRoleApiModels();return;}
    if(id==='api-model'){apiVault.model=event.target.value;apiVault.result=null;render();return;}
    if(id==='output-project-filter'){outputFilters.projectId=event.target.value;outputFilters.runId='';render();return;}
    if(id==='output-run-filter'){outputFilters.runId=event.target.value;render();return;}
    if(id==='autonomous-coordinator'){const p=project(event.target.dataset.projectId);if(p&&!autonomousReceipts.has(p.id)&&!autonomousRunFor(p)&&account(event.target.value)?.provider==='codex')autonomousCoordinators.set(p.id,event.target.value);render();return;}
    if(id==='project-source'){updateProjectSource();if(event.target.value==='github')readProjectRepos();return;}
    if(id==='project-github'){const form=modal.querySelector('#project-form');form.dataset.repository=event.target.value;form.elements.source.value=event.target.value?'github':'local';updateProjectSource();return;}
    if(id==='chat-files'){addFiles([...event.target.files]);return;}
    if(id==='chat-account-choice'){const profileId=event.target.value;chatSelection.profileId=profileId;chatSelection.model=preferredChatModel(profileId);chatSelection.apiModel=null;if(account(profileId)?.provider==='antigravity')chatSelection.autoRun=false;rememberChatPreference(profileId,chatSelection.model);render();loadModels(profileId).then(()=>{if(chatSelection.profileId===profileId){chatSelection.model=preferredChatModel(profileId);rememberChatPreference(profileId,chatSelection.model);render();}}).catch(e=>{chatError=e.message;render();});return;}
    if(id==='chat-model-choice'){chatSelection.model=event.target.value;chatSelection.apiModel=null;rememberChatPreference(chatSelection.profileId,chatSelection.model);render();return;}
    if(id==='chat-model'){chatSelection.model=event.target.value;render();return;}
    if(id==='chat-api-model'){chatSelection.apiModel=event.target.value||null;render();return;}
    if(id==='chat-project'){chatSelection.projectId=event.target.value||null;if(!chatSelection.projectId)chatSelection.autoRun=false;render();return;}
    if(id==='chat-auto-run'){chatSelection.autoRun=event.target.checked;render();}
  });
  document.addEventListener('submit',event=>{if(modal.contains(event.target))event.preventDefault();});
  modal.addEventListener('cancel',event=>{
    const picker=modal.querySelector('.protocol-picker[open]');
    if(picker){event.preventDefault();picker.open=false;picker.querySelector('summary').focus();return;}
    modal.dataset.taskId='';modal.dataset.digest='';
  });
  document.addEventListener('toggle',event=>{if(event.target.matches?.('.api-vault-advanced'))apiVault.advanced=event.target.open;},true);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshState(true);else stopRecording(false);});
  window.addEventListener('pagehide',()=>{stopRecording(true);for(const draft of chatDrafts.values())draft.files.forEach(f=>{if(f.preview)URL.revokeObjectURL(f.preview);});});
  render(); refreshState(); if(pref.view==='access')readAccessSites(); setInterval(()=>refreshState(),3000);
  window.TENX_AGENTS = Object.freeze({getState:()=>structuredClone(state),getPresentation:()=>structuredClone(pref),refresh:()=>refreshState(true)});
})();
