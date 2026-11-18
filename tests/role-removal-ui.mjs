// Private deterministic role deletion records; no model dispatch or external account use.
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

test('role deletion is authenticated, retains history, invalidates plans and permits zero roles',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-role-removal-'));
  const engine={listAccounts:()=>[],close:async()=>{}};
  const options={dataRoot:root,storageRoot:path.join(root,'accounts'),engine,refreshInterval:0};
  let core=new Orchestrator(options),app,browser;
  try{
    const project=await core.action({action:'create_project',name:'[Private fixture] Role removal',path:root,goal:'Remove an agent definition',criteria:'Keep historical records'});
    project.plan={version:1,approved:true,status:'ready',summary:'Private fixture',tasks:[{id:'queued',title:'Queued work',roleId:'coder'}]};
    project.scheduler={enabled:true};
    const historical=core.makeTask(project,{title:'Historical developer output',roleId:'coder',status:'failed',response:'Historical response remains'});
    const queued=core.makeTask(project,{title:'Undispatched plan work',roleId:'coder',status:'ready'});
    core.state.tasks.push(historical,queued);
    const retainedFile=path.join(root,'historical-output.txt');fs.writeFileSync(retainedFile,'retained historical bytes');core.save();

    app=await startServer({dataRoot:root,orchestrator:core,uiRoot});
    assert.equal((await fetch(app.origin+'/api/action',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'remove_role',roleId:'coder'})})).status,403);
    browser=await chromium.launch({channel:'chrome',headless:true,args:['--no-proxy-server']});
    const context=await browser.newContext({viewport:{width:1186,height:987}}),page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.goto(app.launch.url);await page.evaluate(()=>localStorage.setItem('10xagents-presentation-v1',JSON.stringify({view:'roles'})));await page.reload();

    const removeCoder=page.locator('[data-act="remove-role"][data-role-id="coder"]');await removeCoder.waitFor();await removeCoder.click();
    await page.getByRole('heading',{name:'حذف ایجنت'}).waitFor();assert.match(await page.locator('#role-delete-form').innerText(),/سابقه.*حفظ/);
    await page.locator('[data-act="remove-role-confirm"]').click();await removeCoder.waitFor({state:'detached'});
    assert(!core.state.roles.some(role=>role.id==='coder'));assert.equal(core.task(historical.id).response,'Historical response remains');assert.equal(core.task(queued.id).status,'cancelled');
    assert.equal(project.plan.status,'invalidated');assert.equal(project.plan.approved,false);assert.equal(project.scheduler.enabled,false);assert.equal(fs.readFileSync(retainedFile,'utf8'),'retained historical bytes');

    const reviewer=core.state.roles.find(role=>role.id==='reviewer');
    const activeTask=core.makeTask(project,{title:'Active reviewer work',roleId:reviewer.id,status:'running',attemptId:'private-running-fixture'});core.state.tasks.push(activeTask);core.save();
    await page.locator('[data-act="refresh"]').click();await page.locator('[data-act="remove-role"][data-role-id="reviewer"]').click();
    assert.equal(await page.locator('[data-act="remove-role-confirm"]').isDisabled(),true);assert.match(await page.locator('#role-delete-form').innerText(),/فعال یا نامشخص/);
    const activeDeleteStatus=await page.evaluate(async roleId=>(await fetch('/api/action',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'remove_role',roleId})})).status,'reviewer');
    assert.equal(activeDeleteStatus,409);
    await page.getByRole('button',{name:'انصراف'}).click();activeTask.status='failed';activeTask.attemptId=null;core.save();await page.locator('[data-act="refresh"]').click();

    for(const roleId of ['reviewer','cos']){
      const button=page.locator(`[data-act="remove-role"][data-role-id="${roleId}"]`);await button.click();await page.locator('[data-act="remove-role-confirm"]').click();await button.waitFor({state:'detached'});
    }
    assert.equal(core.state.roles.length,0);await page.reload();await page.getByText('هنوز نقشی ثبت نشده است. حساب واقعی را به نقش تخصیص دهید.').waitFor();assert.deepEqual(errors,[]);

    await browser.close();browser=null;await app.close();app=null;core=new Orchestrator(options);
    assert.equal(core.state.roles.length,0);assert.equal(core.task(historical.id).response,'Historical response remains');assert.equal(fs.readFileSync(retainedFile,'utf8'),'retained historical bytes');
  }finally{await browser?.close();if(app)await app.close();else await core.close();}
});
