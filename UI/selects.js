// One DOM-based single-select control for the WebView host and the browser.
// Native selects remain the form/data contract; their OS popup is never opened.
(() => {
  'use strict';
  let current=null,sequence=0,typeahead='',typeTimer;
  const controls=new WeakMap();
  const enabled=select=>[...select.options].map((option,index)=>({option,index})).filter(({option})=>!option.disabled&&!option.parentElement?.disabled);
  function close(focus=false){
    if(!current)return;const old=current;current=null;old.button.setAttribute('aria-expanded','false');old.button.removeAttribute('aria-activedescendant');
    old.popup.remove();if(focus&&old.button.isConnected)old.button.focus();
  }
  function position(){
    if(!current)return;const {select,button,popup}=current;if(!button.isConnected||select.disabled){close();return;}
    const rect=button.getBoundingClientRect(),viewport=window.visualViewport;
    const left=viewport?.offsetLeft||0,top=viewport?.offsetTop||0,width=viewport?.width||innerWidth,height=viewport?.height||innerHeight;
    if(rect.bottom<top||rect.top>top+height||!rect.width){close();return;}
    const margin=8,gap=5,w=Math.min(Math.max(rect.width,240),width-margin*2),below=top+height-rect.bottom-gap-margin,above=rect.top-top-gap-margin;
    const up=below<Math.min(240,popup.scrollHeight)&&above>below,maxHeight=Math.max(44,Math.min(340,up?above:below));
    popup.style.width=w+'px';popup.style.maxHeight=maxHeight+'px';
    const rtl=getComputedStyle(button).direction==='rtl';
    popup.style.left=Math.max(left+margin,Math.min(rtl?rect.right-w:rect.left,left+width-w-margin))+'px';
    popup.style.top=(up?Math.max(top+margin,rect.top-gap-Math.min(maxHeight,popup.scrollHeight)):rect.bottom+gap)+'px';
  }
  function highlight(index,scroll=true){
    if(!current)return;const item=current.popup.querySelector(`[data-option-index="${index}"]`);if(!item||item.getAttribute('aria-disabled')==='true')return;
    current.active=index;current.popup.querySelectorAll('[role="option"]').forEach(row=>row.classList.toggle('highlighted',row===item));
    current.button.setAttribute('aria-activedescendant',item.id);if(scroll)item.scrollIntoView({block:'nearest'});
  }
  function choose(index){
    if(!current)return;const {select}=current,option=select.options[index],id=select.id;
    if(!option||option.disabled||option.parentElement?.disabled)return;
    const changed=select.selectedIndex!==index;select.selectedIndex=index;close();sync(select);
    if(changed){select.dispatchEvent(new Event('input',{bubbles:true}));select.dispatchEvent(new Event('change',{bubbles:true}));}
    const next=id?document.getElementById(id):select;controls.get(next)?.button.focus();
  }
  function open(select,{activeValue,scrollTop}={}){
    const control=controls.get(select);if(!control||select.disabled)return;close();sync(select);
    const popup=document.createElement('div');popup.className='tenx-select-popup';popup.id=control.popupId;popup.role='listbox';popup.setAttribute('aria-label',control.label);popup.setAttribute('popover','manual');
    let previousGroup=null;
    [...select.options].forEach((option,index)=>{
      const group=option.parentElement?.tagName==='OPTGROUP'?option.parentElement:null;
      if(group&&group!==previousGroup){const heading=document.createElement('div');heading.className='tenx-select-group';heading.textContent=group.label;popup.append(heading);}previousGroup=group;
      const row=document.createElement('div');row.role='option';row.id=control.popupId+'-'+index;row.dataset.optionIndex=index;row.setAttribute('aria-selected',String(option.selected));row.setAttribute('aria-disabled',String(option.disabled||group?.disabled||false));row.dir='auto';row.textContent=option.textContent;popup.append(row);
    });
    (select.closest('dialog[open]')||document.body).append(popup);
    if(typeof popup.showPopover==='function')popup.showPopover();
    current={select,button:control.button,popup,active:select.selectedIndex};control.button.setAttribute('aria-expanded','true');
    position();const candidate=activeValue===undefined?-1:[...select.options].findIndex(option=>option.value===activeValue);
    const index=candidate>=0?candidate:enabled(select).some(item=>item.index===select.selectedIndex)?select.selectedIndex:enabled(select)[0]?.index;
    if(index!==undefined)highlight(index,scrollTop===undefined);if(scrollTop!==undefined)popup.scrollTop=scrollTop;
    popup.addEventListener('pointerdown',event=>{event.preventDefault();const row=event.target.closest('[data-option-index]');if(row)choose(Number(row.dataset.optionIndex));});
    popup.addEventListener('pointermove',event=>{const row=event.target.closest('[data-option-index]');if(row)highlight(Number(row.dataset.optionIndex),false);});
  }
  function sync(select){const control=controls.get(select);if(!control)return;const selected=select.selectedOptions[0];control.value.textContent=selected?.textContent||'انتخاب کنید';control.button.title=selected?.textContent||control.label;control.button.disabled=select.disabled;control.button.setAttribute('aria-required',String(select.required));control.button.setAttribute('aria-invalid',String(!select.validity.valid));control.wrapper.dir=getComputedStyle(select).direction;}
  function upgrade(select){
    if(select.hidden||select.multiple)return;
    if(controls.has(select)){sync(select);return;}
    if(!select.id)select.id='tenx-select-'+(++sequence);
    const label=[...select.labels||[]].map(label=>label.textContent.trim()).join(' ')||select.getAttribute('aria-label')||'انتخاب گزینه';
    const wrapper=document.createElement('span');wrapper.className='tenx-select';select.before(wrapper);wrapper.append(select);
    const button=document.createElement('button');button.type='button';button.className='tenx-select-trigger';button.id=select.id+'-trigger';button.role='combobox';button.setAttribute('aria-label',label);button.setAttribute('aria-haspopup','listbox');button.setAttribute('aria-expanded','false');
    const popupId='tenx-select-list-'+(++sequence);button.setAttribute('aria-controls',popupId);
    const value=document.createElement('span');value.className='tenx-select-value';value.dir='auto';button.append(value);
    const arrow=document.createElement('span');arrow.className='tenx-select-arrow';arrow.textContent='⌄';arrow.setAttribute('aria-hidden','true');button.append(arrow);wrapper.append(button);
    controls.set(select,{wrapper,button,value,popupId,label});select.classList.add('tenx-native-select');select.tabIndex=-1;select.setAttribute('aria-hidden','true');
    select.addEventListener('change',()=>sync(select));
    select.addEventListener('invalid',event=>{event.preventDefault();sync(select);button.focus();});
    button.addEventListener('click',()=>current?.select===select?close(true):open(select));
    button.addEventListener('keydown',event=>{
      const items=enabled(select);if(!items.length)return;
      const isOpen=current?.select===select,key=event.key;
      if(['ArrowDown','ArrowUp','Home','End','PageDown','PageUp'].includes(key)){
        event.preventDefault();if(!isOpen)open(select);const at=items.findIndex(item=>item.index===current.active),delta=key==='ArrowUp'?-1:key==='PageDown'?10:key==='PageUp'?-10:1;
        const next=key==='Home'?0:key==='End'?items.length-1:Math.max(0,Math.min(items.length-1,at+delta));highlight(items[next].index);return;
      }
      if(key==='Enter'||key===' '){event.preventDefault();if(isOpen)choose(current.active);else open(select);return;}
      if(key==='Escape'&&isOpen){event.preventDefault();event.stopPropagation();close(true);return;}
      if(key==='Tab'){close();return;}
      if(key.length===1&&!event.ctrlKey&&!event.metaKey&&!event.altKey){event.preventDefault();clearTimeout(typeTimer);typeahead+=key.toLocaleLowerCase();typeTimer=setTimeout(()=>{typeahead='';},700);if(!isOpen)open(select);const match=items.find(({option})=>option.textContent.trim().toLocaleLowerCase().startsWith(typeahead));if(match)highlight(match.index);}
    });sync(select);
  }
  function capture(scope){
    if(!current||!scope.contains(current.select))return null;
    const state={id:current.select.id,activeValue:current.select.options[current.active]?.value,scrollTop:current.popup.scrollTop,focused:document.activeElement===current.button};close();return state;
  }
  function refresh(scope=document,state=null){
    scope.querySelectorAll('select').forEach(upgrade);
    if(current&&scope.contains(current.select)){const select=current.select,saved={activeValue:select.options[current.active]?.value,scrollTop:current.popup.scrollTop};open(select,saved);}
    if(state){const select=document.getElementById(state.id);if(select&&scope.contains(select)&&controls.has(select)){open(select,state);if(state.focused)controls.get(select).button.focus();}}
  }
  document.addEventListener('pointerdown',event=>{if(current&&!current.button.contains(event.target)&&!current.popup.contains(event.target))close();},true);
  document.addEventListener('click',event=>{const label=event.target.closest('label[for]');if(!label)return;const control=controls.get(document.getElementById(label.htmlFor));if(control){event.preventDefault();control.button.focus();}});
  document.addEventListener('scroll',event=>{if(current&&!current.popup.contains(event.target))position();},true);
  window.addEventListener('resize',position);window.visualViewport?.addEventListener('resize',position);window.visualViewport?.addEventListener('scroll',position);
  document.addEventListener('cancel',event=>{if(current){event.preventDefault();close(true);}},true);
  new MutationObserver(records=>{for(const mutation of records){if(mutation.type==='attributes'&&mutation.target.tagName==='SELECT')sync(mutation.target);}}).observe(document.documentElement,{subtree:true,attributes:true,attributeFilter:['disabled','required']});
  window.TenXSelects={refresh,capture,close};
})();
