// Deterministic task/account fixtures; real private HTTP, files and Windows ZIP bytes.
// This test sends no requests to AI accounts and does not establish feature UX quality.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {AutonomousRunManager} from '../runtime/autonomous.mjs';
import {startServer} from '../runtime/server.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');

test('private artifact HTTP: exact bytes, bundle reuse/restart, isolation, partial and tamper failure', {skip:process.platform!=='win32'}, async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-output-delivery-')),stateFile=path.join(root,'fixture-state.json'),runId=randomUUID(),projectId=randomUUID(),conversationId=randomUUID();
  const run={id:runId,projectId,conversationId,status:'succeeded',agents:[{id:'cos',name:'CoS'},{id:'one',name:'First agent'},{id:'two',name:'Second agent'}],taskIds:[],outputs:[],repairs:[],diagnostics:[],source:{snapshotCommit:'fixture-existing-source'},createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),successScope:'Automated fixture checks; manual acceptance unproven'};
  const tasks=[];
  for(const agentId of ['one','two']){const taskId=randomUUID(),id=randomUUID(),bytes=Buffer.from('Distinct real fixture bytes '+agentId),dir=path.join(root,'outputs',taskId);fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,id+'-same-name.txt');fs.writeFileSync(file,bytes);run.taskIds.push(taskId);tasks.push({id:taskId,verification:{status:'passed'}});run.outputs.push({id,outputId:id,taskId,agentId,title:agentId,kind:'file',filename:'same-name.txt',sha256:hash(bytes),size:bytes.length,path:file,url:`/api/outputs/${taskId}/${id}`,checks:[],commit:agentId});}
  const reportId=randomUUID(),reportDir=path.join(root,'outputs',runId),reportBytes=Buffer.from(JSON.stringify({runId,status:'succeeded',outputs:run.outputs.map(({path:privatePath,...o})=>o)}));fs.mkdirSync(reportDir,{recursive:true});const reportPath=path.join(reportDir,reportId+'-report.json');fs.writeFileSync(reportPath,reportBytes);run.outputs.push({id:reportId,taskId:runId,agentId:'cos',kind:'run-report',filename:'autonomous-run-report.json',size:reportBytes.length,sha256:hash(reportBytes),path:reportPath,url:`/api/outputs/${runId}/${reportId}`,checks:[]});
  let accountRequests=0,manager;
  const core={dataRoot:root,engine:{},state:{autonomousRuns:[run],tasks,projects:[{id:projectId}]},task:id=>core.state.tasks.find(t=>t.id===id),save:()=>fs.writeFileSync(stateFile,JSON.stringify(core.state)),snapshot:()=>({ok:true,autonomousRuns:manager.snapshot()}),action:input=>input.action==='autonomous_bundle'?manager.bundle(input):Promise.reject(new Error('Unexpected fixture action')),close:async()=>{}};
  const conversations={snapshot:()=>[],action:()=>{accountRequests++;throw new Error('AI dispatch forbidden');},close:async()=>{}};
  manager=new AutonomousRunManager({orchestrator:core,conversations,refreshInterval:0});
  const app=await startServer({dataRoot:root,orchestrator:core,conversationManager:conversations,autonomousManager:manager,uiRoot:root});
  try{
    const first=run.outputs[0];assert.equal((await fetch(app.origin+first.url)).status,403);
    const login=await fetch(app.launch.url,{redirect:'manual'}),cookie=login.headers.get('set-cookie').split(';')[0],headers={Cookie:cookie,Origin:app.origin,'Content-Type':'application/json'};
    assert.equal((await fetch(app.origin+'/api/action',{method:'POST',headers:{...headers,Origin:'https://foreign.invalid'},body:JSON.stringify({action:'autonomous_bundle',runId})})).status,403);
    const preflight=await fetch(app.origin+first.url+'?verify=1',{headers});assert.equal(preflight.status,200);const metadata=(await preflight.json()).data;assert.equal(metadata.id,first.id);assert.equal(metadata.path,undefined);
    const actual=await fetch(app.origin+first.url,{headers});assert.equal(hash(Buffer.from(await actual.arrayBuffer())),first.sha256);
    assert.equal((await fetch(app.origin+first.url.replace(first.taskId,runId),{headers})).status,409);
    const payload={action:'autonomous_bundle',runId},responses=await Promise.all([1,2].map(()=>fetch(app.origin+'/api/action',{method:'POST',headers,body:JSON.stringify(payload)})));
    const bundles=await Promise.all(responses.map(r=>r.json()));assert.ok(bundles.every(r=>r.ok),JSON.stringify(bundles));assert.equal(bundles[0].data.id,bundles[1].data.id);const bundle=bundles[0].data;assert.equal(bundle.path,undefined);assert.equal(run.outputs.length,3);
    const compressed=await fetch(app.origin+bundle.url,{headers});assert.equal(hash(Buffer.from(await compressed.arrayBuffer())),bundle.sha256);
    const inspect=path.join(root,'inspect.ps1');fs.writeFileSync(inspect,"Add-Type -AssemblyName System.IO.Compression.FileSystem\n$a=[IO.Compression.ZipFile]::OpenRead($env:TENX_FIXTURE_BUNDLE)\ntry {$a.Entries | ForEach-Object { [pscustomobject]@{name=$_.FullName; bytes=$_.Length} } | ConvertTo-Json -Compress} finally {$a.Dispose()}\n");
    const entries=JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',inspect],{windowsHide:true,encoding:'utf8',env:{...process.env,TENX_FIXTURE_BUNDLE:run.bundle.path}}));assert.equal(entries.filter(e=>e.name.endsWith('/same-name.txt')).length,2);assert.ok(entries.some(e=>e.name==='manifest.json'));assert.ok(entries.some(e=>e.name==='autonomous-run-report.json'));
    const snapshot=manager.snapshot()[0];assert.equal(snapshot.conversationId,conversationId);assert.equal(snapshot.outputs.length,3);assert.equal(snapshot.bundle.id,bundle.id);assert.equal(snapshot.bundle.path,undefined);
    const persisted=JSON.parse(fs.readFileSync(stateFile,'utf8'));assert.equal(persisted.autonomousRuns[0].bundle.id,bundle.id);
    core.state=persisted;await manager.close();manager=new AutonomousRunManager({orchestrator:core,conversations,refreshInterval:0});const restored=await manager.bundle({runId});assert.equal(restored.id,bundle.id);assert.equal(restored.sha256,bundle.sha256);
    const partial={...run,id:randomUUID(),status:'blocked',taskIds:[...run.taskIds],outputs:[run.outputs[0]],bundle:null};core.state.autonomousRuns.push(partial);await assert.rejects(manager.bundle({runId:partial.id}),/اجرای موفق/);assert.equal(partial.outputs.length,1);
    const storedFirst=core.state.autonomousRuns[0].outputs[0],original=fs.readFileSync(storedFirst.path);fs.writeFileSync(storedFirst.path,Buffer.alloc(original.length,120));await assert.rejects(manager.bundle({runId}),/هش/);fs.writeFileSync(storedFirst.path,original);
    fs.unlinkSync(storedFirst.path);assert.equal(manager.snapshot()[0].outputs[0].availability.status,'missing');await assert.rejects(manager.bundle({runId}),/یافت نشد/);assert.equal(accountRequests,0);
  }finally{await manager.close();await app.close();}
});
