import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {startServer} from '../runtime/server.mjs';
const require=createRequire(import.meta.url),{chromium}=require('playwright');
const uiRoot=fileURLToPath(new URL('../UI/',import.meta.url));

test('authenticated browser can page history and preserve local project path',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-history-ui-'));
  const backend={owner:'10XAgents',mode:'in_process',version:'fixture',pid:123};
  const entries=Array.from({length:205},(_,i)=>({id:String(i),at:'2026-01-01T00:00:00',type:'info',message:`event ${i}`,siteId:'fixture'}));
  const accessClient={async listSites(){return {backend,sites:[{id:'fixture',name:'Fixture',localPath:'C:\\fixture-project',remotePath:'/',ftp:{},services:{},credentials:{}}]};},
    async action(input){
      if(input.action==='access_history' && input.attention){
        const at=new Date().toISOString(),attempt={at,type:'error',durationMs:825,remoteMs:700,received:null,sent:null,rpcIn:35,rpcOut:60};
        const request={operation:'ftp_read',durationMs:825,actor:'قاری',source:'MCP',harness:'Fixture harness',resource:'/a.txt',attempts:[attempt]};
        return {success:true,total:1,logs:[{id:'trace',at,siteId:'fixture',type:'error',message:'خواندن فایل',request}]};
      }
      if(input.action==='access_history')return {success:true,total:entries.length,offset:input.offset,logs:entries.slice(input.offset,input.offset+input.limit)};
      if(input.action==='access_network')return {success:true,adapters:[{id:'nic-fixture',name:'Fixture adapter',address:'192.0.2.5'}]};
      if(input.action==='access_select_network'){assert.equal(input.adapterId,'nic-fixture');return {success:true};}
      if(input.action==='access_legacy_sites')return {success:true,sites:[{id:'fixture',profile:{LocalPath:'C:\\old-project'}}]};
      if(input.action==='access_credentials')return {success:true,credentials:[{target:'10XAgents:fixture:ssh',username:'fixture-user',lastWritten:'2026-01-01T00:00:00Z'}]};
      if(input.action==='access_save_credential'){assert.equal(input.siteId,'fixture');assert.equal(input.kind,'custom');assert.equal(input.secret,'fixture-only-secret');return {success:true};}
      if(input.action==='access_clear_history'){assert.equal(input.confirm,'CLEAR');return {success:true,backupPath:'C:\\fixture-backup'};}
      if(input.action==='access_import_history')return {success:true,receipt:{lines:205,valid:205,invalid:0,sha256:'a'.repeat(64)}};
      if(input.action==='access_save_site'){assert.equal(input.site.localPath,'C:\\fixture-project');assert.equal(input.site.ssh.host,'ssh.fixture.invalid');assert.equal(input.site.database.name,'fixture-db');return {saved:true};}
      throw Error('Unexpected fixture action '+input.action);
    }};
  let app,browser;
  try{
    app=await startServer({dataRoot:root,accessClient,uiRoot});
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--no-proxy-server']});
    const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(app.launch.url);
    await page.locator('.event-row').first().waitFor();
    await page.getByRole('button',{name:'رویدادهای قدیمی‌تر'}).click();
    await page.locator('.event-main strong').filter({hasText:/^event 18$/}).waitFor();
    await page.getByRole('button',{name:'رویدادهای جدیدتر'}).click();
    await page.locator('.event-main strong').filter({hasText:/^event 0$/}).waitFor();
    await page.setViewportSize({width:320,height:700});
    await page.getByRole('button',{name:'نیاز به توجه'}).press('Enter');
    await page.locator('.trace-row > summary').press('Enter');
    await page.getByText('Fixture harness',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'نیاز به توجه'}).getAttribute('aria-pressed'),'true');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Expanded trace must fit a 320px viewport');
    await page.getByRole('button',{name:'نیاز به توجه'}).click();
    await page.locator('.event-main strong').filter({hasText:/^event 0$/}).waitFor();
    await page.setViewportSize({width:1280,height:800});
    const navAccess=page.getByRole('link',{name:'دسترسی سایت‌ها'});
    await navAccess.focus();
    await page.getByRole('tooltip').filter({hasText:'دسترسی سایت‌ها'}).waitFor();
    await navAccess.click();
    await page.locator('[data-act="access-refresh"]').click();await page.getByText('Fixture',{exact:true}).first().waitFor();
    await page.locator('details.action-menu:not([open]) > summary').click();await page.locator('[data-act="access-history"]').click();await page.getByText('event 0',{exact:true}).waitFor();
    await page.locator('[data-act="access-history-page"]').click();await page.getByText('event 100',{exact:true}).waitFor();
    await page.locator('[data-act="access-clear-history"]').click();await page.locator('#access-clear-confirm').fill('CLEAR');await page.locator('[data-act="access-clear-history-confirm"]').click();await page.getByText(/پشتیبان نگهداری شد/).waitFor();
    await page.locator('[data-act="close"]').first().click();
    await page.locator('[data-act="access-edit"]').first().click();assert.equal(await page.locator('#access-local').inputValue(),'C:\\fixture-project');
    await page.locator('#access-ssh-host').fill('ssh.fixture.invalid');await page.locator('#access-ssh-user').fill('fixture-user');await page.locator('#access-db-host').fill('db.fixture.invalid');await page.locator('#access-db-user').fill('fixture-user');await page.locator('#access-db-name').fill('fixture-db');await page.locator('[data-act="access-save"]').click();
    await page.locator('[data-act="access-credentials"]').click();await page.getByText('10XAgents:fixture:ssh').waitFor();await page.locator('[data-act="access-credential-new"]').click();await page.locator('#credential-kind').fill('custom');await page.locator('#credential-secret').fill('fixture-only-secret');await page.locator('[data-act="access-credential-save"]').click();
    await page.locator('details.action-menu:not([open]) > summary').click();await page.locator('[data-act="access-network"]').click();await page.selectOption('#access-network-adapter','nic-fixture');await page.locator('[data-act="access-network-save"]').click();
    await page.locator('details.action-menu:not([open]) > summary').click();await page.locator('[data-act="access-legacy-sites"]').click();await page.getByText(/old-project/).first().waitFor();await page.locator('[data-act="close"]').first().click();
    await page.locator('details.action-menu:not([open]) > summary').click();await page.locator('[data-act="access-import-history"]').click();await page.getByText(/یک کپی از تاریخچه/).waitFor();
    await page.locator('[data-act="close"]').first().click();await page.setViewportSize({width:320,height:700});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Access screen must fit a 320px viewport');
    await page.getByRole('link',{name:'اطلاعات پروژه‌ها'}).click();
    await page.getByRole('button',{name:'پروژه جدید'}).click();
    await page.locator('#project-name').fill('Fixture catalog');
    await page.locator('#project-path').fill(root);
    await page.locator('[name="siteId"]').selectOption('fixture');
    await page.locator('[name="goal"]').fill('Fixture goal');
    await page.locator('[data-act="project-save"]').click();
    await page.locator('[data-act="project-edit"]').click();
    assert.equal(await page.locator('[name="goal"]').inputValue(),'Fixture goal');
    assert.equal(await page.locator('[name="siteId"]').inputValue(),'fixture');
    assert.deepEqual(errors,[]);
  }finally{await browser?.close();if(app)await app.close();}
});
