// Private provider fixtures: actual authenticated HTTP/UI, Git worktrees and files.
// No external model calls; provider acceptance must be verified separately in Windows.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {Orchestrator,validatePlan} from '../runtime/orchestrator.mjs';
import {validateBrainDocument} from '../runtime/conversations.mjs';
import {validateAutonomousDocument} from '../runtime/autonomous-plan.mjs';
import {startServer} from '../runtime/server.mjs';
const require=createRequire(import.meta.url),{chromium}=require('playwright');
const gitEnv={...process.env,GIT_AUTHOR_NAME:'Private fixture',GIT_AUTHOR_EMAIL:'fixture@localhost',GIT_COMMITTER_NAME:'Private fixture',GIT_COMMITTER_EMAIL:'fixture@localhost'};
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

test('provider UI keeps Cline free CLI separate from API secrets and allows a custom compatible endpoint',async()=>{
  const dataRoot=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-provider-ui-')),keys=[],saved=[];
  const bridge={async call(action,payload={}){
    if(action==='api_status')return {configured:keys.length>0,activeKeyId:keys[0]?.id||null,keys};
    if(action==='api_save_key'){saved.push(payload);const key={id:randomUUID(),name:payload.name,provider:payload.provider,configured:true};keys.push(key);return {saved:true,id:key.id};}
    throw new Error('Unexpected fixture action '+action);
  }};
  const core=new Orchestrator({dataRoot,refreshInterval:0,engine:{listAccounts:()=>[],close:async()=>{}}});
  const app=await startServer({dataRoot,orchestrator:core,apiBridge:bridge,uiRoot:fileURLToPath(new URL('../UI/',import.meta.url))});
  core.apiAgent.cline.status=async()=>({ok:true,authenticationPresent:true});let browser;
  try{
    browser=await chromium.launch({channel:'chrome',headless:true,args:['--no-proxy-server']});const page=await browser.newPage({viewport:{width:1110,height:987}});await page.goto(app.launch.url);
    await page.locator('[data-view="api"]').click();await page.locator('[data-act="api-key-new"]').click();
    await page.locator('#api-key-name').fill('My Cline');await page.locator('#api-provider-trigger').click();await page.getByRole('option',{name:'Cline · مدل‌های رایگان از CLI رسمی',exact:true}).click();
    assert.equal(await page.locator('#api-secret-field').isVisible(),false);assert.equal(await page.locator('#api-key-secret').getAttribute('required'),null);assert.equal(await page.locator('#api-endpoint-field').isVisible(),false);
    await page.locator('[data-act="api-save"]').click();await page.waitForFunction(()=>!document.querySelector('dialog[open]'));assert.equal(saved[0].provider,'cline-cli');assert.equal(saved[0].key,'');
    await page.getByText('My Cline',{exact:true}).waitFor();assert(core.accounts().some(a=>a.name==='My Cline'&&a.provider==='cline-cli'));
    await page.locator('[data-act="api-key-new"]').click();await page.locator('#api-key-name').fill('My compatible API');await page.locator('#api-provider-trigger').click();await page.getByRole('option',{name:'API سازگار با OpenAI',exact:true}).click();
    assert.equal(await page.locator('#api-secret-field').isVisible(),true);assert.equal(await page.locator('#api-endpoint-field').isVisible(),true);
    await page.locator('#api-base-url').fill('https://example.invalid/v1/');await page.locator('#api-key-secret').fill('PRIVATE_UI_FIXTURE');await page.locator('[data-act="api-save"]').click();await page.waitForFunction(()=>!document.querySelector('dialog[open]'));
    assert.equal(saved[1].provider,'openai-compatible');assert.equal(saved[1].baseUrl,'https://example.invalid/v1/');assert.equal(saved[1].freeOnly,true);assert.equal(keys.length,2);
    assert.equal(await page.getByText('PRIVATE_UI_FIXTURE',{exact:true}).count(),0);
  }finally{await browser?.close();await app.close();}
});

test('role and plan counts have no fixed application cap; dependency validation still applies',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-role-count-'));
  const roles=Array.from({length:80},(_,i)=>({id:'role-'+i,name:'Role '+i,description:'Scoped work',profileId:'native'}));
  const core=new Orchestrator({dataRoot:root,refreshInterval:0,engine:{listAccounts:()=>[{profileId:'native',appKind:'codex',loggedIn:true}],close:async()=>{}}});
  try{await core.action({action:'save_roles',roles});assert.equal(core.state.roles.length,80);
    const tasks=Array.from({length:40},(_,i)=>({id:'task-'+i,title:'Feature '+i,description:'Distinct scoped feature '+i,roleId:roles[i].id,dependsOn:i===39?Array.from({length:39},(_,j)=>'task-'+j):[],allowedPaths:['docs/task-'+i+'.txt'],acceptance:['Actual requested output']}));
    assert.equal(validatePlan({summary:'Large actual plan',tasks},roles).tasks.length,40);
    const chatTasks=tasks.map(({roleId,...t})=>({...t,profileId:'native'}));assert.equal(validateBrainDocument({reply:'Plan',delegation:{goal:'Goal',criteria:'Criteria',tasks:chatTasks}},[{id:'native',loggedIn:true}]).delegation.tasks.length,40);
    const agents=roles.map(r=>({id:r.id,name:r.name,role:'Developer',description:r.description,profileId:r.profileId}));
    assert.equal(validateAutonomousDocument({reply:'Plan',delegation:{goal:'Goal',criteria:'Criteria',executionMode:'collaborative',agents,tasks:tasks.map(t=>{const {roleId,...fields}=t;return {...fields,profileId:'native',agentId:roleId,output:{kind:'file',path:t.allowedPaths[0]}}})}},{eligibleProfiles:['native'],independentVariants:false},{names:[]}).delegation.tasks.length,40);
    assert.throws(()=>validatePlan({summary:'Invalid cycle',tasks:tasks.map((t,i)=>i===0?{...t,dependsOn:['task-39']}:t)},roles),/cycle/);
  }finally{await core.close();}
});

test('named API account: UI role, exact key/model, governed isolation, delivery and restart',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-api-roles-')),source=path.join(root,'source'),dataRoot=path.join(root,'data');fs.mkdirSync(source);
  const git=args=>execFileSync('git',['-c',`safe.directory=${source}`,'-c','core.hooksPath=NUL','-C',source,...args],{encoding:'utf8',windowsHide:true,env:gitEnv}).trim();
  fs.writeFileSync(path.join(source,'README.md'),'Private API role fixture\n');git(['init']);git(['add','.']);git(['commit','-m','Private fixture']);const original=git(['rev-parse','HEAD']);
  const first=randomUUID(),second=randomUUID();let active=first,completions=0,plannerSends=0,providerError=null;
  const roles=Array.from({length:8},(_,i)=>({id:i?'native-'+i:'cos',name:i?'Native '+i:'CoS',description:'Private fixture role',profileId:'native'}));
  const bridge={async call(action,payload={}){
    if(action==='api_status')return {configured:true,activeKeyId:active,keys:[{id:first,name:'API Key One',configured:true},{id:second,name:'API Key Two',configured:true}]};
    if(action==='api_models')return {models:[{id:'fixture/free',name:'Fixture tool model',supportedParameters:['tools'],inputModalities:['text']},{id:'fixture/text',name:'Text only',supportedParameters:[]}]};
    assert.equal(action,'api_complete');assert.equal(payload.keyId,second);assert.equal(payload.model,'fixture/free');active=first;completions++;
    if(providerError)throw new Error(providerError);
    return completions===1?{message:{role:'assistant',content:null,tool_calls:[{id:'write',type:'function',function:{name:'write_file',arguments:JSON.stringify({path:'result.txt',content:'Actual isolated API role file'})}}]}}:
      {message:{role:'assistant',content:null,tool_calls:[{id:'finish',type:'function',function:{name:'finish_task',arguments:JSON.stringify({summary:'Private fixture output submitted; quality not accepted.'})}}]}};
  }};
  let core=new Orchestrator({dataRoot,refreshInterval:0,engine:{listAccounts:()=>[{profileId:'native',name:'Native account',appKind:'codex',loggedIn:true}],close:async()=>{},async sendTask(input){assert.equal(input.profileId,'native');plannerSends++;const role=core.state.roles.find(r=>r.profileId==='api:'+second);return {status:'response_ready',response:JSON.stringify({readiness:'ready',blockers:[],summary:'Write one bounded output file',tasks:[{id:'write',title:'Write fixture',description:'Write result.txt with a short result',roleId:role.id,dependsOn:[],allowedPaths:['result.txt'],acceptance:['The actual output file exists']}]})};}}});
  let app,browser;
  try{
    await core.action({action:'save_roles',roles});
    app=await startServer({dataRoot,orchestrator:core,apiBridge:bridge,uiRoot:fileURLToPath(new URL('../UI/',import.meta.url))});
    const unauthorized=await fetch(app.origin+'/api/state');assert.equal(unauthorized.status,403);
    browser=await chromium.launch({channel:'chrome',headless:true,args:['--no-proxy-server']});const page=await browser.newPage({viewport:{width:1110,height:987}});await page.goto(app.launch.url);
    await page.locator('[data-view="roles"]').click();await page.locator('[data-act="new-role"]').click();
    await page.locator('#role-name').fill('API Developer');await page.locator('#role-description').fill('Write a bounded private fixture output');
    await page.locator('#role-account-trigger').click();await page.getByRole('option',{name:'API Key Two · openrouter',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('#role-api-model')?.options.length===2);
    await page.locator('#role-api-model-trigger').click();await page.getByRole('option',{name:'Fixture tool model',exact:true}).click();
    await page.locator('[data-act="save-role"]').click();await page.waitForFunction(()=>!document.querySelector('dialog[open]'));
    const role=core.state.roles.find(r=>r.name==='API Developer');assert.equal(core.state.roles.length,9);assert.equal(role.profileId,'api:'+second);assert.equal(role.apiModel,'fixture/free');
    await assert.rejects(core.action({action:'save_roles',roles:core.state.roles.map(r=>r.id===role.id?{...r,apiModel:'fixture/text'}:r)}),/مدل مجاز/);assert.equal(core.state.roles.find(r=>r.id===role.id).apiModel,'fixture/free');
    const project=await core.action({action:'create_project',name:'[Private fixture] API role',path:source,goal:'Write result.txt',criteria:'Isolated file output'});
    await core.action({action:'plan',projectId:project.id,profileId:'native'});await Promise.all([...core.pending]);assert.equal(plannerSends,1);assert.equal(project.plan.status,'ready');
    const task=core.state.tasks.find(t=>t.projectId===project.id&&t.roleId===role.id);assert.equal(task.apiKeyId,second);assert.equal(task.apiModel,'fixture/free');
    await core.action({action:'approve_plan',projectId:project.id,version:project.plan.version});await core.action({action:'start',projectId:project.id});
    for(let i=0;i<200&&['ready','preparing','running'].includes(task.status);i++)await wait(50);
    assert.equal(task.status,'response_ready',task.error);assert.equal(task.successVerified,false);assert.equal(core.apiDeliveryVerified(task),true);assert.equal(task.nativeReceipt,undefined);
    assert.equal(fs.readFileSync(path.join(task.executionPath,'result.txt'),'utf8'),'Actual isolated API role file');assert.equal(fs.existsSync(path.join(source,'result.txt')),false);assert.equal(git(['rev-parse','HEAD']),original);assert.equal(git(['status','--porcelain']),'');
    const record=core.apiAgent.roleRecord(task);assert.equal(record.apiKeyId,second);assert.equal(core.apiAgent.output(record.id).contentType,'application/zip');
    await core.apiAgent.executeRole(task);assert.equal(completions,2,'same request must not be resent');
    // A new explicit request fails honestly on quota; no replacement key/model or native worker.
    providerError='OpenRouter HTTP 429 free-models-per-day';const failed=core.makeTask(project,{...core.executionBinding(core.account('api:'+second),role.id),profileId:'api:'+second,provider:'openrouter',roleId:role.id,title:'Private quota fixture',prompt:'Write result.txt',allowedPaths:['result.txt'],status:'running',attemptId:randomUUID()});
    const assignment=await core.worktrees.prepareAssignment({projectPath:source,runId:project.run.runId,assignmentId:failed.attemptId,owner:failed.profileId,taskMode:'isolated-write'});Object.assign(failed,{executionPath:assignment.worktreePath,branch:assignment.branch,baseCommit:assignment.snapshotCommit});core.state.tasks.push(failed);await core.dispatch(failed,{});
    assert.equal(failed.status,'failed');assert.match(failed.error,/429/);assert.equal(completions,3);assert.equal(failed.successVerified,false);assert.equal(plannerSends,1);assert.equal(fs.existsSync(path.join(failed.executionPath,'result.txt')),false);
    await browser.close();browser=null;await app.close();app=null;
    core=new Orchestrator({dataRoot,refreshInterval:0,engine:{listAccounts:()=>[{profileId:'native',appKind:'codex',loggedIn:true}],close:async()=>{}}});app=await startServer({dataRoot,orchestrator:core,apiBridge:bridge});await core.apiAgent.refreshAccounts(true);await core.refresh();assert.equal(core.state.roles.find(r=>r.id===role.id).apiModel,'fixture/free');assert.equal(core.task(task.id).apiKeyId,second);assert.equal(core.task(task.id).status,'response_ready');assert.equal(completions,3);
  }finally{await browser?.close();if(app)await app.close();else await core.close();}
});
