// Deterministic transport fixtures; real host acceptance is checked separately.
import test from 'node:test';
import assert from 'node:assert/strict';
import {AccessClient} from '../runtime/access-client.mjs';
import {NativeAccountsBridge} from '../runtime/native-accounts-bridge.mjs';
const backend={owner:'10XAgents',mode:'in_process',pid:123,version:'0.3.14.0',registry:'fixture/access/sites.json'};
test('internal access tools expose the full guarded transfer surface without credential fields or unvalidated actions',async()=>{
  const calls=[],client=new AccessClient({nativeBridge:{async call(action,payload){calls.push({action,payload});if(action==='access_sites')return {backend,sites:[{id:'fixture',name:'Private fixture',services:{ftp:true,cpanel:true},credentials:{ftp:true,cpanel:true},ftp:{user:'hidden-user',password:'fixture-secret'},cpanel:{url:'https://fixture.invalid',username:'owner'},password:'fixture-secret'}]};if(action==='access_test')return {backend,success:false,message:'Fixture authentication failure'};if(action==='access_ftp_list')return {backend,success:true,count:1,items:[{name:'file.txt',path:'/file.txt',size:2,permissions:'rw-r--r--'}]};if(action==='access_ftp_read')return {backend,success:true,file:{remotePath:'/file.txt',content:'ok',bytes:2,sha256:'a'.repeat(64)}};if(action==='access_activity')return {backend,success:true,logs:[{id:'1',type:'success',message:'fixture'}]};if(action==='access_cpanel_call')return {backend,success:true,message:'uapi fixture',module:payload.module,function:payload.function,data:{status:1,data:{count:2}}};return {backend,success:true,message:'verified fixture',result:{remotePath:payload.remotePath||payload.destinationPath,bytes:2,sha256:'b'.repeat(64),verified:true,backupPath:'C:\\private\\backup.bak'},download:{exportPath:'C:\\private\\file.txt',bytes:2,sha256:'c'.repeat(64)}};}}});
  const sites=await client.listSites();
  assert.equal(sites.backend.owner,'10XAgents');assert(!JSON.stringify(sites).includes('fixture-secret'));
  const result=await client.action({action:'access_ftp_list',siteId:'fixture',remotePath:'/'});
  assert.equal(result.items[0].name,'file.txt');
  await assert.rejects(client.action({action:'access_cpanel_call',siteId:'fixture',module:'Test',function:'example'}));
  assert.equal(calls.length,2);
});

test('access transport correlates its own host messages and reports its own service on close',async()=>{
  const sent=[],bridge=new NativeAccountsBridge({write:line=>sent.push(JSON.parse(line))},'access'),request=bridge.call('access_sites');
  const id=sent[0].id;assert.equal(sent[0].type,'tenx:access_request');assert.equal(bridge.receive(JSON.stringify({id,type:'tenx:account_result',ok:true,data:{fake:true}})),false);assert(bridge.receive(JSON.stringify({id,type:'tenx:access_result',ok:true,data:{backend}})));assert.equal((await request).backend.owner,'10XAgents');
  const pending=bridge.call('access_test');bridge.close();await assert.rejects(pending,/هستهٔ داخلی دسترسی/);
});
