import test from 'node:test';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {AccessClient} from '../runtime/access-client.mjs';
import {TransferControl} from '../runtime/transfer-control.mjs';
import {startServer} from '../runtime/server.mjs';
import {AccessMcpClient} from '../runtime/access-mcp.mjs';
import {changeEngine} from '../runtime/mind-changes.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const root=()=>fs.mkdtempSync(path.join(os.tmpdir(),'tx-g-'));
process.env.TENX_AGENTOS_REGISTRY_ROOT=root();
function fixture(){
  const base=root();
  const ids=['site','alias','other'];
  const sites=ids.map((id,i)=>({id,remotePath:'/',revision:'1',ftp:{host:['TEST.invalid.','test.invalid','other.invalid'][i],port:21,user:'fixture'}}));
  const projects=ids.map(siteId=>({siteId,id:'p-'+siteId,path:base}));
  const backend={owner:'10XAgents',mode:'in_process',networkId:'direct',pid:process.pid};
  const data={base,sites,projects,backend,seen:[],files:new Map(),marker:null,consent:false,writes:0};
  const bridge={async call(action,payload){
    data.seen.push({action,payload});
    const {siteId,remotePath,operationId,lockId}=payload;
    const hash=()=>data.files.get(remotePath)??'absent';
    const reply={success:true,backend};
    if(action==='access_identity')return reply;
    if(action==='access_site')return {...reply,site:sites.find(s=>s.id===siteId)};
    if(action==='access_sites')return {...reply,sites};
    if(action==='access_save_site')return {...reply,saved:true};
    if(action==='access_ftp_pending')return {...reply,pending:siteId==='other'?null:data.marker};
    if(action==='access_ftp_verify')return {...reply,observedSha256:hash()};
    if(action==='access_ftp_resolve'){
      if(!data.consent)return {...reply,success:false};
      assert.equal(payload.adapterOnly,!data.marker);
      data.marker=null;
      return {...reply,verified:true,released:true,operationId,remotePath,lockId,observedSha256:hash()};
    }
    assert.equal(action,'access_ftp_write');
    data.writes++;
    if(data.delay) await data.delay;
    if(data.fail==='preflight')return {...reply,success:false,result:{dispatched:false}};
    if(data.fail==='before')throw Error('lost before write');
    data.files.set(remotePath,sha(payload.content));
    if(data.fail==='ambiguous'){
      data.marker={siteId,remotePath,operationId,kind:'write',lockId:'native-lock-01',active:false,observedSha256:hash()};
      throw Error('response lost');
    }
    if(data.fail==='after')throw Error('response lost');
    return {...reply,result:{sha256:hash(),verified:true,writeConfirmed:true,contentMatched:true,remotePath}};
  }};
  const access=new AccessClient({nativeBridge:bridge});
  const control=()=>new TransferControl(base,access,{list:()=>projects});
  return {...{data,access,control,bridge}};
}
const write=(n,extra={})=>({action:'access_ftp_write',operationId:'operation-'+n,siteId:'site',remotePath:'/f'+n,expectedSha256:'absent',content:'text',...extra});
const pending=(siteId='site')=>({action:'access_ftp_pending',siteId});
const release=p=>({action:'access_ftp_resolve',siteId:p.siteId,operationId:p.operationId,remotePath:p.remotePath,lockId:p.lockId,expectedObservedSha256:p.observedSha256,reason:'Reviewed state'});

test('project cardinality, alias exclusion, batch binding and replay',async()=>{
  const {control,data}=fixture();
  const c=control();
  const first=data.projects.shift();
  await assert.rejects(c.action(write(1)),/one valid project/);
  data.projects.push(first,first);
  await assert.rejects(c.action(write(1)),/one valid project/);
  data.projects.pop();
  let done;
  data.delay=new Promise(resolve=>{done=resolve});
  const batchId='batch-1';
  const inflight=c.action(write(1,{batchId}));
  await new Promise(resolve=>setImmediate(resolve));
  await assert.rejects(control().action(write(1,{siteId:'alias'})),/in flight/);
  assert.equal((await c.action(pending())).pending.active,true);
  done();
  await inflight;
  data.delay=null;
  assert.equal((await c.action(write(1,{batchId}))).replayed,true);
  await assert.rejects(c.action(write(1,{batchId,content:'different'})),/different source|different/);
  await c.action(write(2,{batchId}));
  data.backend.networkId='changed';
  await assert.rejects(c.action(write(3,{batchId})),/changed/);
  data.backend.networkId='direct';
  data.sites[0].ftp.user='changed';
  await assert.rejects(c.action(write(3,{batchId})),/changed/);
  assert.equal(data.writes,2);
});

for (const stage of ['before','ambiguous','after']) {
  test('interruption '+stage+' at file 3 preserves the first two, blocks 4 and 5, and requires fresh user consent',async()=>{
    const {control,data}=fixture();
    const c=control();
    for(const n of [1,2])await c.action(write(n));
    data.fail=stage;
    await assert.rejects(c.action(write(3)));
    data.fail=null;
    const restarted=control();
    for(const n of [4,5])await assert.rejects(restarted.action(write(n,{siteId:n===4?'alias':'site'})),/locked/);
    const state=(await restarted.action(pending('alias'))).pending;
    assert.equal(state.operationId,'operation-3');
    assert.equal(state.siteId,'site');
    assert.equal(data.writes,3);
    assert.equal(data.files.get('/f2'),sha('text'));
    assert.equal(data.files.has('/f4'),false);
    const input=release(state);
    await assert.rejects(restarted.action({...input,adapterOnly:true,confirm:true}),/confirmation/);
    data.consent=true;
    await assert.rejects(restarted.action({...input,remotePath:'/f2'}),/changed/);
    await assert.rejects(restarted.action({...input,lockId:'replacement-lock'}),/changed/);
    if(data.marker)data.marker.observedSha256=sha('changed');
    const previous=data.files.get('/f3');
    data.files.set('/f3',sha('changed'));
    await assert.rejects(restarted.action(input),/changed/);
    if(data.marker)data.marker.observedSha256=state.observedSha256;
    if(previous)data.files.set('/f3',previous);else data.files.delete('/f3');
    const outcomes=await Promise.allSettled([restarted.action(input),control().action(input)]);
    const accepted=outcomes.filter(x=>x.status==='fulfilled');
    assert.equal(accepted.length,1);
    assert.equal(accepted[0].value.transferConfirmed,false);
    assert.equal((await restarted.action(write(3))).success,false);
    await assert.rejects(restarted.action(input));
    assert.equal(data.writes,3);
    await restarted.action(write(6));
    assert.equal(data.writes,4);
  });
}

test('native-only unresolved lock is bound to the Windows receipt, independent of caller-supplied flags',async()=>{
  const {control,data}=fixture();
  data.marker={siteId:'site',operationId:'native-op',remotePath:'/a',lockId:'native-lock',active:false,kind:'delete',observedSha256:'absent'};
  const state=(await control().action(pending())).pending;
  const input=release(state);
  await assert.rejects(control().action({...input,confirm:true,adapterOnly:true}),/confirmation/);
  data.consent=true;
  assert.equal((await control().action(input)).released,true);
  await assert.rejects(control().action(input));
  assert.equal(data.writes,0);
});

test('HTTP and MCP inspect the same interrupted operation, consent is single use, preflight rejection never replays',async()=>{
  const {data,bridge}=fixture();
  const {base}=data;
  fs.mkdirSync(path.join(base,'access'));
  fs.writeFileSync(path.join(base,'access','projects.json'),JSON.stringify({version:1,projects:data.projects}));
  const app=await startServer({dataRoot:base,accessBridge:bridge,launchFile:path.join(base,'host-launch-'+process.pid+'.json')});
  try{
    const client=new AccessMcpClient(base);
    const session=await client.session();
    const send=async body=>client.request(session,'/api/action',body);
    data.fail='preflight';
    assert.equal((await send(write(1))).dispatched,false);
    data.fail='after';
    assert.equal((await send(write(1))).replayed,true);
    await assert.rejects(send(write(2)));
    const panel=await send(pending());
    const state=await client.execute('10xaccess_ftp_pending',{site_id:'site'});
    assert.deepEqual(state,panel);
    const p=state.pending;
    const request={site_id:'site',operation_id:p.operationId,lock_id:p.lockId,remote_path:p.remotePath,
      expected_observed_sha256:p.observedSha256,reason:'reviewed',confirm:true};
    await assert.rejects(client.execute('10xaccess_ftp_resolve',request),/confirmation/);
    data.consent=true;
    const done=await client.execute('10xaccess_ftp_resolve',request);
    assert.equal(done.transferConfirmed,false);
    await assert.rejects(send(release(p)));
    assert.equal(data.writes,2);
  } finally {await app.close();}
});

test('explicit profile removal never forwards stale database or SSH passwords',async()=>{
  const {data,access}=fixture();
  const clear={clear:true,password:'discard-me',port:'bad'};
  await access.action({action:'access_save_site',siteId:'site',site:{name:'fixture',ssh:clear,database:clear}});
  const {site}=data.seen.at(-1).payload;
  assert.deepEqual(site.database,{clear:true});
  assert.deepEqual(site.ssh,{clear:true});
  assert(!JSON.stringify(site).includes('discard-me'));
});

test('a registry failure cannot masquerade as a connected empty catalog',async()=>{
  const app=await startServer({dataRoot:root(),accessClient:{async listSites(){throw Error('unavailable');}}});
  try{
    const auth=await fetch(app.launch.url,{redirect:'manual'});
    const wire=await fetch(app.origin+'/api/telemetry',{headers:{Cookie:auth.headers.get('set-cookie').split(';')[0]}});
    const {health}=await wire.json();
    assert.equal(health.backendStatus,'Degraded');
    assert.equal(health.sitesCount,null);
    assert.equal(health.mcpLauncher,'Unknown');
  }finally{await app.close();}
});
