'use strict';
(() => {
  const size=18, zone='Asia/Tehran';
  const day=new Intl.DateTimeFormat('fa-IR',{timeZone:zone,year:'numeric',month:'long',day:'numeric',weekday:'long'});
  const hour=new Intl.DateTimeFormat('fa-IR',{timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const types={success:['CircleCheck','موفق'],error:['CircleAlert','خطا'],warn:['TriangleAlert','هشدار'],info:['CircleDot','اطلاع']};
  function create({esc,icon,button,render}){
    let logs=[],offset=0,total=0,ready=false,error='',loading=false;
    async function read(next=0){
      if(loading)return;loading=true;error='';render();
      try{
        const response=await fetch('/api/action',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',signal:AbortSignal.timeout(20000),body:JSON.stringify({action:'access_history',offset:next,limit:size})});
        const result=await response.json();if(!response.ok||!result.ok||!result.data?.success||!Array.isArray(result.data.logs))throw Error(result.error||'خواندن رویدادها ناموفق بود.');
        logs=result.data.logs;offset=next;total=result.data.total;ready=true;
      }catch(e){error=e.message;}finally{loading=false;render();}
    }
    function view(){
      const actions=button('تازه‌خوانی رویدادها','feed-refresh','refresh','',loading);
      let last='',body='';
      const groups=[];
      for(const event of logs){
        const previous=groups.at(-1),previousTime=previous?.items.at(-1)?.at;
        const gap=Date.parse(previousTime)-Date.parse(event.at);
        if(previous && previous.event.siteId===event.siteId && previous.event.type===event.type && previous.event.message===event.message &&
          gap>=0 && gap<=90000 && day.format(new Date(previousTime))===day.format(new Date(event.at))){
          previous.items.push(event);
        }else groups.push({event,items:[event]});
      }
      for(const {event,items} of groups){
        const at=new Date(event.at),valid=Number.isFinite(at.getTime()),group=valid?day.format(at):'زمان نامشخص';
        if(last!==group){if(last)body+='</div></section>';body+=`<section class="day"><h2>${esc(group)}</h2><div class="day-events">`;last=group;}
        const type=Object.hasOwn(types,event.type)?event.type:'info',[glyph,label]=types[type];
        body+=`<details class="event-row ${type}" data-event="${esc(event.id)}"><summary><span class="event-symbol" data-tip="${label}" aria-label="${label}">${icon(glyph)}</span><div class="event-main"><strong dir="auto">${esc(event.message)}</strong>${event.siteId?`<small dir="auto">${esc(event.siteId)}</small>`:''}</div><time datetime="${esc(event.at)}">${items.length>1?`<span class="repeat" data-tip="تعداد رویدادهای پیاپی">×${items.length.toLocaleString('fa-IR')}</span>`:''}${valid?hour.format(at):'—'}</time><span class="disclosure">${icon('ChevronDown')}</span></summary><div class="event-full"><p dir="auto">${esc(event.message)}</p><span>${esc(label)} · ${valid?esc(day.format(at)+'، '+hour.format(at)):'—'}</span>${items.length>1?`<ol class="repeat-times">${items.map(item=>`<li>${new Date(item.at).toLocaleTimeString('fa-IR',{timeZone:zone})}</li>`).join('')}</ol>`:''}</div></details>`;
      }
      if(last)body+='</div></section>';
      const empty=loading&&!ready?'در حال خواندن رویدادها…':!logs.length&&ready?'هیچ رویدادی ثبت نشده است.':'';
      const pager=offset||total>size?`<div class="feed-pages">${button('رویدادهای جدیدتر','feed-newer','ChevronRight','',loading||!offset)}<span dir="ltr">${(1+Math.floor(offset/size)).toLocaleString('fa-IR')} / ${Math.ceil(total/size).toLocaleString('fa-IR')}</span>${button('رویدادهای قدیمی‌تر','feed-older','ChevronLeft','',loading||offset+size>=total)}</div>`:'';
      return `<div class="page-tools"><h1 class="sr-only">رویدادهای دسترسی</h1><div class="screen-mark" data-tip="رویدادهای دسترسی" tabindex="0" aria-label="رویدادهای دسترسی">${icon('History')}</div>${actions}</div>${error?`<p class="error" role="alert">${esc(error)}</p>`:''}${empty?`<p role="status">${empty}</p>`:''}${body}${pager}`;
    }
    return {view,load:()=>ready||loading?Promise.resolve():read(),action:which=>read(which==='feed-older'?offset+size:which==='feed-newer'?Math.max(0,offset-size):0)};
  }
  window.AccessActivity={create};
})();
