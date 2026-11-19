import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {Orchestrator} from '../runtime/orchestrator.mjs';
import {startServer} from '../runtime/server.mjs';
import {TaskAccess,siteChoice,taskReadTool} from '../runtime/task-access.mjs';
import {ConversationManager} from '../runtime/conversations.mjs';

const site = {id:'fixture',name:'Fixture',domain:'fixture.invalid',remotePath:'/public_html',
  database:{name:'fixture_db',user:'fixture_user'}};
const operations = ['ftp.list','ftp.read','cpanel.domain','database.schema','database.privileges'];
const projectId='fixture-project', coordinator='fixture-coordinator';
const model='fixture/primary', requestedDir='/public_html', requestedFile='/public_html/release.txt';
const makeScope=(revision,profileId,delegates=[])=>({projectId,profileId,model,siteId:site.id,revision,minutes:30,
  operations,directories:[requestedDir],files:[requestedFile],delegates});
const toolArgs=(operation,more={})=>({siteId:site.id,operation,...more});
const deferred=()=>Promise.withResolvers();

test('scoped authority rechecks actor, project, site revision and task before dispatch and delivery',async()=>{
  const request={projectId,requestId:randomUUID(),conversationId:randomUUID(),profileId:coordinator,model,status:'running'};
  const conversation={id:request.conversationId,profileId:coordinator,projectId,model};
  const message={},calls=[],role={id:'reader',profileId:'api:key',apiModel:'fixture/reader',enabled:true};
  const record={roleId:role.id,profileId:role.profileId,model:role.apiModel,id:randomUUID(),projectId,conversationId:conversation.id,
    requestId:request.requestId,apiKeyId:'key',status:'running'};
  let clock=1000,version=0,currentSite=site,read=async()=>({success:true,items:[],truncated:false});
  const manager={orchestrator:{state:{roles:[role]},project:id=>assert.equal(id,projectId)},siteVersion:()=>[0,version],
    apiAgent:{records:new Map([[record.id,record]])},taskAccess:new Map(),accessClient:{
      listSites:async()=>({sites:[currentSite]}),action:async input=>{calls.push(input);return read();}},
    conversation:()=>conversation,current:()=>request,account:()=>({loggedIn:true,kind:'api'}),message:()=>message,save(){}};
  const scope=makeScope(siteChoice(site,[0,version]).revision,coordinator,[{id:role.id,profileId:role.profileId,model:role.apiModel}]);
  const grant=await TaskAccess.approve({scope,request,manager,now:()=>clock});manager.taskAccess.set(request,grant);
  const args=toolArgs('ftp.list',{remotePath:requestedDir});
  await grant.read(args);await grant.read(args,record);assert.equal(calls.length,2);
  for(const invalid of [{...args,siteId:'other'},{...args,operation:'ftp.delete'},{...args,remotePath:'/elsewhere'},
    {...args,remotePath:'/public_html/../outside'},{...args,agentId:'user-controlled-secret'},
    toolArgs('ftp.read',{remotePath:requestedDir}),toolArgs('database.schema',{remotePath:requestedDir})])
    await assert.rejects(grant.read(invalid));
  await assert.rejects(grant.read(args,{...record}));
  role.enabled=false;await assert.rejects(grant.read(args,record));role.enabled=true;
  conversation.projectId='other';await assert.rejects(grant.read(args));conversation.projectId=projectId;
  currentSite={...site,domain:'changed.invalid'};await assert.rejects(grant.read(args));currentSite=site;
  version++;await assert.rejects(grant.read(args));version--;
  request.stopRequested=true;await assert.rejects(grant.read(args));request.stopRequested=false;
  clock=grant.receipt.expiresAt;await assert.rejects(grant.read(args));clock=2000;
  scope.operations.push('ftp.delete');assert(!grant.receipt.operations.includes('ftp.delete'));
  await assert.rejects(TaskAccess.approve({scope,request,manager}));scope.operations.pop();
  await assert.rejects(TaskAccess.approve({scope:{...scope,files:['/public_html/wp-config.php']},request,manager}));
  await assert.rejects(TaskAccess.approve({scope:{...scope,profileId:'other'},request,manager}));
  await assert.rejects(TaskAccess.approve({scope:{...scope,directories:['/public_html_other']},request,manager}),/registered site root/);
  assert.equal(calls.length,2);
  const started=deferred(),release=deferred();
  read=()=>{started.resolve();return release.promise;};
  const inFlight=grant.read(args);await started.promise;grant.receipt.revokedAt=clock;
  release.resolve({success:true,items:[{name:'private-result',size:1}],truncated:false});
  await assert.rejects(inFlight);await assert.rejects(grant.read(args));assert.equal(calls.length,3);
  assert(!JSON.stringify(message.accessActivity).includes('private-result'));
  assert(!JSON.stringify(message.accessActivity).includes('user-controlled-secret'));
  assert(message.accessActivity.every(e=>e.grantId===grant.receipt.id&&e.requestId===request.requestId));
  assert.equal(message.accessActivity[1].agentId,record.id);
  grant.receipt.revokedAt=null;
  read=async()=>({success:true,file:{remotePath:requestedFile,content:'{"password":"fixture-private-data"}'}});
  await assert.rejects(grant.read(toolArgs('ftp.read',{remotePath:requestedFile})),/credential-like/);
  assert(!JSON.stringify(message.accessActivity).includes('fixture-private-data'));
  manager.taskAccess.clear();await assert.rejects(grant.read(args));
});

test('approved UI send serves the coordinator and two selected API role executions through authenticated HTTP and the access IPC interface', {timeout:90000}, async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-task-scope-'));
  const roles=['one','two'].map(name=>({id:name,name,profileId:'api:'+randomUUID(),apiModel:'fixture/'+name,enabled:true}));
  const primaryKey=randomUUID(),keys=[primaryKey,...roles.map(role=>role.profileId.slice(4))];
  const fullSite={...site,services:{ftp:true,cpanel:true,database:true},ftp:{password:'fixture-secret'}};
  const backend={owner:'10XAgents',mode:'in_process',pid:process.pid},calls=[],observed=[],rounds=new Map();
  const arrived=deferred(),release=deferred(), readArgs=(name,args)=>({id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}});
  const callsMessage=(list,modelId)=>({model:modelId,message:{role:'assistant',tool_calls:list},finishReason:'tool_calls'});
  const done=(text,modelId)=>({model:modelId,text,message:{role:'assistant',content:text},finishReason:'stop'});
  const accessBridge={async call(action,args){
    if(action==='access_sites')return {backend,sites:[fullSite,{id:'other',name:'Other account site'}]};
    calls.push({action,args});assert.equal(args.siteId,site.id);
    if(action==='access_ftp_list')return {backend,success:true,count:1,items:[{name:'release.txt',size:4,directory:false,internal:'fixture-secret'}]};
    if(action==='access_ftp_read')return {backend,success:true,file:{content:'safe fixture',remotePath:requestedFile,bytes:12,sha256:createHash('sha256').update('safe fixture').digest('hex')}};
    assert.equal(action,'access_site_metadata');
    const metadata={'cpanel.domain':{domain:site.domain,type:'main_domain'},'database.schema':{schema:'fixture_db',diskBytes:12},
      'database.privileges':{schema:'fixture_db',user:'fixture_user',privileges:['SELECT']}}[args.operation];
    return {backend,success:true,metadata:{...metadata,extra:'fixture-secret'}};
  }};
  const apiBridge={async call(action,payload){
    if(action==='api_status')return {configured:true,activeKeyId:primaryKey,keys:keys.map((id,i)=>({id,name:i?'Reader '+i:'Coordinator',provider:'openrouter',configured:true}))};
    const modelId=payload.keyId===primaryKey?model:roles.find(role=>role.profileId==='api:'+payload.keyId)?.apiModel;
    if(action==='api_models')return {models:[{id:modelId,name:modelId,inputModalities:['text'],supportedParameters:['tools']}]};
    assert.equal(action,'api_complete');assert.equal(payload.model,modelId);assert.equal(payload.verifyModel,true);
    observed.push(...payload.messages.filter(m=>m.role==='tool').map(m=>m.content));
    const round=rounds.get(modelId)||0;rounds.set(modelId,round+1);
    if(modelId===model){
      assert.deepEqual(payload.tools.map(t=>t.function.name),[taskReadTool,'tenx_api_task']);
      if(!round)return callsMessage([readArgs(taskReadTool,toolArgs('ftp.list',{remotePath:requestedDir})),
        ...roles.map(role=>readArgs('tenx_api_task',{roleId:role.id,model:role.apiModel,prompt:'Read assigned fixture',write:false,allowedPaths:[]}))],modelId);
      arrived.resolve();await release.promise;return done('Scoped fixture complete',modelId);
    }
    assert.deepEqual(payload.tools.map(t=>t.function.name),[taskReadTool]);
    if(round)return done('Read complete',modelId);
    const ops=modelId===roles[0].apiModel?[toolArgs('ftp.read',{remotePath:requestedFile}),toolArgs('cpanel.domain')]:[toolArgs('database.schema'),toolArgs('database.privileges')];
    return callsMessage(ops.map(args=>readArgs(taskReadTool,args)),modelId);
  }};
  const core=new Orchestrator({dataRoot:root,refreshInterval:0,engine:{listAccounts:()=>[],close:async()=>{}}});
  core.state.roles.push(...roles);core.state.projects.push({id:projectId,name:'Fixture Project',path:root,goal:'Test',criteria:'Fixture'});
  const app=await startServer({dataRoot:root,orchestrator:core,accessBridge,apiBridge,uiRoot:fileURLToPath(new URL('../UI/',import.meta.url))});
  let browser;
  try{
    const jsonHeaders={'content-type':'application/json',Origin:app.origin};
    const opts={method:'POST',headers:jsonHeaders,body:JSON.stringify({action:'conversation_access_options'})};
    assert.equal((await fetch(app.origin+'/api/action',opts)).status,403);
    const {chromium}=createRequire(import.meta.url)('playwright');
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--no-proxy-server']});
    const page=await browser.newPage(),bodies=[];page.setDefaultTimeout(8000);
    page.on('request',req=>{if(req.url().endsWith('/api/action')&&req.postData())bodies.push(req.postDataJSON());});
    await page.goto(app.launch.url);await page.locator('[data-act="folder-new-chat"][data-project-id="'+projectId+'"]').click();
    await page.locator('#chat-account-choice option[value="api:'+primaryKey+'"]').waitFor({state:'attached'});
    await page.selectOption('#chat-account-choice','api:'+primaryKey);
    await page.locator('#chat-model-choice option[value="'+model+'"]').waitFor({state:'attached'});
    await page.selectOption('#chat-model-choice',model);
    assert.equal(await page.locator('#chat-project').inputValue(),projectId);
    await page.locator('#chat-text').fill('Read fixture site for the selected project');
    await page.locator('[data-act="chat-access-scope"]').click();
    await page.selectOption('#grant-site',site.id);await page.fill('#grant-dirs',requestedDir);await page.fill('#grant-files',requestedFile);
    for(const input of await page.locator('#task-access-form input[type="checkbox"]').all())await input.check();
    await page.locator('[data-act="chat-access-submit"]').click();
    await page.waitForFunction(()=>document.querySelector('[data-act="chat-access-revoke"]'),undefined,{timeout:12000});
    await Promise.race([arrived.promise,new Promise((_,reject)=>{const t=setTimeout(()=>reject(Error('Subagents did not reach final provider round')),10000);t.unref();})]);
    const send=bodies.find(b=>b.action==='conversation_send');
    assert.equal(bodies.filter(b=>b.action==='conversation_send').length,1);
    assert.deepEqual(send.accessScope.operations,operations);
    const request=app.conversations.state.requests.at(-1),c=app.conversations.conversation(request.conversationId),grant=app.conversations.taskAccess.get(request);
    assert.equal(c.messages.at(-1).accessActivity.length,5);
    assert.equal(new Set(c.messages.at(-1).accessActivity.map(e=>e.agentId)).size,3);
    assert.equal(new Set(c.messages.at(-1).accessActivity.map(e=>e.grantId)).size,1);
    assert.deepEqual(c.messages.at(-1).accessActivity.map(e=>e.operation),operations);
    assert(observed.some(v=>v.includes('safe fixture')));assert(observed.some(v=>v.includes('SELECT')));
    assert(!observed.some(v=>v.includes('fixture-secret')||v.includes('Other account site')));
    const cookie=(await page.context().cookies())[0];
    const post=async(body,origin=app.origin)=>fetch(app.origin+'/api/action',{...opts,headers:{...jsonHeaders,Origin:origin,Cookie:cookie.name+'='+cookie.value},body:JSON.stringify(body)});
    assert.equal((await post(send,'https://other.invalid')).status,403);
    assert.equal((await (await post(send)).json()).data.duplicate,true);
    assert.equal((await post({...send,accessScope:{...send.accessScope,files:['/different']}})).status,409);
    assert.equal((await post({action:'access_site_metadata',siteId:site.id,operation:'cpanel.domain'})).status,400);
    const restartRoot=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-task-restart-'));
    fs.copyFileSync(path.join(root,'conversations.json'),path.join(restartRoot,'conversations.json'));
    const restarted=new ConversationManager({orchestrator:core,dataRoot:restartRoot});
    const old=restarted.conversation(c.id),oldRequest=restarted.current(old);
    assert.equal(oldRequest.status,'unknown_delivery');
    await assert.rejects(restarted.handleTool(old,oldRequest,{threadId:oldRequest.threadId,turnId:oldRequest.turnId,tool:taskReadTool,arguments:toolArgs('database.schema')}));
    await restarted.close();
    await assert.rejects(grant.read(toolArgs('ftp.list',{siteId:'other',remotePath:requestedDir})));
    await page.locator('[data-act="chat-access-revoke"]').click();
    await page.getByText(/مجوز این کار.*لغوشده/).waitFor();
    await assert.rejects(grant.read(toolArgs('database.schema')));
    release.resolve();await Promise.all([...app.conversations.pending]);
    assert.equal(calls.length,5);assert.equal(c.status,'idle');
    const persisted=JSON.parse(fs.readFileSync(path.join(root,'conversations.json'),'utf8'));
    assert(!JSON.stringify(persisted).includes('fixture-secret'));
    assert(!JSON.stringify(persisted).includes('tenx_session='));
    const audit=persisted.conversations[0].messages.at(-1).accessActivity;
    assert(audit.every(e=>e.projectId===projectId&&e.requestId===send.requestId));
    assert(!JSON.stringify(audit).includes('safe fixture'));
    const restored=new ConversationManager({orchestrator:core,dataRoot:root});
    assert.equal(restored.taskAccess.size,0);
    assert.equal(restored.state.conversations[0].messages.at(-1).accessGrant.id,grant.receipt.id);
    await restored.close();
  }finally{release.resolve();await browser?.close();await app.close();}
});
