import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {EventEmitter} from 'node:events';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {MultiSpaceUnifyEngine,AGY_READINESS_TIMEOUT_MS} from '../runtime/multispace-unify.mjs';

// Explicit transport fixtures. No installed profiles, credentials or native calls.
function fixture(options={}) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-transport-recovery-fixture-'));
  const storageRoot=path.join(root,'profiles'),source=path.join(root,'source'),workDir=path.join(root,'owned');
  for(const dir of [storageRoot,source,workDir])fs.mkdirSync(dir);
  fs.writeFileSync(path.join(storageRoot,'profiles.json'),JSON.stringify([{id:'fixture-agy',name:'Cold fixture',appKind:'antigravity'},{id:'fixture-codex',name:'Codex fixture',appKind:'codex'}]));
  let preparations=0;
  const assignments=new Map();
  const worktrees={
    prepareAssignment:async({assignmentId,owner,taskMode})=>{preparations++;const a={assignmentId,owner,taskMode,worktreePath:workDir,workspaceVerified:false};assignments.set(assignmentId,a);return a;},
    verifyAssignment:async id=>{assert(assignments.has(id),'existing assignment must be reused');return assignments.get(id);},
    verifyNative:async(a,metadata)=>{assert(metadata.workspaceUris.includes(pathToFileURL(workDir).href));return {...a,workspaceVerified:true};},
    bindThread:()=>{},contract:(_a,message)=>message
  };
  const settings={storageRoot,stateDbPath:path.join(root,'data','dispatch.db'),worktrees,spawnProcess:()=>{throw new Error('Fixture prohibits real subprocess');},stopProcess:async()=>{},...options};
  let engine=new MultiSpaceUnifyEngine(settings);
  engine.inspectProfileAuth=()=>({loggedIn:true,email:'fixture@example.invalid'});
  const input={profileId:'fixture-agy',projectPath:source,message:'Explicit cold transport fixture',title:'Fixture',requestId:randomUUID(),runId:'fixture-baseline',taskMode:'isolated-write',waitForResponse:false};
  const nativeMetadata=async()=>({workspaceUris:[pathToFileURL(workDir).href]});
  engine.getAgyConversationMetadata=nativeMetadata;
  return {root,source,workDir,input,settings,assignments,get engine(){return engine;},get preparations(){return preparations;},restart:async()=>{await engine.close();engine=new MultiSpaceUnifyEngine(settings);engine.inspectProfileAuth=()=>({loggedIn:true});engine.getAgyConversationMetadata=nativeMetadata;},close:async()=>engine.close()};
}
function insert(f,values={}) {
  const taskId=values.id||randomUUID(),at=new Date(Date.now()-1000).toISOString();
  f.engine.db.prepare('INSERT INTO unify_tasks(task_id,profile_id,app_kind,thread_id,project_path,title,prompt,status,error_text,created_at,updated_at,dispatch_stage,failure_kind,message_send_started_at,request_observed) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(taskId,values.profileId||'fixture-agy',values.appKind||'antigravity',values.threadId||null,f.workDir,'Explicit fixture','Fixture prompt',values.status||'blocked_before_send',values.error||'موتور Antigravity برای پروفایل «Cold fixture» راه‌اندازی نشد.',at,at,values.stage??null,values.failureKind??null,values.sendAt??null,values.observed||0);
  if(values.isolation)f.engine.db.prepare('INSERT INTO worktree_requests VALUES (?,?,?)').run(taskId,'fixture-signature',JSON.stringify({worktreePath:f.workDir,workspaceVerified:true}));
  return taskId;
}
const coldError=()=>Object.assign(new Error('موتور Antigravity برای پروفایل «Cold fixture» راه‌اندازی نشد.'),{code:'AGY_COLD_READINESS_TIMEOUT'});
const model=()=>({defaultOverrideModelConfig:{modelOrAlias:{model:'explicit-fixture-model'}}});

test('fixture cold failure: persist pre-send stage, reserve once, actual correction probe, same UUID/worktree send once across restart',async()=>{
  const f=fixture();try{
    f.engine.agyRpc=async()=>{throw coldError();};
    const failed=await f.engine.sendTask(f.input);
    assert.equal(failed.status,'blocked_before_send');assert.equal(failed.dispatch.stage,'model-readiness-started');assert.equal(failed.dispatch.messageSendStartedAt,null);assert.equal(f.preparations,1);
    let probes=0;f.engine.agyRpc=async(_p,method)=>{assert.equal(method,'GetCascadeModelConfigData');probes++;return model();};
    const recovered=await f.engine.recoverBeforeSend(f.input.requestId);
    assert.equal(recovered.recovery.corrected,true);assert.equal(recovered.recovery.attempts,1);assert.equal(recovered.status,'blocked_before_send');assert.equal(probes,1);
    assert.equal(recovered.recovery.previousFailure.error,failed.error);
    await f.restart();
    const calls=[];f.engine.ensureAgyProject=async()=> 'fixture-project';
    f.engine.agyRpc=async(_p,method)=>{
      calls.push(method);const row=f.engine.db.prepare('SELECT * FROM unify_tasks WHERE task_id=?').get(f.input.requestId);
      if(method==='GetCascadeModelConfigData')return model();
      if(method==='StartCascade'){assert.equal(row.dispatch_stage,'thread-creation-started');return {cascadeId:'fixture-native-thread'};}
      if(method==='SendUserCascadeMessage'){assert.equal(row.dispatch_stage,'message-send-started');assert(row.message_send_started_at);assert.equal(row.recovery_json.includes('consumed'),true);return {};}
      if(method==='GetAllCascadeTrajectories')return {trajectorySummaries:{'fixture-native-thread':{status:'RUNNING'}}};
      if(method==='GetCascadeTrajectorySteps')return {steps:[{userInput:{items:[{text:`[ANTIGRAVITY-CHATS:${f.input.requestId}]`}]}}]};
      return {};
    };
    const sent=await f.engine.sendTask(f.input);assert.equal(sent.taskId,f.input.requestId);assert.equal(sent.projectPath,f.workDir);assert.equal(f.preparations,1);assert.equal(sent.recovery.attempts,1);
    await f.engine.sendTask(f.input);await f.engine.recoverBeforeSend(f.input.requestId);
    assert.equal(calls.filter(m=>m==='SendUserCascadeMessage').length,1);assert.equal(calls.filter(m=>m==='StartCascade').length,1);assert.equal(f.engine.db.prepare('SELECT COUNT(*) AS n FROM unify_tasks').get().n,1);
    await assert.rejects(f.engine.sendTask({...f.input,message:'Changed task'}),/already belongs/);
  }finally{await f.close();}
});

test('fixture legacy cold row: exact old code error/status invariant is positive proof; absence of marker alone is rejected',async()=>{
  const f=fixture();try{
    const id=insert(f);let probes=0;f.engine.agyRpc=async()=>{probes++;return model();};
    const result=await f.engine.recoverBeforeSend(id);assert.equal(result.recovery.corrected,true);assert.equal(probes,1);
    assert.equal(result.recovery.diagnostics[0].proofType,'source-derived legacy no-send inference');assert.match(result.recovery.diagnostics[0].sourceSha256,/^[a-f0-9]{64}$/);
    for(const values of [{status:'unknown_delivery'},{error:'Socket timeout'},{stage:'thread-creation-started'},{threadId:'orphan-created'},{sendAt:new Date().toISOString()},{observed:1},{failureKind:'AUTH',stage:'model-readiness-started'},{failureKind:'AUTH'},{appKind:'codex'},{appKind:'unknown-provider'}]){
      assert.equal((await f.engine.recoverBeforeSend(insert(f,values))).recovery.eligible,false,JSON.stringify(values));
    }
    assert.equal(probes,1);
  }finally{await f.close();}
});

test('fixture correction failure/concurrent calls: reservation is durable before network and cannot be retried after restart',async()=>{
  const f=fixture();try{
    const id=insert(f,{stage:'model-readiness-started',failureKind:'AGY_COLD_READINESS_TIMEOUT'});let release,probes=0;
    f.engine.agyRpc=async()=>{probes++;assert.equal(f.engine.db.prepare('SELECT recovery_json FROM unify_tasks WHERE task_id=?').get(id).recovery_json.includes('reserved'),true);await new Promise(r=>release=r);throw new Error('Actual fixture probe authentication rejected');};
    const pending=f.engine.recoverBeforeSend(id);const duplicate=await f.engine.recoverBeforeSend(id);assert.equal(duplicate.recovery.retryState,'reserved');release();
    const failed=await pending;assert.equal(failed.recovery.corrected,false);assert.equal(failed.recovery.retryState,'failed');assert.equal(probes,1);
    await f.restart();f.engine.agyRpc=async()=>{throw new Error('No second probe allowed');};
    const result=await f.engine.recoverBeforeSend(id);assert.equal(result.recovery.attempts,1);assert.equal(result.recovery.corrected,false);assert.equal(result.recovery.previousFailure.error,'موتور Antigravity برای پروفایل «Cold fixture» راه‌اندازی نشد.');
  }finally{await f.close();}
});

test('fixture post-send timeout: durable boundary prevents cold classification and blind duplicate network send',async()=>{
  const f=fixture();try{
    let sends=0;f.engine.ensureAgyProject=async()=> 'fixture-project';
    f.engine.agyRpc=async(_p,method)=>{
      if(method==='GetCascadeModelConfigData')return model();if(method==='StartCascade')return {cascadeId:'fixture-send'};
      if(method==='SendUserCascadeMessage'){sends++;throw coldError();}
      if(method==='GetAllCascadeTrajectories')throw new Error('Fixture original delivery remains unknown');
      return {};
    };
    const result=await f.engine.sendTask(f.input);assert.equal(result.status,'unknown_delivery');assert(result.dispatch.messageSendStartedAt);
    assert.equal((await f.engine.recoverBeforeSend(f.input.requestId)).recovery.eligible,false);await f.engine.sendTask(f.input);assert.equal(sends,1);
  }finally{await f.close();}
});

test('fixture thread creation uncertainty: stage before StartCascade rejects readiness recovery even without a persisted thread',async()=>{
  const f=fixture();try{
    f.engine.ensureAgyProject=async()=> 'fixture-project';f.engine.agyRpc=async(_p,method)=>{if(method==='GetCascadeModelConfigData')return model();if(method==='StartCascade'){assert.equal(f.engine.db.prepare('SELECT dispatch_stage FROM unify_tasks WHERE task_id=?').get(f.input.requestId).dispatch_stage,'thread-creation-started');throw coldError();}return {};};
    const result=await f.engine.sendTask(f.input);assert.equal(result.status,'blocked_before_send');assert.equal(result.threadId,null);assert.equal((await f.engine.recoverBeforeSend(f.input.requestId)).recovery.eligible,false);
  }finally{await f.close();}
});

test('fixture legacy failed AGY quota: refresh actual native boundary/workspace, preserve partial response and prove terminal failure',async()=>{
  const f=fixture();try{
    const id=insert(f,{status:'failed',threadId:'fixture-quota',observed:1,error:'Stored old quota error',isolation:true});let calls=0;
    f.engine.agyRpc=async(_p,method)=>{calls++;return method==='GetAllCascadeTrajectories'?{trajectorySummaries:{'fixture-quota':{status:'CASCADE_RUN_STATUS_IDLE'}}}:{steps:[{userInput:{items:[{text:`[ANTIGRAVITY-CHATS:${id}]`}]}},{plannerResponse:{response:'Actual fixture partial output'}},{errorMessage:{error:{modelErrorMessage:'RESOURCE_EXHAUSTED 429 reset 26h'}}}]};};
    const result=await f.engine.getTaskStatus(id);assert.equal(calls,2);assert.equal(result.status,'failed');assert.equal(result.terminal.confirmed,true);assert.equal(result.terminal.nativeStatus,'CASCADE_RUN_STATUS_IDLE');assert.match(result.terminal.error,/RESOURCE_EXHAUSTED/);assert.equal(result.receipt.observed,true);assert.match(result.response,/partial output/);
    await f.restart();f.engine.agyRpc=async()=>{throw new Error('Confirmed immutable terminal proof need not launch anything');};assert.equal((await f.engine.getTaskStatus(id)).terminal.confirmed,true);
  }finally{await f.close();}
});

test('fixture AGY terminal: require one exact marker, correct workspace, exact idle status and no later user boundary',async()=>{
  const f=fixture();try{
    for(const kind of ['missing-marker','duplicate-marker','wrong-workspace','later-user','not-idle','missing-summary','unreachable']){
      const id=insert(f,{status:'running',threadId:'fixture-'+kind,isolation:true});
      const marker={userInput:{items:[{text:`[ANTIGRAVITY-CHATS:${id}]`}]}};
      f.engine.getAgyConversationMetadata=async()=>({workspaceUris:[pathToFileURL(kind==='wrong-workspace'?f.source:f.workDir).href]});
      f.engine.agyRpc=async(_p,method)=>{
        if(kind==='unreachable')throw new Error('Fixture endpoint absent');
        if(method==='GetAllCascadeTrajectories')return {trajectorySummaries:kind==='missing-summary'?{}:{['fixture-'+kind]:{status:kind==='not-idle'?'NOT_IDLE':'IDLE'}}};
        return {steps:[...(kind==='missing-marker'?[]:[marker]),{plannerResponse:{response:'Explicit fixture response'}},...(kind==='duplicate-marker'?[marker]:kind==='later-user'?[{userInput:{items:[{text:'Other user'}]}},{plannerResponse:{response:'UNRELATED'}}]:[])]};
      };
      const result=await f.engine.getTaskStatus(id);assert.equal(result.terminal.confirmed,false,kind);assert(!result.response.includes('UNRELATED'));assert.equal((await f.engine.recoverBeforeSend(id)).recovery.eligible,false);
    }
  }finally{await f.close();}
});

test('fixture owned cold daemon: 60s real default; after bounded fixture timeout reuse same owned child and share pending startup',async()=>{
  assert.equal(AGY_READINESS_TIMEOUT_MS,60000);const f=fixture({readinessTimeoutMs:1});
  const server=http.createServer((_req,res)=>{res.writeHead(200);res.end();});await new Promise(r=>server.listen(0,'127.0.0.1',r));
  try{
    const profile=f.engine.getProfile('fixture-agy'),child=new EventEmitter();child.pid=123456;child.exitCode=null;
    const daemonLogFile=path.join(f.root,'fixture-daemon.log');fs.writeFileSync(daemonLogFile,'Fixture still initializing');
    f.engine.daemons.add(child);f.engine.pendingDaemons.set(profile.id,{child,csrfToken:'fixture-only-token',daemonLogFile});
    await assert.rejects(f.engine.ensureAntigravityEndpoint(profile),error=>error.code==='AGY_COLD_READINESS_TIMEOUT');
    assert.equal(f.engine.pendingDaemons.get(profile.id).child,child);fs.writeFileSync(daemonLogFile,`listening on random port at ${server.address().port} for HTTP`);
    f.engine.readinessTimeoutMs=1000;
    const [a,b]=await Promise.all([f.engine.ensureAntigravityEndpoint(profile),f.engine.ensureAntigravityEndpoint(profile)]);
    assert.equal(a.pid,child.pid);assert.equal(a,b);assert.equal(f.engine.daemons.size,1);
  }finally{await new Promise(r=>server.close(r));await f.close();}
});

test('fixture Codex terminal: exact native turn/workspace completion, later user boundary and old stored failure without native proof',async()=>{
  const f=fixture();try{
    for(const kind of ['complete','later-user','wrong-workspace','stored-only']){
      const threadId=randomUUID(),turnId=randomUUID(),id=insert(f,{status:'failed',appKind:'codex',profileId:'fixture-codex',threadId,error:'Old stored process result'});
      const sessionRoot=path.join(f.engine.getProfilePaths(f.engine.getProfile('fixture-codex')).codexHome,'sessions',...new Date().toISOString().slice(0,10).split('-'));fs.mkdirSync(sessionRoot,{recursive:true});
      const at=new Date().toISOString(),entries=[{timestamp:at,type:'turn_context',payload:{cwd:kind==='wrong-workspace'?f.source:f.workDir,turn_id:turnId}},{timestamp:at,type:'response_item',payload:{role:'user',content:[{text:`[10X-WORKTREE-REQUEST:${id}]`}]}},{timestamp:at,type:'event_msg',payload:{type:'task_complete',turn_id:turnId,last_agent_message:'Correlated native fixture completion'}},...(kind==='later-user'?[{timestamp:at,type:'response_item',payload:{role:'user',content:[{text:'Later user request'}]}}]:[])];
      if(kind!=='stored-only')fs.writeFileSync(path.join(sessionRoot,'rollout-fixture-'+threadId+'.jsonl'),entries.map(JSON.stringify).join('\n'));
      const result=await f.engine.getTaskStatus(id);assert.equal(result.terminal.confirmed,kind==='complete',kind);
    }
  }finally{await f.close();}
});
