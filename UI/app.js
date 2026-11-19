'use strict';
(() => {
  const root = document.getElementById('app'), modal = document.getElementById('modal');
  const nativeRequests = new Map();
  const views = {access:'دسترسی سایت‌ها', api:'کلیدهای API', projects:'اطلاعات پروژه‌ها'};
  let view='access',projects=[],projectError='',actionError='',pending='',toastTimer;
  const empty = text => '<p class="overview-empty">'+esc(text)+'</p>';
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
  let access = {status:'unread',sites:[],error:'',readAt:null},accessSelected='',accessPath='',accessListing=null,accessTest=null,accessProof=null;
  const apiVault={status:'unread',configured:false,keys:[],activeKeyId:null,error:''};
  const btn = (label, action, icon = 'plus', extra = '', blocked = false, attrs = '') => `<button type="button" class="btn ${extra}" data-act="${esc(action)}" ${blocked ? 'disabled' : ''} ${attrs}>${ico(icon)}${esc(label)}</button>`;
  const protocolLabel = value => ({auto:'FTP/FTPS خودکار',ftp:'FTP معمولی','ftps-explicit':'FTPS صریح','ftps-implicit':'FTPS ضمنی',sftp:'SFTP'})[value] || 'FTP/FTPS خودکار';
  const remoteJoin = (base,name) => `${String(base||'').replace(/\/+$/,'')}/${String(name||'').replace(/^\/+/,'')}`.replace(/\/{2,}/g,'/');
  const remoteParent = value => {const path=String(value||'/').replace(/\/+$/,'');const index=path.lastIndexOf('/');return index<=0?'/':path.slice(0,index);};
  const editableRemote = name => ['php','html','htm','css','js','mjs','cjs','ts','tsx','jsx','json','xml','txt','md','sql','ini','yaml','yml','conf','env','htaccess','gitignore'].includes(String(name||'').toLowerCase().split('.').pop());
  const accessProofText = proof => !proof?'':proof.download?`دانلود محلی · ${n(proof.download.bytes)} بایت · SHA-256 ${proof.download.sha256} · ${proof.download.exportPath}`:proof.result?`${proof.result.verified?'readback تأیید شد':'readback تأیید نشد'} · ${n(proof.result.bytes)} بایت · SHA-256 ${proof.result.sha256}${proof.result.backupPath?' · پشتیبان: '+proof.result.backupPath:''}${proof.result.rolledBack?' · نسخهٔ قبلی بازگردانی شد':''}`:proof.message||'';
  const errorSlot = () => '<p id="form-error" class="error" role="alert"></p>';
  function toast(message) {
    const el = document.getElementById('toast'); el.textContent = message; el.classList.add('visible');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('visible'), 5000);
  }
  function helpDetails(text,label='راهنما') {return text?`<details class="hint-disclosure"><summary>${ico('doc')}<span>${esc(label)}</span></summary><p>${esc(text)}</p></details>`:'';}
  function head(title, subtitle, actions = '') { return `<div class="overview-heading"><div><h1>${esc(title)}</h1>${helpDetails(subtitle)}</div><div class="controls-row">${actions}</div></div>`; }
  function section(title, count, body, actions = '') { return `<section class="overview-section"><header class="section-bar"><div><h2>${esc(title)}</h2>${count == null ? '' : `<span>${n(count)}</span>`}</div>${actions}</header>${body}</section>`; }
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
    const breadcrumbs=accessPath.split('/').filter(Boolean).map((part,index,parts)=>`<button type="button" data-act="access-folder" data-access-path="/${esc(parts.slice(0,index+1).join('/'))}">${esc(part)}</button>`).join('<span>/</span>');
    const files=listing?.success?`<div class="data-scroll access-files"><table class="data-table"><thead><tr><th>نام</th><th>نوع</th><th>اندازه</th><th>تغییر</th><th>عملیات</th></tr></thead><tbody>${listing.items.map(item=>`<tr><td><button type="button" class="cell-link" data-act="${item.directory?'access-folder':'access-file-edit'}" data-access-path="${esc(item.path)}" data-access-name="${esc(item.name)}">${ico(item.directory?'folder':'doc')}<span dir="auto">${esc(item.name)}</span></button></td><td>${item.directory?'پوشه':'فایل'}</td><td>${item.directory?'—':n(item.size)}</td><td dir="ltr">${esc(item.modified||'—')}</td><td><div class="controls-row access-row-actions">${item.directory?'':btn(editableRemote(item.name)?'ویرایش':'خواندن','access-file-edit','edit','small',false,`data-access-path="${esc(item.path)}" data-access-name="${esc(item.name)}"`)+btn('دانلود','access-download','doc','small',false,`data-access-path="${esc(item.path)}"`)+btn('کپی/انتقال','access-transfer','link','small',false,`data-access-path="${esc(item.path)}" data-access-name="${esc(item.name)}"`)}${btn('حذف','access-delete','trash','small danger',false,`data-access-path="${esc(item.path)}" data-directory="${item.directory}" data-access-name="${esc(item.name)}"`)}</div></td></tr>`).join('')}</tbody></table></div>${listing.truncated?'<p class="source-note">فقط ۵۰۰ مورد نخست نمایش داده شد.</p>':''}`:listing?`<p class="error" role="alert">${esc(listing.message||'خواندن پوشه ناموفق بود.')}</p>`:'';
    return `${head('دسترسی‌ها','سایت‌ها و اعتبارنامه‌ها در هستهٔ خود 10XAgents مدیریت می‌شوند؛ رمزها در Windows Credential Manager می‌مانند.',btn('تازه‌خوانی','access-refresh','refresh','primary',access.status==='loading')+btn('سایت جدید','access-new','plus','',!!pending)+btn('مخزن اعتبارنامه','access-credentials','lock','',!!pending)+`<details class="action-menu"><summary>ابزارها و سابقه</summary><div>${btn('مسیر اتصال','access-network','link','',!!pending)}${btn('تنظیمات قدیمی','access-legacy-sites','doc','',!!pending)}${btn('انتقال تاریخچهٔ 10xAccess','access-import-history','doc','',!!pending)}${btn('همهٔ رویدادها','access-history','activity','',!!pending)}</div></details>`)}
      ${access.backend?`<p class="source-note">هستهٔ داخلی 10XAgents · نسخهٔ ${esc(access.backend.version)} · اعتبارنامه‌های مستقل ویندوز</p>`:''}
      ${access.status==='error'?`<div class="connection-alert" role="alert">${esc(access.error)}</div>`:''}
      ${access.status==='loading'?'<p class="source-note">در حال خواندن از هستهٔ دسترسی 10XAgents…</p>':''}
      ${access.status==='unread'?'<p class="source-note">فهرست سایت‌ها هنوز خوانده نشده است.</p>':''}
      ${access.status==='read'?section('سایت‌های متصل',access.sites.length,access.sites.length?`<div class="data-scroll"><table class="data-table"><thead><tr><th>سایت</th><th>انتقال فایل</th><th>cPanel</th><th>جزئیات</th></tr></thead><tbody>${rows}</tbody></table></div>`:empty('سایتی هنوز تعریف نشده است.')):''}
      ${site?section('هاب فایل‌های هاست',null,`<div class="access-detail"><div class="access-hub-head"><p><strong>${esc(site.name)}</strong> <span dir="ltr">${esc(site.domain||site.id)}</span> · ${esc(protocolLabel(site.ftp?.protocol))}</p><div class="controls-row">${btn('بررسی '+protocolLabel(site.ftp?.protocol),'access-test','refresh','small',!!pending||!site.services?.ftp,`data-service="ftp"`)}${btn('بررسی cPanel','access-test','refresh','small',!!pending||!site.services?.cpanel,`data-service="cpanel"`)}${btn('cPanel UAPI','access-cpanel','code','small',!!pending||!site.services?.cpanel)}</div></div>${test?`<p class="${test.success?'source-note':'error'}" role="status">${test.success?'اتصال برقرار شد':'اتصال ناموفق بود'} · ${esc(test.message)} · ${date(test.checkedAt)}</p>`:''}<label class="access-path-label" for="access-path">مسیر پوشهٔ انتقال</label><div class="controls-row access-path-row"><input id="access-path" class="access-path-input" dir="ltr" value="${esc(accessPath)}" placeholder="${esc(site.remotePath||'/')}" aria-label="مسیر پوشهٔ انتقال">${btn('بازکردن','access-list','folder','small',!!pending||!site.services?.ftp)}${btn('پیش‌فرض','access-default','refresh','small',!!pending||!site.services?.ftp)}</div><nav class="access-breadcrumb" aria-label="مسیر هاست"><button type="button" data-act="access-folder" data-access-path="/">ریشه</button>${breadcrumbs?'<span>/</span>'+breadcrumbs:''}</nav><div class="controls-row access-toolbar">${btn('بالا','access-up','chevron','small',!!pending||accessPath==='/')}${btn('فایل جدید','access-new-file','doc','small',!!pending)}${btn('پوشه جدید','access-mkdir','plus','small',!!pending)}${btn('آپلود','access-upload','plus','small primary',!!pending)}${btn('رویدادها','access-activity','activity','small',!!pending)}</div>${listing?`<p class="source-note">${esc(listing.message||'')} · ${date(listing.readAt)}${listing.success?' · '+n(listing.count)+' مورد':''}</p>`:''}${accessProof?`<p class="access-proof ${accessProof.success===false?'error':'source-note'}" role="status">${esc(accessProof.message||'')}${accessProofText(accessProof)?' · '+esc(accessProofText(accessProof)):''}</p>`:''}${files}</div>`) : ''}
      ${helpDetails('نوشتن و آپلود ابتدا از نسخهٔ قبلی پشتیبان می‌گیرند و سپس همان فایل را دوباره از هاست می‌خوانند؛ فقط تطابق SHA-256 به‌عنوان موفقیت نمایش داده می‌شود.','دربارهٔ انتقال')}`;
  }
  async function readApiVault() {

    apiVault.status='loading';apiVault.error='';render();
    try{
      const status=await requestAction('api_status');
      apiVault.configured=status?.configured===true;apiVault.keys=arr(status?.keys);apiVault.activeKeyId=status?.activeKeyId||null;apiVault.status='read';
      render();
    }catch(e){apiVault.status='error';apiVault.error=e.message;render();}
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

  }
  function apiVaultView() {
    const keys=apiVault.keys.map(key=>`<article class="api-key-item"><div class="api-key-label"><strong dir="auto">${esc(key.name)}</strong><small>${esc(apiProviderName(key.provider))}</small></div><span class="state-pill ${!key.configured?'error':key.active?'green':'neutral'}">${!key.configured?'در مخزن موجود نیست':key.active?'پیش‌فرض':'ذخیره‌شده'}</span><div class="controls-row api-key-actions">${btn('','api-key-rename','edit','small',!!pending,`data-key-id="${esc(key.id)}" title="ویرایش عنوان" aria-label="ویرایش عنوان ${esc(key.name)}"`)}${btn('بررسی اتصال','api-test','activity','small',!!pending||!key.configured||key.provider==='cline-cli',`data-key-id="${esc(key.id)}"`)}${key.active?'':btn('استفاده','api-key-select','check','small',!!pending||!key.configured,`data-key-id="${esc(key.id)}"`)}${btn('','api-remove','close','small danger',!!pending,`data-key-id="${esc(key.id)}" title="حذف کلید" aria-label="حذف کلید ${esc(key.name)}"`)}</div></article>`).join('');
    return `${head('مخزن API','کلیدهای سرویس در Windows Credential Manager نگه‌داری می‌شوند.',btn('افزودن کلید','api-key-new','plus','primary',!!pending))}
      ${apiVault.error?`<div class="connection-alert" role="alert">${esc(apiVault.error)}</div>`:''}
      ${section('کلیدها',apiVault.keys.length,`<div class="api-key-list">${keys||empty(apiVault.status==='loading'?'در حال خواندن کلیدها…':'هنوز کلیدی ثبت نشده است.')}</div>`,btn('تازه‌خوانی','api-refresh','refresh','small',!!pending))}`;
  }
  function showModal(title, body, footer = '', metadata = {}) {
    modal.dataset.taskId = metadata.taskId || ''; modal.dataset.digest = metadata.digest || '';
    modal.innerHTML = `<div class="modal-head"><h2 id="modal-title">${esc(title)}</h2><button type="button" data-act="close" aria-label="بستن">${ico('close')}</button></div><div class="modal-body">${body}</div>${footer ? `<div class="modal-footer">${footer}</div>` : ''}`;
    if (!modal.open) modal.showModal();modal.querySelector('input:not([type="hidden"]),textarea,.tenx-select-trigger')?.focus();
  }
  function closeModal() { modal.close(); modal.dataset.taskId = ''; modal.dataset.digest = ''; }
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
  function formData(id) {
    const form = modal.querySelector(`#${id}`); if (!form || !form.reportValidity()) return null;
    return { form, values: Object.fromEntries(new FormData(form)) };
  }
  async function formAction(action,args,onSuccess) {
    const err = modal.querySelector('#form-error'); if (err) err.textContent = '';
    try { const data = await requestAction(action,args); if (onSuccess) onSuccess(data);  }
    catch (e) { if (modal.open && modal.querySelector('#form-error')) modal.querySelector('#form-error').textContent = e.message; else { actionError=e.message; render(); } }
  }
  async function requestAction(action,args = {}) {
    if (pending) throw new Error('یک درخواست در حال انجام است.');
    const previousButtons = new Map([...modal.querySelectorAll('button')].map(el => [el,el.disabled]));
    pending = action; actionError = ''; render();
    modal.querySelectorAll('button:not([data-act="close"])').forEach(el => { el.disabled = true; });
    try {
      const response = await fetch('/api/action',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...args}),signal:AbortSignal.timeout(action.startsWith('access_')?180000:30000)});
      let result; try { result = await response.json(); } catch { throw new Error(`پاسخ API معتبر نبود (${response.status}).`); }
      if (!response.ok || result?.ok !== true) throw new Error(result?.error || `اقدام ناموفق بود (${response.status}).`);
      if (result.message) toast(result.message);
      return result.data;
    } catch (e) {
      if (e.name === 'TimeoutError' || e.name === 'AbortError' || e instanceof TypeError) throw new Error('پاسخ قطعی درخواست دریافت نشد. وضعیت را تازه بخوانید؛ درخواست را خودکار تکرار نکردیم.');
      throw e;
    } finally { pending=''; render(); previousButtons.forEach((wasDisabled,el)=>{if(modal.contains(el))el.disabled=wasDisabled;});  }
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

  function projectsView() {
    const rows = projects.map(p=>`<tr><td><strong>${esc(p.name)}</strong></td><td dir="ltr">${esc(p.path)}</td><td>${esc(p.siteId||'—')}</td><td>${btn('مشاهده و ویرایش','project-edit','edit','small',!!pending,'data-id="'+esc(p.id)+'"')}</td></tr>`).join('');
    return head('اطلاعات پروژه‌ها','هارنس این اطلاعات را از طریق MCP می‌خواند.',btn('پروژه جدید','project-new','plus','primary',!!pending)+btn('تازه‌خوانی','project-refresh','refresh'))+
      (projectError?'<p role="alert" class="error">'+esc(projectError)+'</p>':'')+
      section('پروژه‌های ثبت‌شده',projects.length,rows?`<div class="data-scroll"><table><thead><tr><th>پروژه</th><th>مسیر محلی</th><th>سایت مرتبط</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`:empty('هنوز پروژه‌ای ثبت نشده است.'));
  }
  async function readProjects() {
    try {
      const res=await fetch('/api/projects',{cache:'no-store'}), result=await res.json();
      if(!res.ok||!result.ok||!Array.isArray(result.data?.projects))throw Error('دریافت پروژه‌ها ناموفق بود.');
      projects=result.data.projects;projectError='';
    } catch(e){projectError=e.message;} render();
  }
  async function projectForm(id) {
    let p={};
    if(id){
      const res=await fetch('/api/project-context?id='+encodeURIComponent(id),{cache:'no-store'}),result=await res.json();
      if(!res.ok||!result.ok)throw Error(result.error||'پروژه پیدا نشد.');p=result.data.project;
    }
    if(access.status!=='read')await readAccessSites();
    const input=(key,label,limit,required=false,dir='auto')=>`<label class="field">${label}<input id="project-${key}" name="${key}" dir="${dir}" maxlength="${limit}" value="${esc(p[key]||'')}" ${required?'required':''}></label>`;
    const note=(key,label)=>`<label class="field wide">${label}<textarea dir="auto" name="${key}" maxlength="6000">${esc(p[key]||'')}</textarea></label>`;
    const missing=p.siteId&&!access.sites.some(site=>site.id===p.siteId);
    const options=access.sites.map(site=>`<option value="${esc(site.id)}" ${site.id===p.siteId?'selected':''}>${esc(site.name)} · ${esc(site.id)}</option>`).join('');
    showModal(id?'اطلاعات پروژه':'پروژه جدید',`<form id="project-form" class="form-grid" data-id="${esc(id||'')}">${input('name','نام پروژه',120,true)}<label class="field">سایت مرتبط<select name="siteId"><option value="">بدون پیوند</option>${missing?'<option selected value="'+esc(p.siteId)+'">'+esc(p.siteId)+' (در دسترس نیست)</option>':''}${options}</select></label><div class="wide">${input('path','مسیر محلی',2048,true,'ltr')}${btn('انتخاب پوشه','pick-folder','folder','small')}</div>${input('repository','نشانی مخزن',2048,false,'ltr')}${input('branch','شاخهٔ ثبت‌شده',200,false,'ltr')}${note('goal','هدف پروژه')}${note('criteria','معیارهای پذیرش')}${errorSlot()}</form>`,btn('انصراف','close','close')+btn('ذخیره','project-save','check','primary'));
  }
  function render() {
    const tabs=Object.entries(views).map(([key,label])=>`<a href="#${key}" ${view===key?'aria-current="page"':''}>${esc(label)}</a>`).join('');
    root.innerHTML=`<header class="topbar"><div class="brand"><img src="/app-icon.png" width="36" height="36" alt=""><b dir="ltr">10XAgents</b><span>مرکز دسترسی</span></div><nav aria-label="بخش‌های مرکز دسترسی">${tabs}</nav></header><main>${actionError?'<p class="error" role="alert">'+esc(actionError)+'</p>':''}${view==='projects'?projectsView():view==='api'?apiVaultView():accessView()}</main>`;
  }
  async function loadView(){
    view=Object.hasOwn(views,location.hash.slice(1))?location.hash.slice(1):'access';actionError='';render();
    if(view==='projects')await readProjects();else if(view==='api')await readApiVault();else await readAccessSites();
  }
  async function handleAction(action,el){
    if(action==='close'){closeModal();return;}
    if(action==='pick-folder'){await pickFolder(el.dataset.target||'project-path');return;}
    if(action==='project-refresh'){await readProjects();return;}
    if(action==='project-edit'||action==='project-new'){await projectForm(el.dataset.id);return;}
    if(action==='project-save'){const f=formData('project-form');if(!f)return;await formAction('save_project',{...f.values,id:f.form.dataset.id},()=>{closeModal();toast('اطلاعات پروژه ذخیره شد.');});await readProjects();return;}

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
    if(action==='api-key-select'){await requestAction('api_select_key',{keyId:el.dataset.keyId});await readApiVault();toast('کلید پیش‌فرض برای کارهای جدید انتخاب شد.');return;}
    if(action==='api-test'){const data=await requestAction('api_test',el.dataset.keyId?{keyId:el.dataset.keyId}:{});if(data?.connected!==true)throw new Error('اتصال سرویس تأیید نشد.');toast(data.authenticationVerified===false?'فهرست مدل‌ها دریافت شد؛ اجرای مدل هنوز بررسی نشده است.':'اتصال '+apiProviderName(data.provider)+' تأیید شد.');return;}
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

  }
  document.addEventListener('click',event=>{const el=event.target.closest('[data-act]');if(!el||el.disabled)return;
    handleAction(el.dataset.act,el).catch(e=>{const box=modal.open&&modal.querySelector('#form-error');if(box)box.textContent=e.message;else{actionError=e.message;render();}});
  });
  document.addEventListener('input',event=>{if(event.target.id==='access-path')accessPath=event.target.value;});
  document.addEventListener('change',event=>{if(event.target.id==='api-provider')updateApiProvider();});
  document.addEventListener('submit',event=>{if(event.target.closest('dialog'))event.preventDefault();});
  window.addEventListener('hashchange',loadView);
  loadView();
})();
