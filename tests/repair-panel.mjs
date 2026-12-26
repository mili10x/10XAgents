import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
const load=file=>fs.readFileSync(new URL('../UI/'+file+'.js',import.meta.url),'utf8');
test('feed distinguishes zero history, failed reads and background refresh while typing',async()=>{
  let fail=false,readCount=0,timer,editing=false;
  const context={window:{},location:{hash:'#activity'},Intl,Date,AbortSignal,document:{
    querySelector:()=>null,activeElement:{matches:()=>editing}},
    setInterval:(f,ms)=>{assert.equal(ms,15000);timer=f;return 1;},
    fetch:async()=>{readCount++;if(fail)throw Error('offline');return {ok:true,json:async()=>({ok:true,data:{success:true,total:0,summary:{count:0,failed:0},logs:[]}})}}};
  vm.runInNewContext(load('activity'),context);
  const feed=context.window.AccessActivity.create({esc:String,icon:()=>'',button:()=>'',render:()=>{}});
  await feed.load();
  const html=feed.view();
  assert.match(html,/هیچ رویدادی/);
  assert.doesNotMatch(html,/۱۰۰٪|100%|Ready|آماده و متصل/);
  editing=true;await timer();assert.equal(readCount,1);
  editing=false;fail=true;await timer();
  assert.match(feed.view(),/offline/);
  assert.doesNotMatch(feed.view(),/هیچ رویدادی|۱۰۰٪|آماده و متصل/);
});
test('review transfer is scoped to the selected site and a separate native decision',async()=>{
  const calls=[];let active=true,observedSha256='a'.repeat(64);
  const root={contains:()=>false,querySelectorAll:()=>[]},modal={dataset:{},showModal(){this.open=true},close(){this.open=false},
    querySelectorAll:()=>[],querySelector:id=>id==='#resolve-transfer'?{reportValidity:()=>true}:null,contains:()=>true};
  const window={AccessUi:{icon:()=>'',decorate:()=>{}},AccessActivity:{create:()=>({view:()=>'',load:async()=>{}})},addEventListener(){}};
  const context={window,document:{getElementById:id=>id==='app'?root:id==='modal'?modal:{classList:{add(){},remove(){}}},addEventListener(){}},
    location:{hash:'#access'},AbortSignal,FormData:class { *[Symbol.iterator](){yield ['reason','reviewed fixture'];}},clearTimeout(){},setTimeout(){},
    fetch:async(url,opts)=>{
      let data={sites:[{id:'ONE',name:'fixture',services:{}}]};
      if(opts.body){
        const call=JSON.parse(opts.body);calls.push(call);
        data={siteId:'ONE',success:true,released:false,message:'native declined',pending:{siteId:'ONE',remotePath:'a<svg>',operationId:'operation',lockId:'exact-lock',active,observedSha256}};
      }
      return {ok:true,json:async()=>({ok:true,data})};
    }};
  vm.runInNewContext(load('app').replace('  loadView();','  window.init=loadView;window.action=handleAction;'),context);
  await window.init();
  await window.action('access-pending',{});
  assert.match(modal.innerHTML,/انتقال فعال/);
  assert.doesNotMatch(modal.innerHTML,/<svg>/);
  await window.action('access-resolve',{});assert.equal(calls.length,1);
  active=false;await window.action('access-pending',{});
  assert.match(modal.innerHTML,/دلیل رفع قفل/);
  await assert.rejects(window.action('access-resolve',{}),/native declined/);
  assert.equal(calls.at(-1).lockId,'exact-lock');
  assert.equal(calls.at(-1).expectedObservedSha256,'a'.repeat(64));
  assert.equal(calls.at(-1).siteId,'ONE');
  assert.equal(modal.open,true);
  await window.action('access-resolve',{});assert.equal(calls.length,3);
  for(const state of ['directory','absent',null,'bad']){
    observedSha256=state;
    await window.action('access-pending',{});
    assert.equal(modal.innerHTML.includes('دلیل رفع قفل'),state==='directory'||state==='absent');
  }
});
