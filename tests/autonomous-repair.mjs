// Explicit deterministic native fixtures. Git/worktree/source checks use actual files;
// these tests do not call real accounts or prove live provider/feature acceptance.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID,createHash} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {Orchestrator} from '../runtime/orchestrator.mjs';
import {ConversationManager,DEFAULT_BRAIN_MODEL} from '../runtime/conversations.mjs';
import {AutonomousRunManager,validateRepairDocument} from '../runtime/autonomous.mjs';
import {WorktreeManager} from '../runtime/worktrees.mjs';
import {VariantOutputCollector} from '../runtime/variant-outputs.mjs';

const execute=promisify(execFile),stamp=()=>new Date().toISOString(),hash=x=>createHash('sha256').update(x).digest('hex');
const git=(cwd,args)=>execute('git',['-c',`safe.directory=${cwd.replaceAll('\\','/')}`,'-c','core.hooksPath=NUL','-c','core.fsmonitor=false','-C',cwd,...args],{windowsHide:true,env:{...process.env,GIT_AUTHOR_NAME:'Explicit repair fixture',GIT_AUTHOR_EMAIL:'fixture@localhost',GIT_COMMITTER_NAME:'Explicit repair fixture',GIT_COMMITTER_EMAIL:'fixture@localhost'}}).then(r=>r.stdout.trim());
const profiles=[{profileId:'cos-fixture',name:'Readonly fixture CoS',appKind:'codex',loggedIn:true},{profileId:'failed-fixture',name:'Terminal quota fixture',appKind:'antigravity',loggedIn:true},{profileId:'healthy-fixture',name:'Correlated Developer fixture',appKind:'codex',loggedIn:true}];
class RepairBrain extends EventEmitter{
  constructor(){super();this.calls=[];this.thread={id:randomUUID(),turns:[]};}
  async connect(){return this;}
  async rpc(method,params){this.calls.push({method,params});if(method==='model/list')return {data:[{id:DEFAULT_BRAIN_MODEL,model:DEFAULT_BRAIN_MODEL,inputModalities:['text']}]};if(method==='thread/start'||method==='thread/resume')return {thread:this.thread,model:params.model,sandbox:{type:'readOnly'}};if(method==='turn/start'){this.turn={id:randomUUID(),status:'inProgress',items:[]};this.thread.turns.push(this.turn);return {turn:this.turn};}if(method==='thread/read')return {thread:this.thread};if(method==='turn/interrupt'){this.turn.status='interrupted';return {};}throw new Error('Unexpected fixture RPC '+method);}
  complete(document){this.turn.status='completed';this.turn.items=[{type:'agentMessage',phase:'final_answer',text:JSON.stringify(document)}];this.emit('notification',{method:'turn/completed',params:{threadId:this.thread.id,turn:this.turn}});}
  async close(){}
}
class RepairEngine{
  constructor(worktrees){this.worktrees=worktrees;this.results=new Map();this.calls=[];this.lookups=[];this.recoveries=[];}
  listAccounts(){return profiles;}
  async getTaskStatus(id){this.lookups.push(id);const result=this.results.get(id);if(!result)throw new Error('No exact native fixture receipt');return result;}
  async recoverBeforeSend(id){this.recoveries.push(id);const result=await this.getTaskStatus(id);return {...result,recovery:{eligible:this.cold===id,corrected:this.cold===id,attempts:this.cold===id?1:0,reason:this.cold===id?'EXPLICIT fixture readiness corrected':'No diagnosed no-send proof',diagnostics:[]}};}
  async sendTask(input){this.calls.push(input);const a=await this.worktrees.verifyAssignment(input.requestId);await this.worktrees.markVerified(a);const task=this.core.state.tasks.find(t=>t.attemptId===input.requestId);const file=path.join(a.worktreePath,task.outputSpec.path);fs.appendFileSync(file,'\nFinished complete original feature by explicit fixture\n');const threadId='fixture-'+input.requestId,result={status:this.failReplacement?'failed':'response_ready',response:'Explicit correlated fixture response',error:this.failReplacement?'Explicit terminal failure':null,threadId,isolation:{...a,workspaceVerified:true},receipt:{requestId:input.requestId,threadId,observed:true,source:'explicit-fixture'},terminal:{confirmed:!!this.failReplacement,nativeStatus:this.failReplacement?'IDLE':null,reason:this.failReplacement?'task_failed':null,error:this.failReplacement?'Explicit terminal failure':null,at:stamp()},updatedAt:stamp()};this.results.set(input.requestId,result);return result;}
  async close(){}
}
async function drain(...services){for(let i=0;i<30&&services.some(s=>s.pending.size);i++)await Promise.allSettled(services.flatMap(s=>[...s.pending]));assert(services.every(s=>s.pending.size===0));}
async function fixture({terminalProof=true}={}){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-repair-fixture-')),source=path.join(root,'source');fs.mkdirSync(source);await git(source,['init']);fs.writeFileSync(path.join(source,'baseline.txt'),'Actual frozen fixture source\n');await git(source,['add','.']);await git(source,['commit','-m','Explicit fixture baseline']);const sourceHead=await git(source,['rev-parse','HEAD']);
  const worktrees=new WorktreeManager({root:path.join(root,'owned')}),engine=new RepairEngine(worktrees),core=new Orchestrator({dataRoot:path.join(root,'data'),storageRoot:path.join(root,'absent-installed'),worktrees,engine,refreshInterval:0});engine.core=core;const brain=new RepairBrain(),conversations=new ConversationManager({orchestrator:core,connectionFactory:()=>brain}),autonomous=new AutonomousRunManager({orchestrator:core,conversations,refreshInterval:0});
  const p=await core.action({action:'create_project',name:'Explicit repair fixture',path:source,goal:'Two independent original features',criteria:'Preserve both original outputs'}),runId=randomUUID(),repoRun=await worktrees.prepareRun({projectPath:source,runId}),c=await conversations.create({profileId:'cos-fixture',model:DEFAULT_BRAIN_MODEL,projectId:p.id});c.autonomousRunId=runId;
  const frozen={files:[{path:'baseline.txt',text:'Actual frozen fixture source'}],names:['baseline.txt'],snapshotCommit:repoRun.snapshotCommit},contextFile=path.join(core.dataRoot,'frozen.json');fs.writeFileSync(contextFile,JSON.stringify(frozen));
  const run={id:runId,projectId:p.id,conversationId:c.id,status:'blocked',model:DEFAULT_BRAIN_MODEL,coordinatorProfileId:'cos-fixture',eligibleProfiles:['failed-fixture','healthy-fixture'],source:{snapshotCommit:repoRun.snapshotCommit,contextDigest:hash(JSON.stringify(frozen.files))},repoRun,contextFile,executionMode:'variants',planVersion:1,taskIds:[],agents:[{id:'cos',profileId:'cos-fixture'},{id:'failed-agent',name:'Original quota feature',profileId:'failed-fixture'},{id:'healthy-agent',name:'Successful feature',profileId:'healthy-fixture'}],outputs:[],diagnostics:[],repairs:[],createdAt:stamp(),updatedAt:stamp()};
  p.plan={version:1,approved:true,status:'ready',autonomousRunId:runId,tasks:[]};p.run=repoRun;p.scheduler={enabled:true,maxConcurrency:2};p.agents=structuredClone(run.agents.slice(1));core.state.autonomousRuns.push(run);
  for(const [index,profileId] of ['failed-fixture','healthy-fixture'].entries()){
    const attemptId=randomUUID(),a=await worktrees.prepareAssignment({projectPath:source,runId,assignmentId:attemptId,owner:profileId,taskMode:'isolated-write'});await worktrees.markVerified(a);const output=index?'healthy.txt':'partial.txt',threadId='original-'+attemptId;
    const task=core.makeTask(p,{id:randomUUID(),autonomousRunId:runId,planTaskId:'original-'+index,agentId:index?'healthy-agent':'failed-agent',roleId:index?'healthy-agent':'failed-agent',profileId,provider:index?'codex':'antigravity',title:index?'Original healthy feature':'Original complete quota feature',prompt:'Preserve original complete feature scope',status:index?'response_ready':'failed',attemptId,threadId,runId,executionPath:a.worktreePath,branch:a.branch,baseCommit:a.currentCommit,workspaceVerified:true,allowedPaths:[output],acceptance:['Complete the actual original feature'],outputSpec:{kind:'file',path:output},executionMode:'variants',response:index?'Explicit delivered fixture':'Partial terminal quota output',error:index?null:'RESOURCE_EXHAUSTED 429; retry after 26h',nativeReceipt:{requestId:attemptId,threadId,observed:terminalProof||!!index,source:'explicit-fixture'},terminal:{confirmed:!index&&terminalProof,nativeStatus:'IDLE',reason:'quota_exhausted',error:'RESOURCE_EXHAUSTED 429',at:stamp()}});
    fs.writeFileSync(path.join(a.worktreePath,output),index?'Healthy original fixture artifact\n':'Verified original partial source\n');core.state.tasks.push(task);run.taskIds.push(task.id);engine.results.set(attemptId,{status:task.status,threadId,response:task.response,error:task.error,receipt:task.nativeReceipt,terminal:task.terminal,isolation:{...a,workspaceVerified:true},updatedAt:stamp()});
  }
  conversations.save();core.save();return {root,source,sourceHead,core,worktrees,engine,brain,conversations,autonomous,p,run,failed:core.task(run.taskIds[0]),healthy:core.task(run.taskIds[1])};
}
async function close(f){await f.autonomous.close();await f.conversations.close();await f.core.close();}

test('actual Git fixture: one readonly CoS repair preserves original tasks/receipts and seeds scoped partial into fresh same-snapshot owner',async()=>{
  const f=await fixture();try{const ids=[...f.run.taskIds],oldAttempt=f.failed.attemptId,oldPath=f.failed.executionPath,acceptance=JSON.stringify(f.failed.acceptance),agentId=f.failed.agentId;await f.autonomous.refresh();await drain(f.core,f.conversations);assert.equal(f.run.status,'repairing');assert.equal(f.brain.calls.filter(c=>c.method==='turn/start').length,1);const start=f.brain.calls.find(c=>c.method==='turn/start');assert.equal(start.params.permissions,':read-only');assert(start.params.outputSchema.properties.repair);assert(start.params.input[0].text.includes('RESOURCE_EXHAUSTED'));assert(start.params.input[0].text.includes(oldAttempt));assert(start.params.input[0].text.includes('eligibleDevelopers'));assert.equal(f.engine.calls.length,0);
    const repair=f.run.repairs[0];f.brain.complete({reply:'Explicit fixture repair decision',repair:{taskId:f.failed.id,action:'reassign',profileId:'healthy-fixture',seedPartial:true,reason:'Use the existing correlated successful Developer after proven quota terminal'}});await drain(f.core,f.conversations);assert.equal(repair.status,'applied');assert.deepEqual(f.run.taskIds,ids);assert.equal(f.failed.agentId,agentId);assert.equal(JSON.stringify(f.failed.acceptance),acceptance);assert.equal(f.failed.attemptHistory[0].attemptId,oldAttempt);assert.equal(f.failed.attemptHistory[0].terminal.confirmed,true);
    await f.autonomous.refresh();await drain(f.core,f.conversations);await f.autonomous.refresh();assert.equal(f.run.status,'succeeded');assert.equal(f.engine.calls.length,1);assert.notEqual(f.failed.attemptId,oldAttempt);assert.notEqual(f.failed.executionPath,oldPath);const a=await f.worktrees.verifyAssignment(f.failed.attemptId);assert.equal(a.owner,'healthy-fixture');assert.equal(a.snapshotCommit,f.run.repoRun.snapshotCommit);assert(f.failed.repairAssignment.seeded);assert(f.failed.artifact.changedFiles.includes('partial.txt'));assert(fs.readFileSync(path.join(f.failed.executionPath,'partial.txt'),'utf8').includes('Verified original partial source'));assert(f.failed.featureDeltaDigest);assert.equal(f.run.outputs.filter(o=>o.kind==='file').length,2);assert.equal(await git(f.source,['rev-parse','HEAD']),f.sourceHead);assert.equal(await git(f.source,['status','--porcelain']),'');assert(!f.failed.review&&!f.failed.successVerified);
    await f.autonomous.acceptDocument({conversation:f.conversations.conversation(f.run.conversationId),request:{requestId:repair.requestId},raw:JSON.stringify({reply:'Exact replay',repair:repair.decision})});assert.equal(f.failed.attemptHistory.length,1);assert.equal(f.engine.calls.length,1);assert.equal(f.brain.calls.filter(c=>c.method==='turn/start').length,1);
  }finally{await close(f);}
});

test('process-absent/persisted failure fixture: no fresh terminal proof means no CoS repair, UUID or worker resend',async()=>{
  const f=await fixture({terminalProof:false});try{const attempt=f.failed.attemptId;await f.autonomous.refresh();await drain(f.core,f.conversations);assert.equal(f.run.repairs.length,0);assert.equal(f.engine.calls.length,0);assert.equal(f.brain.calls.filter(c=>c.method==='turn/start').length,0);assert.equal(f.failed.attemptId,attempt);assert.equal(f.run.status,'blocked');}finally{await close(f);}
});

test('restart fixture: pending CoS turn is read by exact receipt and applied once without another repair turn',async()=>{
  const f=await fixture();let restored;try{await f.autonomous.refresh();await drain(f.core,f.conversations);const repairId=f.run.repairs[0].requestId,ids=[...f.run.taskIds],decision={reply:'Completed exact persisted native repair fixture',repair:{taskId:f.failed.id,action:'reassign',profileId:'healthy-fixture',seedPartial:true,reason:'Existing proven Developer'}};
    // Simulate process loss after the durable turn receipt; leave its fixture native
    // turn intact rather than exercising normal explicit shutdown/interrupt.
    f.conversations.closed=true;await f.autonomous.close();await f.core.close();f.brain.turn.status='completed';f.brain.turn.items=[{type:'agentMessage',phase:'final_answer',text:JSON.stringify(decision)}];
    const core=new Orchestrator({dataRoot:f.core.dataRoot,storageRoot:f.core.storageRoot,worktrees:f.worktrees,engine:f.engine,refreshInterval:0});f.engine.core=core;const conversations=new ConversationManager({orchestrator:core,connectionFactory:()=>f.brain}),autonomous=new AutonomousRunManager({orchestrator:core,conversations,refreshInterval:0});restored={core,conversations,autonomous};await autonomous.refresh();await drain(core,conversations);await autonomous.refresh();await drain(core,conversations);await autonomous.refresh();const run=autonomous.run(f.run.id);assert.equal(run.status,'succeeded');assert.deepEqual(run.taskIds,ids);assert.equal(run.repairs.length,1);assert.equal(run.repairs[0].requestId,repairId);assert.equal(core.task(ids[0]).attemptHistory.length,1);assert.equal(f.brain.calls.filter(c=>c.method==='turn/start').length,1);assert.equal(f.engine.calls.length,1);
  }finally{await close(restored||f);}
});

test('bounded repair fixture: a terminal replacement failure cannot start a second CoS turn or drop the failed feature',async()=>{
  const f=await fixture();try{await f.autonomous.refresh();await drain(f.core,f.conversations);f.engine.failReplacement=true;const id=f.failed.id;f.brain.complete({reply:'One bounded fixture repair',repair:{taskId:id,action:'reassign',profileId:'healthy-fixture',seedPartial:false,reason:'Use existing proven Developer'}});await drain(f.core,f.conversations);await f.autonomous.refresh();await drain(f.core,f.conversations);await f.autonomous.refresh();assert.equal(f.run.status,'blocked');assert.equal(f.run.repairs.length,1);assert.equal(f.engine.calls.length,1);assert.equal(f.brain.calls.filter(c=>c.method==='turn/start').length,1);assert(f.run.taskIds.includes(id));assert.equal(f.failed.status,'failed');assert.equal(f.failed.attemptHistory.length,1);assert.equal(f.run.outputs.filter(o=>o.kind==='file').length,1);}finally{await close(f);}
});

test('stale terminal during CoS fixture: loss of current proof blocks reassignment and keeps original receipt/worktree',async()=>{
  const f=await fixture();try{await f.autonomous.refresh();await drain(f.core,f.conversations);const attempt=f.failed.attemptId,root=f.failed.executionPath;f.engine.results.set(attempt,{...f.engine.results.get(attempt),terminal:{confirmed:false},receipt:{requestId:attempt,threadId:f.failed.threadId,observed:false}});f.brain.complete({reply:'Stale proof must fail closed',repair:{taskId:f.failed.id,action:'reassign',profileId:'healthy-fixture',seedPartial:false,reason:'Previously proven Developer'}});await drain(f.core,f.conversations);await f.autonomous.refresh();assert.equal(f.failed.attemptId,attempt);assert.equal(f.failed.executionPath,root);assert(!f.failed.attemptHistory);assert.equal(f.engine.calls.length,0);assert.equal(f.run.repairs[0].status,'blocked');assert(f.run.repairs[0].reason.includes('no longer confirmed'));}finally{await close(f);}
});

test('diagnosed no-send fixture: a corrected readiness retry uses exactly the original UUID/prompt/owned assignment and retains failure',async()=>{
  const f=await fixture({terminalProof:false});try{const t=f.failed,id=t.attemptId,prompt=t.prompt,root=t.executionPath;t.threadId=null;t.nativeReceipt={requestId:id,threadId:null,observed:false};f.engine.results.set(id,{status:'blocked_before_send',threadId:null,error:'Explicit cold readiness failure',receipt:t.nativeReceipt,isolation:{workspaceVerified:false},terminal:{confirmed:false}});f.engine.cold=id;await f.autonomous.refresh();await drain(f.core,f.conversations);assert.equal(f.engine.calls.length,1);assert.equal(f.engine.calls[0].requestId,id);assert.equal(f.engine.calls[0].message,prompt);assert.equal(t.executionPath,root);assert.equal(t.failureHistory.length,1);assert.equal(t.failureHistory[0].requestId,id);await f.autonomous.refresh();assert.equal(f.engine.calls.length,1);assert.equal(f.run.repairs.length,0);assert.equal(f.brain.calls.filter(c=>c.method==='turn/start').length,0);}finally{await close(f);}
});

test('legacy collector revision fixture: unchanged correlated delivered commit gets one recheck, old failure remains, no worker send',async()=>{
  const f=await fixture({terminalProof:false});try{await f.worktrees.checkpoint(f.healthy.attemptId,'Explicit prior delivered fixture');f.healthy.artifact=(await f.core.artifact(f.healthy)).value;f.healthy.verification={status:'failed',kind:'automated-output',commit:f.healthy.artifact.head,checks:[{name:'Old collector SDK obj issue',status:'failed',detail:'Explicit historical fixture failure'}]};const actual=new VariantOutputCollector({orchestrator:f.core});let collections=0;f.autonomous.collector={root:actual.root,collect:async(...args)=>{collections++;return actual.collect(...args);},verifyDownload:x=>actual.verifyDownload(x),close:()=>actual.close()};await f.autonomous.refresh();assert.equal(collections,1);assert.equal(f.healthy.verification.status,'passed');assert.equal(f.healthy.verification.checkRevision,'viewer-build-v2');assert.equal(f.healthy.outputCheckHistory[0].checks[0].detail,'Explicit historical fixture failure');assert.deepEqual(f.healthy.outputRechecks,['viewer-build-v2']);assert.equal(f.engine.calls.length,0);await f.autonomous.refresh();assert.equal(collections,1);assert.equal(f.engine.calls.length,0);}finally{await close(f);}
});

test('reserved cold retry restart fixture: only engine-proven ready reservation resumes once with the same UUID',async()=>{
  const f=await fixture({terminalProof:false});try{const t=f.failed,id=t.attemptId;t.threadId=null;t.nativeReceipt={requestId:id,threadId:null,observed:false};t.preSendRecovery={eligible:true,corrected:true,attempts:1,retryState:'ready',requestId:id};f.engine.results.set(id,{status:'blocked_before_send',threadId:null,receipt:t.nativeReceipt,isolation:{workspaceVerified:false},terminal:{confirmed:false},recovery:{eligible:true,corrected:true,attempts:1,retryState:'ready'}});await f.autonomous.refresh();await drain(f.core,f.conversations);assert.equal(f.engine.calls.length,1);assert.equal(f.engine.calls[0].requestId,id);assert.equal(f.engine.recoveries.filter(x=>x===id).length,0);await f.autonomous.refresh();assert.equal(f.engine.calls.length,1);assert.equal(f.run.repairs.length,0);}finally{await close(f);}
});

test('changed collector artifact fixture: revision change cannot recheck a different delivered commit/digest',async()=>{
  const f=await fixture({terminalProof:false});try{await f.worktrees.checkpoint(f.healthy.attemptId,'Original fixture delivery');f.healthy.artifact=(await f.core.artifact(f.healthy)).value;f.healthy.verification={status:'failed',commit:f.healthy.artifact.head,artifactDigest:f.healthy.artifact.digest,checkRevision:'viewer-build-v1',checks:[]};fs.appendFileSync(path.join(f.healthy.executionPath,'healthy.txt'),'Changed after failed check');let calls=0;f.autonomous.collector.collect=async()=>{calls++;throw new Error('Must not collect changed delivery');};await f.autonomous.refresh();assert.equal(calls,0);assert.equal(f.healthy.verification.status,'failed');assert(!f.healthy.outputRechecks);assert.equal(f.engine.calls.length,0);}finally{await close(f);}
});

test('PREPARING overlap fixture: no engine lookup before assignment/private preparation completes',async()=>{
  const f=await fixture({terminalProof:false});try{const task=f.healthy;Object.assign(task,{status:'ready',attemptId:null,executionPath:null,threadId:null,artifact:null,nativeReceipt:null,workspaceVerified:false});let release,entered;const ready=new Promise(r=>entered=r),gate=new Promise(r=>release=r),prepare=f.worktrees.prepareAssignment.bind(f.worktrees);f.worktrees.prepareAssignment=async input=>{entered();await gate;return prepare(input);};const scheduling=f.core.schedule();await ready;const reserved=task.attemptId;await f.core.refresh();assert.equal(task.status,'preparing');assert(!f.engine.lookups.includes(reserved));release();await scheduling;await drain(f.core);assert.equal(f.engine.calls.length,1);assert.equal(task.status,'response_ready');assert.equal(task.attemptId,reserved);}finally{await close(f);}
});

test('repair schema fixture: cannot shrink tasks, substitute unauthorized account or seed absent partial evidence',()=>{
  const repair={taskId:'original',eligibleProfiles:['healthy-fixture'],evidence:{partial:null}},document={reply:'Explicit fixture',repair:{taskId:'original',action:'reassign',profileId:'healthy-fixture',seedPartial:false,reason:'Existing account'}};assert.equal(validateRepairDocument(document,repair),document);assert.throws(()=>validateRepairDocument({...document,delegation:{tasks:[]}},repair),/Invalid/);assert.throws(()=>validateRepairDocument({...document,repair:{...document.repair,taskId:'replacement'}},repair),/exact task/);assert.throws(()=>validateRepairDocument({...document,repair:{...document.repair,profileId:'paid-new-account'}},repair),/unauthorized/);assert.throws(()=>validateRepairDocument({...document,repair:{...document.repair,seedPartial:true}},repair),/unverified/);
});

test('fresh terminal error fixture: old partial response cannot become a successful collected variant',async()=>{
  const f=await fixture({terminalProof:false});try{
    const t=f.healthy;await f.worktrees.checkpoint(t.attemptId,'Original partial fixture code');t.artifact=(await f.core.artifact(t)).value;
    t.verification={status:'failed',commit:t.artifact.head,artifactDigest:t.artifact.digest,checkRevision:'viewer-build-v1',checks:[]};
    const prior=f.engine.results.get(t.attemptId);f.engine.results.set(t.attemptId,{...prior,status:'failed',error:'Explicit terminal fixture network failure',terminal:{confirmed:true,nativeStatus:'CASCADE_RUN_STATUS_IDLE',reason:'native_idle_error',error:'Explicit terminal fixture network failure',at:stamp()}});
    assert.equal(await f.autonomous.shouldCollect(t),false);assert.equal(t.status,'failed');assert.equal(t.terminal.confirmed,true);assert.match(t.error,/network failure/);assert.equal(t.failureHistory.length,1);assert.equal(t.failureHistory[0].verification.commit,t.artifact.head);assert.equal(f.engine.calls.length,0);assert(!t.outputRechecks);
  }finally{await close(f);}
});
test('real Git source preservation fixture: cache refresh is harmless but staged content or flags cannot pass',async()=>{
  const f=await fixture({terminalProof:false});try{
    const file=path.join(f.source,'baseline.txt'),bytes=fs.readFileSync(file),before=await f.worktrees.capture(f.source);
    fs.utimesSync(file,new Date(),new Date(Date.now()+5000));await git(f.source,['update-index','--refresh']);const refreshed=await f.worktrees.capture(f.source);assert.notEqual(refreshed.indexHash,before.indexHash);assert.equal(await f.autonomous.sourcePreserved(f.run),true);
    fs.writeFileSync(file,'Staged altered content');await git(f.source,['add','baseline.txt']);fs.writeFileSync(file,bytes);assert.equal(await f.autonomous.sourcePreserved(f.run),false);
    await git(f.source,['reset','HEAD','--','baseline.txt']);await git(f.source,['update-index','--assume-unchanged','baseline.txt']);assert.equal(await f.autonomous.sourcePreserved(f.run),false);
  }finally{await close(f);}
});

test('legacy source evidence fixture: exact captured baseline required and real staged changes stay blocked',async()=>{
  const f=await fixture({terminalProof:false});try{
    const baseline={path:f.source,head:f.sourceHead,clean:true,index:f.run.repoRun.sourceIndexHash};delete f.run.repoRun.sourceContentFingerprint;delete f.run.repoRun.sourceIndexContentHash;delete f.run.repoRun.sourceIndexHash;
    const file=path.join(f.source,'baseline.txt');fs.utimesSync(file,new Date(),new Date(Date.now()+5000));await git(f.source,['update-index','--refresh']);assert.equal(await f.autonomous.sourcePreserved(f.run),false);
    await assert.rejects(()=>f.autonomous.sourceIndexEvidence({runId:f.run.id,originalIndexHash:'a'.repeat(64),capturedCleanBaseline:{...baseline,index:'a'.repeat(64)}}),/does not prove unchanged source/);
    await f.autonomous.sourceIndexEvidence({runId:f.run.id,originalIndexHash:baseline.index,capturedCleanBaseline:baseline});assert.equal(await f.autonomous.sourcePreserved(f.run),true);assert.equal(f.run.sourceIndexEvidence.kind,'owner-provided-captured-clean-git-checkpoint');
    const bytes=fs.readFileSync(file);fs.writeFileSync(file,'Staged altered legacy content');await git(f.source,['add','baseline.txt']);fs.writeFileSync(file,bytes);assert.equal(await f.autonomous.sourcePreserved(f.run),false);
  }finally{await close(f);}
});