import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {RequestJournal,scope} from '../runtime/request-trace.mjs';

test('native timeline correlates explicit retries, compares matching payloads, and filters before pagination',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-trace-'));
  try{
    const journal=new RequestJournal(root);journal.identify('Fixture harness');
    const args={site_id:'demo',remote_path:'/hello.txt',content:'secret-sentinel',password:'secret-sentinel'};
    const meta={'io.10xagents/actor':'Reader','io.10xagents/request-id':randomUUID()};
    const run=(metadata,ok,bytes=12)=>journal.run('ftp_read',args,metadata,async()=>{
      const span=scope.getStore();span.received=bytes;span.remoteMs=5;span.rpcIn=120;span.rpcOut=280;
      return {success:ok};
    });
    for(let i=0;i<9;i++)await run({},true);
    await run({},true,500000);
    await run(meta,false,null);await run(meta,true);await run({},false,null);
    const folder=path.join(root,'access','requests'),file=path.join(folder,fs.readdirSync(folder)[0]);
    const raw=fs.readFileSync(file,'utf8');assert(!raw.includes('secret-sentinel'));
    const entries=raw.trim().split('\n').map(JSON.parse);
    const start=Date.now()-30000;
    entries.forEach((entry,i)=>{
      const at=new Date(start+1000*i).toISOString();
      entry.Timestamp=at;entry.Request.utc=at;
      entry.Request.durationMs=[8,9].includes(i)?1500:20;
    });
    fs.writeFileSync(file,entries.map(e=>JSON.stringify(e)).join('\n')+'\n{"partial"');
    fs.writeFileSync(path.join(root,'access','activity.log'),JSON.stringify({Id:'subevent',Timestamp:new Date().toISOString(),Type:'info',ParentRequest:entries[0].Id,Message:'nested'})+'\n');
    const stdout=execFileSync('dotnet',['run','--no-restore','--project','tests/HistoryHarness/HistoryHarness.csproj','--','--request-fixture',root],{cwd:path.resolve(import.meta.dirname,'..'),encoding:'utf8',timeout:60000});
    const {all,attention,harnessUnknown,harnessDemo}=JSON.parse(stdout.trim().split(/\r?\n/).at(-1));
    assert.equal(harnessUnknown.harnessView,true);assert.equal(harnessUnknown.total,0);assert.equal(harnessUnknown.summary.count,0);
    assert.equal(harnessDemo.total,3);assert.equal(harnessDemo.logs.length,3);assert(harnessDemo.logs.every(x=>x.siteId==='demo'));
    assert.equal(all.total,12);assert.equal(all.summary.count,13);assert.equal(all.summary.failed,1);
    assert.equal(all.summary.received,500000+10*12);assert.equal(all.summary.sent,null);
    assert.equal(attention.total,3);assert.equal(attention.logs.length,2);
    const retry=all.logs.find(x=>x.request.attempts.length===2).request;
    assert.equal(retry.actor,'Reader');assert.equal(retry.harness,'Fixture harness');
    assert.equal(retry.resource,'/hello.txt');assert.equal(retry.durationMs,40);
    assert.deepEqual(retry.attempts.map(x=>x.type),['error','success']);
    assert.deepEqual(retry.attempts.map(x=>x.received),[null,12]);
    assert.equal(all.logs.filter(x=>x.request.ratio).length,1);
    assert.equal(all.logs.find(x=>x.request.ratio).request.ratio,75);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
