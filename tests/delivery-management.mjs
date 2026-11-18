// Private fixtures: real authenticated HTTP, files, browser and persistence; no AI dispatch.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {Orchestrator} from '../runtime/orchestrator.mjs';
import {startServer} from '../runtime/server.mjs';
import {deleteDeliveryFiles} from '../runtime/output-storage.mjs';
const require=createRequire(import.meta.url),{chromium}=require('playwright'),sha=b=>createHash('sha256').update(b).digest('hex');
const uiRoot=fileURLToPath(new URL('../UI/',import.meta.url));
const fixture=()=>fs.mkdtempSync(path.join(os.tmpdir(),'tenx-delivery-private-'));

test('approve/delete through app UI, remove managed copies, retain source and other outputs, survive restart',async()=>{
  const root=fixture(),source=path.join(root,'source');fs.mkdirSync(source);fs.writeFileSync(path.join(source,'code.txt'),'source stays');
  const options={dataRoot:path.join(root,'data'),engine:{listAccounts:()=>[],close:async()=>{}},refreshInterval:0};
  let core=new Orchestrator(options),app,browser;
  try{
    const p=core.createProject({name:'[Private fixture] Delivery',path:source,goal:'Fixture only',criteria:'Real file deletion'}),runId=randomUUID(),agentId=randomUUID();
    const tasks=[0,1].map(i=>core.makeTask(p,{title:'[Private fixture] '+i,status:'response_ready',verification:{status:'passed'},agentId}));core.state.tasks.push(...tasks);
    const outputs=tasks.map((t,i)=>{const id=randomUUID(),dir=path.join(core.dataRoot,'outputs',t.id),bytes=Buffer.from('actual fixture file '+i);fs.mkdirSync(path.join(dir,'build'),{recursive:true});fs.writeFileSync(path.join(dir,'build','copy.txt'),bytes);const file=path.join(dir,id+'-fixture.txt');fs.writeFileSync(file,bytes);fs.writeFileSync(path.join(dir,'prior-copy.txt'),bytes);return {id,taskId:t.id,agentId,title:t.title,filename:'fixture.txt',kind:'file',path:file,size:bytes.length,sha256:sha(bytes),url:`/api/outputs/${t.id}/${id}`,checks:[]};});
    const run={id:runId,projectId:p.id,status:'succeeded',agents:[{id:agentId,name:'Fixture'}],taskIds:tasks.map(t=>t.id),outputs,createdAt:new Date().toISOString(),diagnostics:[],repairs:[]};
    const bundleDir=path.join(core.dataRoot,'outputs',runId);fs.mkdirSync(bundleDir);const bundleId=randomUUID(),bundlePath=path.join(bundleDir,bundleId+`-10XAgents-${runId.slice(0,8)}-outputs.zip`);fs.writeFileSync(bundlePath,'Fixture cached archive copy');run.bundle={id:bundleId,taskId:runId,path:bundlePath};
    core.state.autonomousRuns=[run];core.save();
    app=await startServer({dataRoot:core.dataRoot,orchestrator:core,uiRoot,apiBridge:{call:async()=>({configured:false})}});
    const apiId=randomUUID(),apiDir=path.join(core.dataRoot,'api-tasks'),apiZip=path.join(apiDir,apiId+'.zip'),apiStage=path.join(apiDir,apiId+'-files');fs.mkdirSync(apiStage);fs.writeFileSync(apiZip,'Fixture API delivery');fs.writeFileSync(path.join(apiStage,'file.txt'),'Fixture API delivery');fs.writeFileSync(path.join(apiDir,apiId+'.output'),'Fixture API response');
    const apiRecord={id:apiId,status:'failed',model:'fixture/free',projectId:p.id,conversationId:randomUUID(),prompt:'INTERNAL_ARCHIVE_PROMPT '.repeat(200),error:'LONG_INTERNAL_ERROR '.repeat(100),text:'Fixture output text',changedFiles:['file.txt'],events:[],bundlePath:apiZip,bundleSha256:sha(fs.readFileSync(apiZip)),filename:'fixture-api.zip'};
    // The app creates its API agent internally; load the fixture via a restart.
    fs.writeFileSync(path.join(apiDir,apiId+'.json'),JSON.stringify(apiRecord));await app.close();core=new Orchestrator(options);app=await startServer({dataRoot:core.dataRoot,orchestrator:core,uiRoot,apiBridge:{call:async()=>({configured:false})}});
    browser=await chromium.launch({channel:'chrome',headless:true,args:['--no-proxy-server']});const context=await browser.newContext({viewport:{width:1247,height:1000}}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    assert.equal((await context.request.post(app.origin+'/api/action',{data:{action:'output_delete',runId,outputId:outputs[0].id,sha256:outputs[0].sha256}})).status(),403);
    assert.equal((await context.request.post(app.origin+'/api/action',{headers:{Origin:app.origin},data:{action:'dismiss_api_notice',taskId:apiId,signature:'unauthorized'}})).status(),403);
    await page.goto(app.launch.url);await page.locator('[data-view="outputs"]').first().click();
    assert.equal(await page.locator('.api-task-output').getByText(/INTERNAL_ARCHIVE_PROMPT/).count(),0);assert(!(await page.locator('.api-task-output').innerText()).includes('LONG_INTERNAL_ERROR'));assert.equal(JSON.parse(fs.readFileSync(path.join(apiDir,apiId+'.json'))).prompt,apiRecord.prompt);assert(fs.existsSync(apiZip));
    // Dismissing a notice persists independently of the failed task and its real files.
    const beforeNotice=JSON.parse(fs.readFileSync(path.join(apiDir,apiId+'.json'))),signature=core.apiAgent.summary(core.apiAgent.records.get(apiId)).noticeSignature;
    assert.equal((await context.request.post(app.origin+'/api/action',{headers:{Origin:app.origin},data:{action:'dismiss_api_notice',taskId:apiId,signature:'stale'}})).status(),409);
    assert.equal((await context.request.post(app.origin+'/api/action',{headers:{Origin:'https://untrusted.invalid'},data:{action:'dismiss_api_notice',taskId:apiId,signature}})).status(),403);
    await page.locator(`[data-act="output-api-notice-dismiss"][data-api-task-id="${apiId}"]`).click();await page.locator('.api-task-output').waitFor({state:'detached'});await page.reload();assert.equal(await page.locator('.api-task-output').count(),0);
    const {noticeDismissal,...afterNotice}=JSON.parse(fs.readFileSync(path.join(apiDir,apiId+'.json')));assert.deepEqual(afterNotice,beforeNotice);assert.equal(noticeDismissal.signature,signature);assert.equal(sha(fs.readFileSync(apiZip)),apiRecord.bundleSha256);
    await app.close();core=new Orchestrator(options);app=await startServer({dataRoot:core.dataRoot,orchestrator:core,uiRoot,apiBridge:{call:async()=>({configured:false})}});await page.goto(app.launch.url);await page.locator('[data-view="outputs"]').first().click();assert.equal(await page.locator('.api-task-output').count(),0);assert.equal(core.apiAgent.summary(core.apiAgent.records.get(apiId)).noticeDismissed,true);
    // A new error must be visible again; dismissing an uncertain delivery cannot resolve it.
    const noticeRecord=core.apiAgent.records.get(apiId);noticeRecord.status='unknown_delivery';noticeRecord.error='New unresolved delivery error';core.apiAgent.save(noticeRecord);await page.reload();await page.locator(`[data-act="output-api-notice-dismiss"][data-api-task-id="${apiId}"]`).waitFor();
    assert.equal((await context.request.post(app.origin+'/api/action',{headers:{Origin:app.origin},data:{action:'dismiss_api_notice',taskId:apiId,signature}})).status(),409);
    const newSignature=core.apiAgent.summary(noticeRecord).noticeSignature;assert.equal((await context.request.post(app.origin+'/api/action',{headers:{Origin:app.origin},data:{action:'dismiss_api_notice',taskId:apiId,signature:newSignature}})).status(),200);assert.equal(noticeRecord.status,'unknown_delivery');assert.equal(noticeRecord.error,'New unresolved delivery error');assert(fs.existsSync(apiZip));
    noticeRecord.status='running';core.apiAgent.save(noticeRecord);assert.equal((await context.request.post(app.origin+'/api/action',{headers:{Origin:app.origin},data:{action:'dismiss_api_notice',taskId:apiId,signature:core.apiAgent.noticeSignature(noticeRecord)}})).status(),409);
    noticeRecord.status='failed';core.apiAgent.save(noticeRecord);await page.reload();await page.locator(`[data-act="output-api-notice-dismiss"][data-api-task-id="${apiId}"]`).waitFor();
    await page.locator(`[data-act="output-notice-dismiss"][data-run-id="${runId}"]`).click();await page.locator(`[data-act="output-notice-dismiss"][data-run-id="${runId}"]`).waitFor({state:'detached'});await page.reload();assert.equal(await page.locator(`[data-act="output-notice-dismiss"][data-run-id="${runId}"]`).count(),0);assert(fs.existsSync(outputs[0].path));
    const accept=page.locator(`[data-act="output-accept"][data-output-id="${outputs[0].id}"]`);await accept.click();await page.locator('[data-act="output-review-confirm"]').click();await page.locator('#modal').waitFor({state:'hidden'});
    assert.equal(core.state.autonomousRuns[0].outputs[0].manualReview.sha256,outputs[0].sha256);
    await page.locator(`[data-act="output-delete"][data-output-id="${outputs[0].id}"]`).click();assert.match(await page.locator('#modal').innerText(),/ورک‌تری/);await page.locator('#modal [data-act="close"]').first().click();assert(fs.existsSync(outputs[0].path));
    await page.locator(`[data-act="output-delete"][data-output-id="${outputs[0].id}"]`).click();await page.locator('[data-act="output-review-confirm"]').click();await page.locator('#modal').waitFor({state:'hidden'});
    assert(!fs.existsSync(path.dirname(outputs[0].path)));assert(!fs.existsSync(bundlePath));assert(fs.existsSync(outputs[1].path));assert.equal(core.state.autonomousRuns[0].bundle,null);
    const authHeaders={Origin:app.origin};
    assert.equal((await context.request.get(app.origin+outputs[0].url)).status(),409);
    assert.equal((await context.request.post(app.origin+'/api/action',{headers:authHeaders,data:{action:'autonomous_bundle',runId}})).status(),409);
    // Same-size corruption invalidates manual approval and cannot be approved again.
    const second=core.state.autonomousRuns[0].outputs[1];await context.request.post(app.origin+'/api/action',{headers:authHeaders,data:{action:'output_accept',runId,outputId:second.id,sha256:second.sha256}});fs.writeFileSync(second.path,'x'.repeat(second.size));
    assert.equal(core.autonomous.snapshot()[0].outputs[1].availability.status,'invalid');assert.equal((await context.request.post(app.origin+'/api/action',{headers:authHeaders,data:{action:'output_accept',runId,outputId:second.id,sha256:second.sha256}})).status(),409);
    await page.locator(`[data-act="output-api-accept"][data-api-task-id="${apiId}"]`).click();await page.locator('[data-act="output-review-confirm"]').click();await page.locator('#modal').waitFor({state:'hidden'});
    await page.locator(`[data-act="output-api-delete"][data-api-task-id="${apiId}"]`).click();await page.locator('[data-act="output-review-confirm"]').click();await page.locator('#modal').waitFor({state:'hidden'});
    for(const file of [apiZip,apiStage,path.join(apiDir,apiId+'.output')])assert(!fs.existsSync(file));assert.equal(JSON.parse(fs.readFileSync(path.join(apiDir,apiId+'.json'))).text,'');
    assert.equal((await context.request.get(app.origin+`/api/api-tasks/${apiId}/output`)).status(),409);
    const conversationId=randomUUID();app.conversations.state.conversations.push({id:conversationId,title:'[Private fixture] Delete chat',projectId:p.id,status:'running',messages:[],updatedAt:new Date().toISOString()});app.conversations.save();
    assert.equal((await context.request.post(app.origin+'/api/action',{headers:authHeaders,data:{action:'conversation_remove',conversationId}})).status(),409);
    app.conversations.state.conversations.at(-1).status='idle';app.conversations.save();await page.reload();await page.locator('[data-view="conversations"]').first().click();await page.locator(`[data-act="chat-delete"][data-conversation-id="${conversationId}"]`).click();await page.locator('[data-act="chat-delete-confirm"]').click();await page.locator('#modal').waitFor({state:'hidden'});assert(!app.conversations.snapshot().some(c=>c.id===conversationId));assert.equal((await context.request.get(app.origin+`/api/conversations/${conversationId}`)).status(),404);assert(fs.existsSync(outputs[1].path));
    await page.locator('[data-view="projects"]').first().click();await page.locator(`[data-act="remove-project"][data-project-id="${p.id}"]`).click();await page.locator('[data-act="confirm-action"]').click();await page.locator('#modal').waitFor({state:'hidden'});assert(!core.snapshot().projects.some(x=>x.id===p.id));assert.equal(fs.readFileSync(path.join(source,'code.txt'),'utf8'),'source stays');assert(fs.existsSync(outputs[1].path));
    await app.close();core=new Orchestrator(options);app=await startServer({dataRoot:core.dataRoot,orchestrator:core,uiRoot,apiBridge:{call:async()=>({configured:false})}});await page.goto(app.launch.url);
    assert(!core.snapshot().projects.some(x=>x.id===p.id));assert.equal(core.state.autonomousRuns[0].outputs[0].deletion.status,'deleted');assert(core.state.autonomousRuns[0].noticeDismissal?.signature);assert.equal(core.snapshot().removedProjects[0].name,p.name);assert(!app.conversations.snapshot().some(c=>c.id===conversationId));assert(!fs.existsSync(apiZip));assert.throws(()=>core.project(p.id),/حذف شده/);assert.deepEqual(errors,[]);
  }finally{await browser?.close();if(app)await app.close();else await core.close();}
});

test('archive deletion rejects linked/outside trees before removing any file',()=>{
  const root=fixture(),archive=path.join(root,'archive'),outside=path.join(root,'source');fs.mkdirSync(archive);fs.mkdirSync(outside);const original=path.join(outside,'code.txt');fs.writeFileSync(original,'preserved');const first=path.join(archive,'first.txt');fs.writeFileSync(first,'retained on rejection');
  fs.symlinkSync(outside,path.join(archive,'junction'),process.platform==='win32'?'junction':'dir');
  assert.throws(()=>deleteDeliveryFiles(archive,[first,path.join(archive,'junction')]),/پیوند/);assert(fs.existsSync(first));assert.equal(fs.readFileSync(original,'utf8'),'preserved');assert.throws(()=>deleteDeliveryFiles(archive,[outside]),/فقط/);
});
