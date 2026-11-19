import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

test('activity groups only adjacent matching results and remains stable until a deliberate refresh',async()=>{
  const fixture=[
    ['2026-11-19T09:00:00Z','site','success'],['2026-11-19T08:59:30Z','site','success'],
    ['2026-11-19T08:59:20Z','other','success'],['2026-11-19T08:59:19Z','other','error'],
    ['2026-11-18T08:59:19Z','other','error']
  ].map(([at,siteId,type],id)=>({id,at,siteId,type,message:'Fixture event'}));
  let reads=0;
  const environment={window:{},Intl,Date,AbortSignal,
    fetch:async()=>{reads++;return {ok:true,json:async()=>({ok:true,data:{success:true,total:fixture.length,logs:fixture}})};}};
  vm.runInNewContext(fs.readFileSync(new URL('../UI/activity.js',import.meta.url),'utf8'),environment);
  const feed=environment.window.AccessActivity.create({esc:String,icon:()=>'',button:()=>'',render:()=>{}});
  await feed.load();await feed.load();assert.equal(reads,1);
  const html=feed.view();
  assert.equal((html.match(/<details class="event-row/g)||[]).length,4);
  assert.equal((html.match(/class="day"/g)||[]).length,2);
  assert.match(html,/class="repeat-times"/);
  await feed.action('feed-refresh');assert.equal(reads,2);
});

test('attention control requests a filtered first page and expands measurements without merging independent reads',async()=>{
  const inputs=[],request={operation:'ftp_read',resource:'/hello.txt',source:'MCP',actor:'Reader',harness:'Harness',durationMs:1500,received:12,sent:null,ratio:3,
    attempts:[{at:'2026-11-19T08:59:00Z',type:'success',durationMs:1500,remoteMs:1200,received:12,sent:null,rpcIn:88,rpcOut:900}]};
  const row={id:'1',at:'2026-11-19T08:59:00Z',siteId:'example',message:'خواندن فایل',type:'success',request};
  const environment={window:{},Intl,Date,AbortSignal,fetch:async(url,options)=>{
    const input=JSON.parse(options.body);inputs.push(input);
    return {ok:true,json:async()=>({ok:true,data:{success:true,total:2,logs:[row,{...row,id:'2'}],summary:{count:2,failed:0,received:24,sent:null}}})};
  }};
  vm.runInNewContext(fs.readFileSync(new URL('../UI/activity.js',import.meta.url),'utf8'),environment);
  const feed=environment.window.AccessActivity.create({esc:String,icon:()=>'',button:(_l,_a,_i,_e,_b,attr)=>attr||'',render:()=>{}});
  await feed.load();await feed.action('feed-attention');
  assert.equal(inputs.at(-1).attention,true);assert.equal(inputs.at(-1).offset,0);assert.equal(inputs.at(-1).timeline,true);
  const html=feed.view();assert.match(html,/aria-pressed="true"/);assert.match(html,/Reader/);assert.match(html,/پاسخ MCP/);
  assert.equal((html.match(/class="event-row success trace-row"/g)||[]).length,2);
});
