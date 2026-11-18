// Deterministic provider fixtures verify local permissions/persistence, not live model quality.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {ApiAgent,apiProjectPath,apiBrainTools} from '../runtime/api-agent.mjs';
import {WorktreeManager} from '../runtime/worktrees.mjs';
import {validateBrainDocument} from '../runtime/conversations.mjs';
import {startServer} from '../runtime/server.mjs';

test('API task freezes the selected key before default changes during catalog read',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-api-key-choice-'));let active='first',sent;
  const bridge={async call(action,payload){if(action==='api_status')return {configured:true,activeKeyId:active,keys:[{id:'first',configured:true},{id:'second',configured:true}]};if(action==='api_models'){assert.equal(payload.keyId,'first');active='second';return {models:[{id:'fixture/free',supportedParameters:[]}]};}sent=payload.keyId;return {message:{role:'assistant',content:'Fixture response'},finishReason:'stop'};}};
  const agent=new ApiAgent({bridge,orchestrator:{dataRoot:root}}),request={requestId:randomUUID(),threadId:'fixture',turnId:'fixture',assistantMessageId:randomUUID()};
  const result=await agent.execute({threadId:'fixture',turnId:'fixture',callId:'fixture',tool:'tenx_api_task',arguments:{model:'fixture/free',prompt:'Fixture only',write:false,allowedPaths:[]}},{conversation:{id:randomUUID(),messages:[]},request});assert.equal(sent,'first');assert.equal(result.apiKeyId,'first');assert.equal(active,'second');
});

test('explicit file submission checks real syntax and finishes without another provider message; failed partial files remain downloadable',{skip:process.platform!=='win32'},async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-api-submit-')),source=path.join(root,'source');fs.mkdirSync(source);
  const git=args=>execFileSync('git',['-c','core.hooksPath=NUL','-C',source,...args],{encoding:'utf8',env:{...process.env,GIT_AUTHOR_NAME:'Fixture',GIT_AUTHOR_EMAIL:'fixture@localhost',GIT_COMMITTER_NAME:'Fixture',GIT_COMMITTER_EMAIL:'fixture@localhost'}});
  git(['init']);fs.writeFileSync(path.join(source,'README.md'),'Fixture only');git(['add','.']);git(['commit','-m','Fixture']);
  const worktrees=new WorktreeManager({root:path.join(root,'worktrees')}),project={id:randomUUID(),path:source};let calls=0,partialMode=false;
  const tool=(name,args)=>({message:{role:'assistant',content:null,tool_calls:[{id:'fixture-'+calls,type:'function',function:{name,arguments:JSON.stringify(args)}}]},finishReason:'tool_calls'});
  const bridge={async call(action){if(action==='api_status')return {configured:true};if(action==='api_models')return {models:[{id:'fixture/free',supportedParameters:['tools']}]};calls++;
    if(partialMode){if(calls===1)return tool('write_file',{path:'app.js',content:'const retained = 1;'});throw Error('Fixture empty provider response');}
    if(calls===1)return tool('write_file',{path:'app.js',content:'const broken = ;'});if(calls===2)return tool('finish_task',{summary:'Must be rejected'});
    if(calls===3)return tool('write_file',{path:'app.js',content:'const corrected = 1;'});if(calls===4)return tool('finish_task',{summary:'Actual fixture files submitted'});throw Error('Unexpected final generation');
  }};
  const agent=new ApiAgent({bridge,orchestrator:{dataRoot:root,worktrees,project:()=>project}}),conversation={id:randomUUID(),projectId:project.id,autoRun:true,messages:[]};
  const run=()=>agent.execute({threadId:'fixture',turnId:'turn',callId:randomUUID(),tool:'tenx_api_task',arguments:{model:'fixture/free',prompt:'Fixture only',write:true,allowedPaths:['app.js']}},{conversation,request:{requestId:randomUUID(),threadId:'fixture',turnId:'turn',assistantMessageId:randomUUID()}});
  const submitted=await run();assert.equal(calls,4);assert.equal(submitted.status,'completed');assert.equal(submitted.finishReason,'tool_finish');assert.equal(submitted.text,'Actual fixture files submitted');assert(submitted.events.some(e=>e.tool==='finish_task'&&e.status==='failed'));assert.equal(agent.output(submitted.id).contentType,'application/zip');
  partialMode=true;calls=0;await assert.rejects(run(),/taskId=.*partialOutput=\/api/);const partial=agent.list().find(t=>t.status==='failed');assert(partial.url);assert.equal(partial.deliveryKind,'partial');assert.deepEqual(partial.changedFiles,['app.js']);assert.equal(agent.output(partial.id).contentType,'application/zip');const manifest=JSON.parse(fs.readFileSync(path.join(agent.root,partial.id+'-files','10XAgents-delivery.json'),'utf8'));assert.equal(manifest.status,'failed');assert.equal(manifest.qualityAcceptance,'not-recorded');
});
import {CodexConnection} from '../runtime/codex-client.mjs';

test('fixed API model is enforced from the recorded chat turn before any provider request',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-api-choice-'));let calls=0,actualModel;
  const bridge={async call(action,payload){calls++;if(action==='api_status')return {configured:true};if(action==='api_models')return {models:[{id:'fixture/one',supportedParameters:[]},{id:'fixture/two',supportedParameters:[]}]};actualModel=payload.model;return {message:{role:'assistant',content:'Explicit provider fixture'},finishReason:'stop'};}};
  const agent=new ApiAgent({bridge,orchestrator:{dataRoot:root}}),conversation={id:randomUUID(),apiModel:'fixture/two',autoRun:false,messages:[]},request={requestId:randomUUID(),threadId:'owned',turnId:'owned-turn',apiModel:'fixture/one',assistantMessageId:randomUUID()};
  const params={threadId:request.threadId,turnId:request.turnId,callId:'fixture',tool:'tenx_api_task',arguments:{model:'fixture/two',prompt:'Fixture request',write:false,allowedPaths:[]}};
  await assert.rejects(agent.execute(params,{conversation,request}),/fixed to API model fixture\/one/);assert.equal(calls,0);assert.equal(agent.list().length,0);
  const catalog=await agent.execute({...params,tool:'tenx_api_catalog'},{conversation,request});assert.deepEqual(catalog.models.map(model=>model.id),['fixture/one']);assert.equal(catalog.selectionMode,'fixed');
  const result=await agent.execute({...params,arguments:{...params.arguments,model:'fixture/one'}},{conversation,request});assert.equal(result.status,'completed');assert.equal(actualModel,'fixture/one');
  assert.deepEqual(apiBrainTools('fixture/one')[1].inputSchema.properties.model.enum,['fixture/one']);assert.equal(apiBrainTools()[1].inputSchema.properties.model.enum,undefined);
});

test('unknown API delivery blocks another model request in the same turn and survives restart',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-api-unknown-'));let calls=0;const bridge={async call(action){if(action==='api_status')return {configured:true};if(action==='api_models')return {models:[{id:'fixture/free',supportedParameters:[]}]};calls++;const error=new Error('Native API controller timed out');error.status=503;throw error;}};
  const core={dataRoot:root},agent=new ApiAgent({bridge,orchestrator:core}),conversation={id:randomUUID(),autoRun:false,messages:[]},request={requestId:randomUUID(),threadId:'owned',turnId:'turn',assistantMessageId:randomUUID()},params={threadId:'owned',turnId:'turn',callId:'one',tool:'tenx_api_task',arguments:{model:'fixture/free',prompt:'Fixture',write:false,allowedPaths:[]}};
  await assert.rejects(agent.execute(params,{conversation,request}),/timed out/);assert.equal(agent.list()[0].status,'unknown_delivery');await assert.rejects(agent.execute({...params,callId:'two'},{conversation,request}),/no automatic/);assert.equal(calls,1);const restored=new ApiAgent({bridge,orchestrator:core});assert.equal(restored.list()[0].status,'unknown_delivery');assert.equal((await restored.execute(params,{conversation,request})).status,'unknown_delivery');assert.equal(calls,1);
  const file=path.join(agent.root,agent.list()[0].id+'.json'),historical=JSON.parse(fs.readFileSync(file,'utf8'));historical.status='failed';historical.error='Error while copying content to a stream.';fs.writeFileSync(file,JSON.stringify(historical));const migrated=new ApiAgent({bridge,orchestrator:core});assert.equal(migrated.list()[0].status,'unknown_delivery');assert.equal(calls,1);
});

test('private HTTP accepts full long messages and still rejects missing session and wrong Origin',async()=>{
  const dataRoot=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-api-long-message-'));let received;
  const runtime={snapshot:()=>({ok:true}),close:async()=>{}},conversations={snapshot:()=>[],action:async input=>{received=input.text;return {receivedCharacters:input.text.length};},close:async()=>{}};
  const app=await startServer({dataRoot,orchestrator:runtime,conversationManager:conversations});
  try{const text='Long user message '.repeat(10000),body=JSON.stringify({action:'conversation_send',text});
    const post=async headers=>fetch(app.origin+'/api/action',{method:'POST',headers:{'Content-Type':'application/json',...headers},body});
    assert.equal((await post({Origin:app.origin})).status,403);const login=await fetch(app.launch.url,{redirect:'manual'}),Cookie=login.headers.get('set-cookie').split(';')[0];assert.equal((await post({Cookie,Origin:'https://foreign.invalid'})).status,403);
    const response=await post({Cookie,Origin:app.origin});assert.equal(response.status,200);assert.equal((await response.json()).data.receivedCharacters,text.length);assert.equal(received,text);
  }finally{await app.close();}
});

test('registered dynamic API tools reply over the actual protocol shape; other server requests remain denied',async()=>{
  const connection=new CodexConnection({engine:{},profileId:'fixture'}),outgoing=[];connection.write=message=>outgoing.push(message);connection.toolHandler=async params=>({tool:params.tool,actualFixture:true});
  connection.handleRequest({id:'tool',method:'item/tool/call',params:{tool:'tenx_api_catalog'}});await new Promise(resolve=>setImmediate(resolve));assert.equal(outgoing[0].result.success,true);assert.equal(outgoing[0].result.contentItems[0].type,'inputText');
  connection.handleRequest({id:'deny',method:'unknown/action',params:{}});assert.equal(outgoing.at(-1).error.code,-32601);
});

test('API writer fixture uses real isolated Git worktree, records tools/output and rejects scope/secret paths',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-api-fixture-')),source=path.join(root,'source');fs.mkdirSync(source);fs.writeFileSync(path.join(source,'README.md'),'API fixture context\n');
  const git=args=>execFileSync('git',['-c',`safe.directory=${source}`,'-c','core.hooksPath=NUL','-C',source,...args],{encoding:'utf8',windowsHide:true,env:{...process.env,GIT_AUTHOR_NAME:'API Fixture',GIT_AUTHOR_EMAIL:'fixture@localhost',GIT_COMMITTER_NAME:'API Fixture',GIT_COMMITTER_EMAIL:'fixture@localhost'}}).trim();git(['init']);git(['add','.']);git(['commit','-m','fixture']);const before=git(['rev-parse','HEAD']);
  const worktrees=new WorktreeManager({root:path.join(root,'worktrees')}),project={id:randomUUID(),path:source};let completions=0;
  const bridge={async call(action,payload){
    assert(!JSON.stringify(payload).includes('FAKE_SECRET_MUST_NEVER_BE_IN_A_PROMPT'));
    if(action==='api_status')return {configured:true};if(action==='api_models')return {models:[{id:'fixture/free',supportedParameters:['tools'],inputModalities:['text']}]};
    assert.equal(action,'api_complete');completions++;
    if(completions===1)return {message:{role:'assistant',content:null,tool_calls:[{id:'read',type:'function',function:{name:'read_file',arguments:JSON.stringify({path:'README.md'})}}]}};
    if(completions===2){assert(payload.messages.some(message=>message.role==='tool'&&message.content.includes('API fixture context')));return {message:{role:'assistant',content:null,tool_calls:[{id:'write',type:'function',function:{name:'write_file',arguments:JSON.stringify({path:'docs/result.txt',content:'Actual isolated fixture output'})}}]}};}
    return {message:{role:'assistant',content:'Complete fixture response '+ 'x'.repeat(200000)},finishReason:'stop'};
  }};
  const agent=new ApiAgent({bridge,orchestrator:{dataRoot:root,worktrees,project:()=>project}}),conversation={id:randomUUID(),projectId:project.id,autoRun:true,messages:[]},request={requestId:randomUUID(),threadId:'owned',turnId:'turn',assistantMessageId:randomUUID()};
  const params={threadId:'owned',turnId:'turn',callId:'fixture-call',tool:'tenx_api_task',arguments:{model:'fixture/free',prompt:'Read project and write scoped file.',write:true,allowedPaths:['docs']}};
  const result=await agent.execute(params,{conversation,request});assert.equal(result.status,'completed');assert(result.text.length>200000);assert.equal(fs.readFileSync(path.join(result.executionPath,'docs/result.txt'),'utf8'),'Actual isolated fixture output');assert(!fs.existsSync(path.join(source,'docs/result.txt')));assert.equal(git(['rev-parse','HEAD']),before);assert.equal(git(['status','--porcelain']),'');assert(!result.resultPath);assert.equal(agent.output(result.id).contentType,'application/zip');assert(result.filename.endsWith('.zip'));assert.equal(fs.readFileSync(path.join(agent.root,result.id+'-files','10XAgents-model-response.txt'),'utf8'),result.text);assert.equal(result.files[0].path,'docs/result.txt');assert(!result.bundlePath);assert.equal((await agent.execute(params,{conversation,request})).id,result.id);assert.equal(completions,3);
  const recovered=new ApiAgent({bridge,orchestrator:{dataRoot:root,worktrees,project:()=>project}});assert.equal(recovered.list()[0].id,result.id);
  const repairRequest={...request,requestId:randomUUID()},repairParams={...params,callId:'repair',arguments:{...params.arguments,baseTaskId:result.id,prompt:'Repair the verified prior output'}};
  const repair=await agent.execute(repairParams,{conversation,request:repairRequest});assert.equal(repair.baseTaskId,result.id);assert.notEqual(repair.executionPath,result.executionPath);assert.equal(fs.readFileSync(path.join(repair.executionPath,'docs/result.txt'),'utf8'),'Actual isolated fixture output');
  const patchContext={root:repair.executionPath,assignment:await worktrees.verifyAssignment(repair.id),scopes:['docs'],attachments:[]};await agent.projectTool('replace_text',{path:'docs/result.txt',oldText:'Actual isolated',newText:'Corrected isolated'},patchContext);assert.equal(fs.readFileSync(path.join(repair.executionPath,'docs/result.txt'),'utf8'),'Corrected isolated fixture output');await assert.rejects(agent.projectTool('replace_text',{path:'docs/result.txt',oldText:'missing',newText:'unsafe'},patchContext),/exactly once/);await assert.rejects(agent.execute({...repairParams,callId:'foreign'},{conversation:{...conversation,id:randomUUID()},request:{...request,requestId:randomUUID()}}),/same chat/);
  const partial=agent.records.get(repair.id);partial.status='unknown_delivery';partial.error='Fixture connection ended after writing scoped files';agent.save(partial);
  const continued=await agent.execute({...repairParams,callId:'partial-repair',arguments:{...repairParams.arguments,baseTaskId:partial.id}},{conversation,request:{...request,requestId:randomUUID()}});
  assert.equal(continued.status,'completed');assert.equal(continued.repairBase.status,'unknown_delivery');assert.equal(partial.status,'unknown_delivery');assert.notEqual(continued.executionPath,partial.executionPath);assert.equal(fs.readFileSync(path.join(continued.executionPath,'docs/result.txt'),'utf8'),'Corrected isolated fixture output');assert(continued.repairBase.files[0].sha256);
  partial.status='running';await assert.rejects(agent.execute({...repairParams,callId:'active-base',arguments:{...repairParams.arguments,baseTaskId:partial.id}},{conversation,request:{...request,requestId:randomUUID()}}),/terminal output/);partial.status='unknown_delivery';
  assert.throws(()=>apiProjectPath(source,'../outside'),/relative/);assert.throws(()=>apiProjectPath(source,'.env'),/relative/);
  await assert.rejects(agent.projectTool('write_file',{path:'other.txt',content:'bad'},{root:result.executionPath,assignment:await worktrees.verifyAssignment(result.id),scopes:['docs'],attachments:[]}),/outside/);
  await assert.rejects(agent.execute({...params,callId:'forbidden'},{conversation:{...conversation,autoRun:false},request}),/Enable execution/);
  assert.equal(validateBrainDocument({reply:'x'.repeat(200000),delegation:null},[]).reply.length,200000);
});
