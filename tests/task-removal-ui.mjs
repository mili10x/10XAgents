// Private deterministic task records; actual authenticated server, DOM, persistence and file bytes.
// Does not dispatch AI accounts or claim provider acceptance.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {Orchestrator} from '../runtime/orchestrator.mjs';
import {startServer} from '../runtime/server.mjs';
const require=createRequire(import.meta.url),{chromium}=require('playwright');
const uiRoot=fileURLToPath(new URL('../UI/',import.meta.url));
test('remove through existing UI, retain files, reload and runtime restart',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-remove-ui-fixture-'));
  const engine={listAccounts:()=>[],close:async()=>{}};
  const options={dataRoot:root,storageRoot:path.join(root,'accounts'),engine,refreshInterval:0};
  let core=new Orchestrator(options),app,browser;
  try{
    const project=await core.action({action:'create_project',name:'[Private fixture] Task removal',path:root,goal:'UI fixture only',criteria:'Delete listing, retain record and output'});
    const task=core.makeTask(project,{title:'[Private fixture] Finished task',status:'failed',response:'Retained fixture report'});core.state.tasks.push(task);core.save();
    const output=path.join(root,'fixture-output.txt');fs.writeFileSync(output,'retained fixture output');
    app=await startServer({dataRoot:root,orchestrator:core,uiRoot});
    browser=await chromium.launch({channel:'chrome',headless:true});const context=await browser.newContext({viewport:{width:1247,height:1000}}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    assert.equal((await context.request.post(app.origin+'/api/action',{data:{action:'remove_task',taskId:task.id}})).status(),403);
    await page.goto(app.launch.url);await page.evaluate(id=>localStorage.setItem('10xagents-presentation-v1',JSON.stringify({view:'project',projectId:id,tab:'tasks'})),project.id);await page.reload();
    await page.locator(`[data-task="${task.id}"]`).click();await page.locator('[data-act="remove-task"]').click();await page.locator('[data-act="confirm-action"]').click();
    await page.locator(`[data-task="${task.id}"]`).waitFor({state:'detached'});assert.equal(await page.locator('.task-detail').count(),0);
    await page.reload();assert.equal(await page.locator(`[data-task="${task.id}"]`).count(),0);assert.equal(core.task(task.id).response,'Retained fixture report');assert.equal(fs.readFileSync(output,'utf8'),'retained fixture output');
    await app.close();app=null;core=new Orchestrator(options);app=await startServer({dataRoot:root,orchestrator:core,uiRoot});await page.goto(app.launch.url);
    assert(!core.snapshot().tasks.some(t=>t.id===task.id));assert.equal(core.task(task.id).response,'Retained fixture report');assert.equal(fs.readFileSync(output,'utf8'),'retained fixture output');assert.equal(core.state.taskRemovals.length,1);assert.deepEqual(errors,[]);
  }finally{await browser?.close();if(app)await app.close();else await core.close();}
});
