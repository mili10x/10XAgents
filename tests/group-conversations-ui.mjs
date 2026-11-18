// Authenticated private UI fixture; all replies come from local deterministic providers.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {Orchestrator} from '../runtime/orchestrator.mjs';
import {startServer} from '../runtime/server.mjs';

const require=createRequire(import.meta.url),{chromium}=require('playwright');
const uiRoot=fileURLToPath(new URL('../UI/',import.meta.url));

test('group composer selects saved agents with checkboxes and renders both real provider replies',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-group-ui-'));
  const keys=[randomUUID(),randomUUID()],calls=[];
  const apiBridge={async call(action,payload={}){
    if(action==='api_status')return {activeKeyId:keys[0],configured:true,keys:keys.map((id,i)=>({id,name:'Account '+(i+1),provider:'openrouter',configured:true}))};
    if(action==='api_models')return {models:[{id:payload.keyId===keys[0]?'fixture/one':'fixture/two',name:'Fixture',inputModalities:['text'],supportedParameters:[]}]};
    assert.equal(action,'api_complete');calls.push(payload);if(payload.keyId===keys[0])await new Promise(resolve=>setTimeout(resolve,4200));return {model:payload.model,message:{role:'assistant',content:payload.keyId===keys[0]?'نظر بازبین':'نظر توسعه‌دهنده'},finishReason:'stop'};
  }};
  const core=new Orchestrator({dataRoot:root,engine:{listAccounts:()=>[],close:async()=>{}},refreshInterval:0});
  core.state.roles=[{id:'reviewer',name:'بازبین',description:'بررسی کیفیت',profileId:'api:'+keys[0],apiModel:'fixture/one'},{id:'developer',name:'توسعه‌دهنده',description:'راهکار فنی',profileId:'api:'+keys[1],apiModel:'fixture/two'}];core.save();
  let app,browser;
  try{
    app=await startServer({dataRoot:root,orchestrator:core,apiBridge,uiRoot});
    browser=await chromium.launch({channel:'chrome',headless:true,args:['--no-proxy-server']});
    const page=await browser.newPage({viewport:{width:1186,height:800}}),errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.goto(app.launch.url);await page.evaluate(()=>localStorage.setItem('10xagents-presentation-v1',JSON.stringify({view:'conversations'})));await page.reload();
    await page.locator('[data-act="chat-group-new"]').click();
    assert.equal(await page.locator('#group-form input[name="group-role"]').count(),2);
    if(process.env.TENX_GROUP_SCREENSHOT)await page.screenshot({path:process.env.TENX_GROUP_SCREENSHOT+'-contacts.png'});
    await page.locator('#group-form input[value="reviewer"]').check();await page.locator('#group-form input[value="developer"]').check();
    await page.locator('#group-title').fill('گروه بررسی');await page.locator('[data-act="chat-group-save"]').click();
    await page.locator('.chat-head h1').getByText('گروه بررسی').waitFor();
    assert.equal(await page.locator('.chat-account-picker').count(),0);assert.equal(await page.locator('.chat-model-picker').count(),0);
    await page.locator('#chat-text').fill('دیدگاهتان چیست؟');await page.locator('[data-act="chat-send"]').click();
    await page.getByText('نظر توسعه‌دهنده',{exact:true}).waitFor();
    assert.equal(await page.locator('.group-agent-message').first().locator('.group-agent-identity strong').innerText(),'توسعه‌دهنده');
    await page.getByText('نظر بازبین',{exact:true}).waitFor();
    assert.deepEqual(await page.locator('.group-agent-message .group-agent-identity strong').allInnerTexts(),['توسعه‌دهنده','بازبین']);
    assert.equal(await page.locator('.chat-message.user').count(),1);
    assert.equal(new Set(await page.locator('.group-agent-message').evaluateAll(items=>items.map(item=>item.dataset.messageId))).size,2);
    assert(await page.locator('.group-agent-message').first().evaluate(item=>getComputedStyle(item).backgroundColor!=='rgba(0, 0, 0, 0)'));
    if(process.env.TENX_GROUP_SCREENSHOT){await page.screenshot({path:process.env.TENX_GROUP_SCREENSHOT+'-desktop.png'});await page.setViewportSize({width:520,height:800});await page.screenshot({path:process.env.TENX_GROUP_SCREENSHOT+'-narrow.png'});}
    await page.setViewportSize({width:320,height:700});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Group chat must fit a 320px viewport');
    assert.equal(calls.length,2);assert.deepEqual(calls.map(c=>c.model).sort(),['fixture/one','fixture/two']);
    await page.locator('[data-act="chat-group-edit"]').click();assert.equal(await page.locator('#group-form input[name="group-role"]:checked').count(),2);
    assert.deepEqual(errors,[]);
  }finally{await browser?.close();if(app)await app.close();else await core.close();}
});
