'use strict';
(() => {
  const aliases={trash:'Trash2',grid:'Layers',folder:'FolderOpen',doc:'FileText',edit:'SquarePen',plus:'Plus',check:'Check',close:'X',lock:'KeyRound',activity:'Activity',refresh:'RefreshCw',chevron:'ChevronLeft',link:'Link2',code:'SquareCode',circle:'CircleDot',settings:'SlidersHorizontal',more:'Ellipsis',clock:'Clock3'};
  function icon(name){
    const id=aliases[name]||name;
    return `<svg class="ico" aria-hidden="true" focusable="false" viewBox="0 0 24 24"><use href="/icons.svg#${id}"></use></svg>`;
  }
  const fields=[
    [/رمز|توکن|کلید خصوصی|passphrase|secret|password/i,'LockKeyhole'],[/کاربر|username|user/i,'UserRound'],
    [/پورت|port/i,'Plug'],[/شاخه|branch/i,'GitBranch'],[/شناسه|شناسه|hash|id$/i,'Hash'],
    [/سایت|دامنه|نشانی|url|domain/i,'Globe2'],[/مسیر|پوشه|path|local/i,'FolderOpen'],
    [/هدف|goal/i,'Target'],[/معیار|criteria/i,'ListChecks'],[/مخزن|repository/i,'GitFork'],
    [/شبکه|کارت|adapter/i,'Network'],[/دیتابیس|پایگاه|database/i,'Database'],
    [/پروتکل|سرویس|نوع|kind|protocol/i,'SlidersHorizontal'],[/زمان|تاریخ/i,'Clock3'],[/ftp|انتقال فایل/i,'HardDrive'],[/ssh/i,'Terminal'],[/cpanel/i,'PanelTop'],[/ویرایش|عملیات|جزئیات/i,'Settings2']
  ];
  const fieldIcon=text=>fields.find(([pattern])=>pattern.test(text))?.[1]||'Tag';
  function iconText(el,label,name,focusable=false){
    if(!label)return;
    el.replaceChildren();
    el.insertAdjacentHTML('beforeend',icon(name));
    const sr=document.createElement('span');sr.className='sr-only';sr.textContent=label;el.append(sr);
    el.dataset.tip=label;
    if(focusable)el.tabIndex=0;
  }
  function decorate(scope){
    for(const el of scope.querySelectorAll('th,.action-menu>summary,.state-pill')){
      const label=el.textContent.trim();if(!label||el.dataset.tip)continue;
      let name=fieldIcon(label);
      if(el.matches('summary'))name='Ellipsis';
      if(el.matches('.state-pill'))name=el.classList.contains('green')?'BadgeCheck':el.classList.contains('amber')||el.classList.contains('error')?'ShieldAlert':'CircleDot';
      iconText(el,label,name,el.matches('th,.state-pill'));
    }
    for(const label of scope.querySelectorAll('.field label,label.field')){
      const own=[...label.childNodes].filter(n=>n.nodeType===Node.TEXT_NODE&&n.textContent.trim());
      if(!own.length||label.dataset.tip)continue;
      const title=own.map(n=>n.textContent.trim()).join(' ');
      const input=label.control||label.querySelector('input,select,textarea')||label.parentElement.querySelector('input,select,textarea');
      if(!input && !label.id)continue;
      const glyph=document.createElement('span');glyph.className='field-glyph';glyph.innerHTML=icon(fieldIcon(title+' '+(input?.name||'')));
      label.prepend(glyph);label.dataset.tip=title;
      for(const text of own){const sr=document.createElement('span');sr.className='sr-only';sr.textContent=text.textContent;text.replaceWith(sr);}
      if(input){input.setAttribute('aria-label',title);input.dataset.tip=title;}
    }
    for(const item of scope.querySelectorAll('.modal-head button:not([data-tip])'))item.dataset.tip=item.getAttribute('aria-label')||'بستن';
  }
  let target=null,timer=null,stop=null,tooltip=null;
  function hide(){
    clearTimeout(timer);stop?.();stop=null;
    if(tooltip){if(target?.getAttribute('aria-describedby')===tooltip.id)target.removeAttribute('aria-describedby');tooltip.remove();}
    tooltip=null;target=null;
  }
  function plan(el,delay){
    if(!el||el===target)return;
    hide();target=el;
    timer=setTimeout(()=>{
      if(!el.isConnected||el!==target)return hide();
      const tip=document.createElement('div');tip.className='control-tooltip';tip.id='control-tooltip';tip.setAttribute('role','tooltip');
      tip.dir='auto';tip.textContent=el.dataset.tip;
      (el.closest('dialog[open]')||document.body).append(tip);tooltip=tip;
      if(!el.hasAttribute('aria-describedby'))el.setAttribute('aria-describedby',tip.id);
      const {computePosition,flip,shift,offset,autoUpdate}=window.FloatingUIDOM;
      const update=async()=>{const p=await computePosition(el,tip,{strategy:'fixed',placement:el.closest('.rail')?'left':'top',middleware:[offset(9),flip(),shift({padding:8})]});
        if(tip===tooltip)Object.assign(tip.style,{left:p.x+'px',top:p.y+'px',visibility:'visible'});};
      stop=autoUpdate(el,tip,update);
    },delay);
  }
  for(const [event,delay] of [['pointerover',220],['focusin',0]])document.addEventListener(event,e=>plan(e.target.closest?.('[data-tip]'),delay));
  for(const event of ['focusout','pointerout'])document.addEventListener(event,e=>{if(target&&target.contains(e.target)&&!target.contains(e.relatedTarget))hide();});
  document.addEventListener('pointerdown',hide,true);document.addEventListener('keydown',e=>{if(e.key==='Escape')hide();});
  window.AccessUi={icon,decorate,hide};
})();
