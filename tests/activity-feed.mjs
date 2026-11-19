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
