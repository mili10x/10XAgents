'use strict';
(() => {
  const size=18, zone='Asia/Tehran';
  const day=new Intl.DateTimeFormat('fa-IR',{timeZone:zone,year:'numeric',month:'long',day:'numeric',weekday:'long'});
  const hour=new Intl.DateTimeFormat('fa-IR',{timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const types={success:['CircleCheck','موفق'],error:['CircleAlert','خطا'],warn:['TriangleAlert','هشدار'],info:['CircleDot','اطلاع']};
  const number=new Intl.NumberFormat('fa-IR',{maximumFractionDigits:1});
  const duration=ms=>Number.isFinite(ms)?ms<1000?number.format(ms)+' میلی‌ثانیه':number.format(ms/1000)+' ثانیه':'—';
  function bytes(value){
    if(!Number.isFinite(value))return '—';
    const units=['بایت','KiB','MiB','GiB'];
    const power=Math.min(3,Math.floor(Math.log(Math.max(1,value))/Math.log(1024)));
    return number.format(value/(1024**power))+' '+units[power];
  }
  function create({esc,icon,button,render,getSystemInfo}){
    let logs=[],offset=0,total=0,ready=false,error='',loading=false,attention=false,summary=null;
    const defaultInfo={backendStatus:'آماده و متصل',networkAdapter:'مسیر مستقیم فیزیکی',sitesCount:null,mcpHealth:'آماده (Ready)'};
    let refreshTimer=null;
    async function read(next=0,nextAttention=attention){
      if(loading)return;loading=true;error='';render();
      try{
        const response=await fetch('/api/action',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',signal:AbortSignal.timeout(20000),body:JSON.stringify({action:'access_history',timeline:true,attention:nextAttention,offset:next,limit:size})});
        const result=await response.json();if(!response.ok||!result.ok||!result.data?.success||!Array.isArray(result.data.logs))throw Error(result.error||'خواندن رویدادها ناموفق بود.');
        logs=result.data.logs;offset=next;total=result.data.total;ready=true;attention=nextAttention;summary=result.data.summary;
      }catch(e){error=e.message;}finally{loading=false;render();}
    }
    function startAutoRefresh(){
      if(typeof setInterval==='undefined'||typeof document==='undefined'||refreshTimer)return;
      refreshTimer=setInterval(async()=>{
        if(!loading&&ready&&!document.hidden){
          try{
            const res=await fetch('/api/action',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',signal:AbortSignal.timeout(10000),body:JSON.stringify({action:'access_history',timeline:true,attention,offset,limit:size})});
            const r=await res.json();
            if(r.ok&&r.data?.success&&Array.isArray(r.data.logs)){
              logs=r.data.logs;total=r.data.total;summary=r.data.summary;render();
            }
          }catch{}
        }
      },15000);
    }
    function metric(tip,value){return `<span class="trace-metric" aria-label="${esc(tip+'، '+value)}" data-tip="${esc(tip)}"><bdi>${esc(value)}</bdi></span>`;}
    function details(request){
      const pair=(label,value)=>`<div><dt>${esc(label)}</dt><dd dir="auto">${esc(value??'—')}</dd></div>`;
      const origin=request.harness || (request.source==='MCP'?'MCP':'دسترسی محلی');
      const context=pair('کارخواه',origin)+(request.actor?pair('عامل اعلام‌شده',request.actor):'')+(request.resource?pair('منبع',request.resource):'');
      const attempts=request.attempts.map((a,i)=>{
        const measured=Number.isFinite(a.remoteMs);
        const split=pair('زمان کل',duration(a.durationMs))+pair('انتظار عملیات هاست',duration(a.remoteMs))+(measured?pair('سایر مراحل',duration(Math.max(0,a.durationMs-a.remoteMs))):'');
        const traffic=pair('دریافت محتوای هاست',bytes(a.received))+pair('ارسال محتوای هاست',bytes(a.sent));
        const rpc=a.rpcIn==null && a.rpcOut==null?'':pair('درخواست MCP',bytes(a.rpcIn))+pair('پاسخ MCP',bytes(a.rpcOut));
        const title=request.attempts.length>1?`<h3>تلاش ${number.format(i+1)} · ${esc(types[a.type]?.[1]||'—')} · ${esc(hour.format(new Date(a.at)))}</h3>`:'';
        return title+`<dl class="trace-grid">${split}${traffic}${rpc}</dl>`;
      }).join('');
      return `<dl class="trace-grid">${context}</dl>${request.ratio?`<p class="trace-slow">${number.format(request.ratio)} برابر زمان معمول درخواست‌های مشابه</p>`:''}${attempts}`;
    }
    function telemetryDashboard(){
      const systemInfo=Object.assign({},defaultInfo,typeof getSystemInfo==='function'?getSystemInfo():{});
      const count=summary?.count||(ready?total:0);
      const failed=summary?.failed||0;
      const successCount=Math.max(0,count-failed);
      const successRate=count>0?(((successCount/count)*100).toFixed(1)):'۱۰۰';
      const sentBytes=summary?.sent||0;
      const recvBytes=summary?.received||0;
      const progressPct=count>0?Math.min(100,Math.max(5,(successCount/count)*100)):100;
      const sitesDisplay=systemInfo.sitesCount!=null?`${number.format(systemInfo.sitesCount)} سایت`:'—';
      return `<section class="telemetry-dashboard" aria-label="داشبورد تله‌متری زنده">
        <div class="telemetry-header">
          <div class="telemetry-title-group">
            <span class="live-pulse" data-tip="سیستم تله‌متری فعال است"></span>
            <h2 class="telemetry-title">داشبورد زنده و پایش سیستم</h2>
          </div>
          <span class="telemetry-badge">10X OS · Active</span>
        </div>
        <div class="telemetry-grid">
          <div class="telemetry-card health-card">
            <div class="card-head">
              <span class="card-icon">${icon('Activity')}</span>
              <h3>سلامت و اتصال سیستم</h3>
            </div>
            <div class="metric-row"><span class="metric-label">وضعیت هسته:</span><span class="metric-val status-good">${esc(systemInfo.backendStatus)}</span></div>
            <div class="metric-row"><span class="metric-label">مسیر شبکه مستقیم:</span><span class="metric-val" dir="ltr">${esc(systemInfo.networkAdapter)}</span></div>
            <div class="metric-row"><span class="metric-label">سایت‌های فعال:</span><span class="metric-val highlight">${esc(sitesDisplay)}</span></div>
            <div class="metric-row"><span class="metric-label">سرور لانچر MCP:</span><span class="metric-val status-good">${esc(systemInfo.mcpHealth)}</span></div>
          </div>
          <div class="telemetry-card task-card">
            <div class="card-head">
              <span class="card-icon">${icon('ListFilter')}</span>
              <h3>پایش تسک‌ها و درخواست‌ها</h3>
            </div>
            <div class="task-summary-numbers">
              <div class="stat-cell"><span class="stat-num">${number.format(count)}</span><span class="stat-label">کل درخواست‌ها</span></div>
              <div class="stat-cell"><span class="stat-num status-good">${number.format(successRate)}٪</span><span class="stat-label">نرخ موفقیت</span></div>
              <div class="stat-cell"><span class="stat-num ${failed>0?'status-danger':'status-muted'}">${number.format(failed)}</span><span class="stat-label">خطا / توجه</span></div>
            </div>
            <div class="progress-bar-container" data-tip="نسبت پایداری: ${number.format(successRate)}٪">
              <div class="progress-bar" style="width: ${progressPct}%;"></div>
            </div>
          </div>
          <div class="telemetry-card transfer-card">
            <div class="card-head">
              <span class="card-icon">${icon('Globe2')}</span>
              <h3>انتقال داده‌ها (FTP / SFTP / cPanel)</h3>
            </div>
            <div class="transfer-metrics-grid">
              <div class="transfer-metric-box upload">
                <div class="transfer-icon-badge">↑</div>
                <div class="transfer-details">
                  <span class="transfer-label">مجموع محتوای ارسالی (Upload)</span>
                  <span class="transfer-value" dir="ltr">${bytes(sentBytes)}</span>
                </div>
              </div>
              <div class="transfer-metric-box download">
                <div class="transfer-icon-badge">↓</div>
                <div class="transfer-details">
                  <span class="transfer-label">مجموع محتوای دریافتی (Download)</span>
                  <span class="transfer-value" dir="ltr">${bytes(recvBytes)}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>`;
    }
    function view(){
      startAutoRefresh();
      const actions=button('نیاز به توجه','feed-attention','ListFilter',attention?'attention-on':'',loading,`aria-pressed="${attention}"`)+button('تازه‌خوانی رویدادها','feed-refresh','refresh','',loading);
      let last='',body='';
      const groups=[];
      for(const event of logs){
        const previous=groups.at(-1),previousTime=previous?.items.at(-1)?.at;
        const gap=Date.parse(previousTime)-Date.parse(event.at);
        if(previous && !event.request && !previous.event.request && previous.event.siteId===event.siteId && previous.event.type===event.type && previous.event.message===event.message &&
          gap>=0 && gap<=90000 && day.format(new Date(previousTime))===day.format(new Date(event.at))){
          previous.items.push(event);
        }else groups.push({event,items:[event]});
      }
      for(const {event,items} of groups){
        const at=new Date(event.at),valid=Number.isFinite(at.getTime()),group=valid?day.format(at):'زمان نامشخص';
        if(last!==group){if(last)body+='</div></section>';body+=`<section class="day"><h2>${esc(group)}</h2><div class="day-events">`;last=group;}
        const type=Object.hasOwn(types,event.type)?event.type:'info',[glyph,label]=types[type];
        if(event.request){
          const r=event.request,marks=[event.siteId?esc(event.siteId):'',metric(r.attempts.length>1?'مجموع زمان تلاش‌ها':'زمان کل درخواست',duration(r.durationMs))];
          if(r.received!=null)marks.push(metric('محتوای دریافت‌شده از هاست','↓ '+bytes(r.received)));
          if(r.sent!=null && (r.sent>0 || r.received==null))marks.push(metric('محتوای ارسال‌شده به هاست','↑ '+bytes(r.sent)));
          if(r.attempts.length>1)marks.push(metric('تعداد تلاش‌ها','×'+number.format(r.attempts.length)));
          const attentionMark=r.ratio?metric('کندتر از درخواست‌های مشابه','◷ ×'+number.format(r.ratio)):'';
          body+=`<details class="event-row ${type} trace-row" data-event="${esc(event.id)}"><summary><span class="event-symbol" data-tip="${label}" aria-label="${label}">${icon(glyph)}</span><div class="event-main"><strong>${esc(event.message)} ${attentionMark}</strong><small class="trace-strip">${marks.filter(Boolean).join('<i>·</i>')}</small></div><time>${valid?hour.format(at):'—'}</time><span class="disclosure">${icon('ChevronDown')}</span></summary><div class="event-full">${details(r)}</div></details>`;
          continue;
        }
        body+=`<details class="event-row ${type}" data-event="${esc(event.id)}"><summary><span class="event-symbol" data-tip="${label}" aria-label="${label}">${icon(glyph)}</span><div class="event-main"><strong dir="auto">${esc(event.message)}</strong>${event.siteId?`<small dir="auto">${esc(event.siteId)}</small>`:''}</div><time datetime="${esc(event.at)}">${items.length>1?`<span class="repeat" data-tip="تعداد رویدادهای پیاپی">×${items.length.toLocaleString('fa-IR')}</span>`:''}${valid?hour.format(at):'—'}</time><span class="disclosure">${icon('ChevronDown')}</span></summary><div class="event-full"><p dir="auto">${esc(event.message)}</p><span>${esc(label)} · ${valid?esc(day.format(at)+'، '+hour.format(at)):'—'}</span>${items.length>1?`<ol class="repeat-times">${items.map(item=>`<li>${new Date(item.at).toLocaleTimeString('fa-IR',{timeZone:zone})}</li>`).join('')}</ol>`:''}</div></details>`;
      }
      if(last)body+='</div></section>';
      const empty=loading&&!ready?'در حال خواندن رویدادها…':!logs.length&&ready?(attention?'رویدادی نیاز به توجه ندارد.':'هیچ رویدادی ثبت نشده است.'):'';
      const pager=offset||total>size?`<div class="feed-pages">${button('رویدادهای جدیدتر','feed-newer','ChevronRight','',loading||!offset)}<span dir="ltr">${(1+Math.floor(offset/size)).toLocaleString('fa-IR')} / ${Math.ceil(total/size).toLocaleString('fa-IR')}</span>${button('رویدادهای قدیمی‌تر','feed-older','ChevronLeft','',loading||offset+size>=total)}</div>`:'';
      const today=summary?.count?`<div class="trace-today"><span>امروز</span>${metric('درخواست‌های ناموفق امروز',number.format(summary.failed)+' ناموفق')}${summary.received!=null?metric('مجموع محتوای اندازه‌گیری‌شدهٔ دریافتی امروز','↓ '+bytes(summary.received)):''}${summary.sent!=null?metric('مجموع محتوای اندازه‌گیری‌شدهٔ ارسالی امروز','↑ '+bytes(summary.sent)):''}</div>`:'';
      return `<div class="page-tools"><h1 class="sr-only">رویدادهای دسترسی</h1><div class="screen-mark" data-tip="رویدادهای دسترسی" tabindex="0" aria-label="رویدادهای دسترسی">${icon('History')}</div><div class="controls-row">${actions}</div></div>${telemetryDashboard()}${today}${error?`<p class="error" role="alert">${esc(error)}</p>`:''}${empty?`<p role="status">${empty}</p>`:''}${body}${pager}`;
    }
    return {view,load:()=>ready||loading?Promise.resolve():read(),action:which=>which==='feed-attention'?read(0,!attention):read(which==='feed-older'?offset+size:which==='feed-newer'?Math.max(0,offset-size):0)};
  }
  window.AccessActivity={create};
})();
