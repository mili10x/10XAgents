import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Orchestrator,validatePlan } from '../runtime/orchestrator.mjs';
import { WorktreeManager } from '../runtime/worktrees.mjs';
import { MultiSpaceUnifyEngine } from '../runtime/multispace-unify.mjs';
import { startServer } from '../runtime/server.mjs';

const exec=promisify(execFile);
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'tenx-runtime-fixture-'));
const git=(cwd,args)=>exec('git',['-c','core.fsmonitor=false','-c','core.hooksPath=NUL','-C',cwd,...args],{windowsHide:true,env:{...process.env,GIT_AUTHOR_NAME:'Fixture',GIT_AUTHOR_EMAIL:'fixture@localhost',GIT_COMMITTER_NAME:'Fixture',GIT_COMMITTER_EMAIL:'fixture@localhost'}}).then(r=>r.stdout.trim());
const roles=[{id:'coder',name:'Fixture developer',description:'Fixture role',profileId:'fixture-codex'}];
const plan={summary:'Explicit deterministic test fixture',tasks:[{id:'first',title:'Modify first file',description:'Fixture implementation',roleId:'coder',dependsOn:[],allowedPaths:['first.txt'],acceptance:['Actual first file is changed']},{id:'second',title:'Write dependent file',description:'Fixture dependency',roleId:'coder',dependsOn:['first'],allowedPaths:['second.txt'],acceptance:['Accepted first file is seeded']} ]};
class FixtureEngine {
  constructor(worktrees){this.worktrees=worktrees;this.requests=new Map();this.count=0;}
  listAccounts(){return [{profileId:'fixture-codex',name:'Fixture only',appKind:'codex',email:'fixture@example.invalid',loggedIn:true}];}
  async sendTask(input){if(this.requests.has(input.requestId))return this.requests.get(input.requestId);this.count++;let result;
    if(input.taskMode==='read-only')result={status:'response_ready',response:JSON.stringify({...plan,readiness:'ready',blockers:[]}),threadId:'fixture-plan',updatedAt:new Date().toISOString()};
    else {const assignment=await this.worktrees.verifyAssignment(input.requestId);await this.worktrees.markVerified(assignment);const isFirst=input.title==='Modify first file';fs.writeFileSync(path.join(assignment.worktreePath,isFirst?'first.txt':'second.txt'),isFirst?'accepted first fixture\n':fs.readFileSync(path.join(assignment.worktreePath,'first.txt'),'utf8'));result={status:'response_ready',response:'Deterministic fixture wrote actual Git worktree output',threadId:'fixture-'+input.requestId,isolation:{...assignment,workspaceVerified:true},updatedAt:new Date().toISOString()};}
    this.requests.set(input.requestId,result);return result;}
  async getTaskStatus(id){const value=this.requests.get(id);if(!value)throw new Error('Fixture exact request absent');return value;}
  async cancelTask(){return {supported:false,stopped:false,error:'Fixture cancellation unsupported'};}
  async close(){}
}
async function drain(runtime){for(let i=0;i<20&&runtime.pending.size;i++)await Promise.allSettled([...runtime.pending]);assert.equal(runtime.pending.size,0);}
async function fixture(){const root=temp(),source=path.join(root,'source');fs.mkdirSync(source);await git(source,['init']);fs.writeFileSync(path.join(source,'first.txt'),'original fixture\n');await git(source,['add','.']);await git(source,['commit','-m','Fixture baseline']);const head=await git(source,['rev-parse','HEAD']);const worktrees=new WorktreeManager({root:path.join(root,'owned')});const engine=new FixtureEngine(worktrees);const runtime=new Orchestrator({dataRoot:path.join(root,'data'),storageRoot:path.join(root,'absent-installed'),worktrees,engine,refreshInterval:0});return {root,source,head,worktrees,engine,runtime};}
async function planned(f){const project=await f.runtime.action({action:'create_project',name:'Fixture',path:f.source,goal:'Fixture-only bounded goal',criteria:'Real Git isolation evidence'});await f.runtime.action({action:'save_roles',roles});await f.runtime.action({action:'plan',projectId:project.id,profileId:'fixture-codex'});await drain(f.runtime);await f.runtime.action({action:'approve_plan',projectId:project.id,version:project.plan.version});return project;}

test('fixture HTTP: deny missing session, foreign Host/Origin and state file access; preserve long authorized messages',async()=>{
  const root=temp(),runtime={snapshot:()=>({ok:true,fixture:true}),action:async input=>({fixture:true,length:input.x?.length}),close:async()=>{}};
  const conversations={snapshot:()=>[],models:async()=>({fixture:true}),detail:async()=>({fixture:true}),action:async()=>({fixture:true}),close:async()=>{}};
  const app=await startServer({dataRoot:root,orchestrator:runtime,conversationManager:conversations,launchFile:path.join(root,'launch.json'),uiRoot:root});
  try {
    assert.equal((await fetch(app.origin+'/api/state')).status,403);
    assert.equal((await fetch(app.origin+'/api/state',{headers:{Host:'localhost:'+app.launch.port}})).status,403);
    const login=await fetch(app.launch.url,{redirect:'manual'});assert.equal(login.status,303);const cookie=login.headers.get('set-cookie').split(';')[0];assert.match(login.headers.get('set-cookie'),/HttpOnly; SameSite=Strict/);
    assert.equal((await fetch(app.origin+'/api/state',{headers:{Cookie:cookie}})).status,200);
    assert.equal((await fetch(app.origin+'/api/action',{method:'POST',headers:{Cookie:cookie,Origin:'https://external.invalid','Content-Type':'application/json'},body:'{}'})).status,403);
    const long=await fetch(app.origin+'/api/action',{method:'POST',headers:{Cookie:cookie,Origin:app.origin,'Content-Type':'application/json'},body:JSON.stringify({action:'fixture',x:'x'.repeat(66000)})});assert.equal(long.status,200);assert.equal((await long.json()).data.length,66000);
    assert.equal((await fetch(app.origin+'/state.json',{headers:{Cookie:cookie}})).status,404);
    assert.equal((await fetch(app.origin+'/api/action',{method:'POST',headers:{Cookie:cookie,Origin:app.origin,'Content-Type':'application/json'},body:'{"action":"fixture"}'})).status,200);
  }finally{await app.close();}
});

test('fixture schema: reject cycle, unassigned role, whole-root/private paths and extra fields',()=>{
  assert.equal(validatePlan(plan,roles).tasks.length,2);
  const expanded=structuredClone(plan);expanded.tasks[0].allowedPaths=Array.from({length:20},(_,i)=>`src/component-${i}.tsx`);assert.equal(validatePlan(expanded,roles).tasks[0].allowedPaths.length,20);
  expanded.tasks[0].allowedPaths=[];assert.throws(()=>validatePlan(expanded,roles),/one or more explicit/);
  const cycle=structuredClone(plan);cycle.tasks[0].dependsOn=['second'];assert.throws(()=>validatePlan(cycle,roles),/cycle/);
  const scope=structuredClone(plan);scope.tasks[0].allowedPaths=['..\\outside'];assert.throws(()=>validatePlan(scope,roles),/relative/);
  scope.tasks[0].allowedPaths=['.env'];assert.throws(()=>validatePlan(scope,roles),/relative/);
  assert.throws(()=>validatePlan({...plan,extra:true},roles),/Unexpected/);
  assert.throws(()=>validatePlan(plan,[{id:'coder',profileId:null}]),/assigned/);
});

test('task removal persists without deleting output or bypassing active execution/dependencies',async()=>{
  const f=await fixture();let restored;
  try{
    const p=await f.runtime.action({action:'create_project',name:'Removal fixture',path:f.source,goal:'Fixture only',criteria:'Persist removal without losing files'});
    p.plan={version:1,status:'ready',approved:true,tasks:[]};p.scheduler={enabled:true};
    const output=path.join(f.root,'retained-output.txt');fs.writeFileSync(output,'retained exact bytes');
    const done=f.runtime.makeTask(p,{title:'Finished fixture',status:'response_ready',response:'Retained response',executionPath:f.root});
    const pending=f.runtime.makeTask(p,{title:'Unstarted fixture',status:'ready'}),dependent=f.runtime.makeTask(p,{title:'Dependent fixture',status:'planned',dependsOn:[pending.id]});
    const running=f.runtime.makeTask(p,{title:'Active fixture',status:'running'});f.runtime.state.tasks.push(done,pending,dependent,running);f.runtime.save();
    await assert.rejects(f.runtime.action({action:'remove_task',taskId:running.id}),e=>e.status===409);assert(f.runtime.snapshot().tasks.some(t=>t.id===running.id));
    const removed=await f.runtime.action({action:'remove_task',taskId:done.id});assert.equal(removed.removed,true);assert(!f.runtime.snapshot().tasks.some(t=>t.id===done.id));assert.equal(f.runtime.task(done.id).response,'Retained response');assert.equal(fs.readFileSync(output,'utf8'),'retained exact bytes');assert.equal(p.plan.approved,true);
    assert.deepEqual(await f.runtime.action({action:'remove_task',taskId:done.id}),removed);
    await f.runtime.action({action:'remove_task',taskId:pending.id});assert.equal(pending.status,'cancelled');assert.equal(p.plan.status,'invalidated');assert.equal(p.plan.approved,false);assert.equal(p.scheduler.enabled,false);assert.deepEqual(dependent.dependsOn,[pending.id]);await assert.rejects(f.runtime.action({action:'start',projectId:p.id}),/Approve/);
    running.status='cancelled';await f.runtime.close();restored=new Orchestrator({dataRoot:f.runtime.dataRoot,engine:f.engine,worktrees:f.worktrees,storageRoot:f.runtime.storageRoot,refreshInterval:0});
    assert(!restored.snapshot().tasks.some(t=>t.id===done.id||t.id===pending.id));assert.equal(restored.task(done.id).response,'Retained response');assert.equal(fs.readFileSync(output,'utf8'),'retained exact bytes');assert.equal(f.engine.count,0);
  }finally{await (restored||f.runtime).close();}
});

test('fixture actual Git: dependent dispatch waits for acceptance, exact commits integrate privately, original source preserved',async()=>{
  const f=await fixture();try{
    await git(f.source,['config','core.autocrlf','true']);
    const p=await planned(f);await f.runtime.action({action:'start',projectId:p.id});await drain(f.runtime);
    const writers=f.runtime.state.tasks.filter(t=>t.roleId==='coder');assert.equal(writers[0].status,'response_ready');assert.equal(writers[1].status,'planned');assert.equal(f.engine.count,2);
    await f.runtime.action({action:'review',taskId:writers[0].id,accepted:true,reason:'Fixture inspected actual first diff'});await drain(f.runtime);
    assert.equal(writers[1].status,'response_ready');assert.equal(fs.readFileSync(path.join(writers[1].executionPath,'first.txt'),'utf8'),'accepted first fixture\n');
    await f.runtime.action({action:'review',taskId:writers[1].id,accepted:true,reason:'Fixture inspected actual dependent diff'});await drain(f.runtime);
    const result=await f.runtime.action({action:'integrate',projectId:p.id});assert.equal(result.conflict,false);assert.equal(result.contentVerified,true);assert.equal(result.needsAcceptanceChecks,true);assert.equal(fs.readFileSync(path.join(result.path,'second.txt'),'utf8'),'accepted first fixture\n');
    assert.equal(await git(f.source,['rev-parse','HEAD']),f.head);assert.equal(fs.readFileSync(path.join(f.source,'first.txt'),'utf8'),'original fixture\n');assert.equal(await git(f.source,['status','--porcelain']),'');
    fs.writeFileSync(path.join(writers[0].executionPath,'first.txt'),'changed after acceptance\n');await assert.rejects(f.runtime.action({action:'integrate',projectId:p.id}),/changed/);assert.equal(writers[0].successVerified,false);assert.equal(writers[0].review,null);
  }finally{await f.runtime.close();}
});

test('fixture integration rejects checkout filters that change accepted bytes',async()=>{
  const f=await fixture();try{
    fs.writeFileSync(path.join(f.source,'.gitattributes'),'second.txt text eol=crlf\n');
    const p=await planned(f);await f.runtime.action({action:'start',projectId:p.id});await drain(f.runtime);
    const writers=f.runtime.state.tasks.filter(t=>t.roleId==='coder');
    await f.runtime.action({action:'review',taskId:writers[0].id,accepted:true,reason:'Fixture exact LF output'});await drain(f.runtime);
    await f.runtime.action({action:'review',taskId:writers[1].id,accepted:true,reason:'Fixture exact LF dependent output'});await drain(f.runtime);
    const result=await f.runtime.action({action:'integrate',projectId:p.id});
    assert.equal(result.conflict,true);assert.equal(result.contentVerified,false);assert.match(result.error,/Integrated bytes differ/);
    assert.equal(fs.readFileSync(path.join(writers[1].executionPath,'second.txt'),'utf8'),'accepted first fixture\n');
    assert.equal(fs.readFileSync(path.join(result.path,'second.txt'),'utf8'),'accepted first fixture\r\n');
  }finally{await f.runtime.close();}
});

test('fixture durable recovery: single writer lock, no duplicate request after restart and role edits invalidate plan',async()=>{
  const f=await fixture();let restored;try{
    assert.throws(()=>new Orchestrator({dataRoot:f.runtime.dataRoot,engine:f.engine,worktrees:f.worktrees,refreshInterval:0}),/Another runtime/);
    const p=await planned(f);await f.runtime.action({action:'save_roles',roles});assert.equal(p.plan.status,'invalidated');await assert.rejects(f.runtime.action({action:'start',projectId:p.id}),/Approve/);
    await f.runtime.action({action:'plan',projectId:p.id,profileId:'fixture-codex'});await drain(f.runtime);await f.runtime.action({action:'approve_plan',projectId:p.id,version:p.plan.version});
    f.engine.sendTask=async input=>{f.engine.count++;const result={status:'running',response:'',threadId:'fixture-running',isolation:{workspaceVerified:true},updatedAt:'2026-01-01T00:00:00.000Z'};f.engine.requests.set(input.requestId,result);return result;};
    await f.runtime.action({action:'start',projectId:p.id});await drain(f.runtime);const calls=f.engine.count;const running=f.runtime.state.tasks.find(t=>t.status==='running');assert(running);
    await f.runtime.refresh();const timestamp=running.updatedAt;await f.runtime.refresh();assert.equal(running.updatedAt,timestamp);
    await f.runtime.close();restored=new Orchestrator({dataRoot:f.runtime.dataRoot,engine:f.engine,worktrees:f.worktrees,storageRoot:f.runtime.storageRoot,refreshInterval:0});assert.equal(restored.task(running.id).status,'unknown_delivery');await restored.refresh();assert.equal(f.engine.count,calls);assert.equal(restored.project(p.id).scheduler.enabled,false);
  }finally{await (restored||f.runtime).close();}
});

function profileFixture(){const root=temp(),storage=path.join(root,'installed-fixture');const auth=path.join(storage,'profiles','fixture-codex','home','.codex');fs.mkdirSync(auth,{recursive:true});fs.writeFileSync(path.join(storage,'profiles.json'),JSON.stringify([{id:'fixture-codex',name:'Fixture',appKind:'codex'}]));fs.writeFileSync(path.join(auth,'auth.json'),JSON.stringify({OPENAI_API_KEY:'fixture-not-a-real-credential'}));return {root,storage};}
test('fixture engine: isolated-write cannot fall back to a non-Git source; same request cannot redispatch',async()=>{
  const f=profileFixture();let spawned=0;const worktrees=new WorktreeManager({root:path.join(f.root,'owned')});const engine=new MultiSpaceUnifyEngine({storageRoot:f.storage,stateDbPath:path.join(f.root,'data','dispatch.db'),worktrees,spawnProcess:()=>{spawned++;throw new Error('Must not spawn');}});
  try{const source=path.join(f.root,'non-git');fs.mkdirSync(source);const request={profileId:'fixture-codex',projectPath:source,message:'Fixture only',requestId:randomUUID(),taskMode:'isolated-write'};const result=await engine.sendTask(request);assert.equal(result.status,'blocked_before_send');const duplicate=await engine.sendTask(request);assert.equal(duplicate.duplicate,true);assert.equal(spawned,0);}finally{await engine.close();}
});

test('fixture Antigravity: missing summary stays uncertain without recursive refresh',async()=>{
  const f=profileFixture(),engine=new MultiSpaceUnifyEngine({storageRoot:f.storage,stateDbPath:path.join(f.root,'data','dispatch.db'),worktrees:new WorktreeManager({root:path.join(f.root,'owned')})});
  try{const id=randomUUID(),at=new Date().toISOString();engine.db.prepare('INSERT INTO unify_tasks (task_id,profile_id,app_kind,thread_id,project_path,title,prompt,status,response_text,error_text,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(id,'fixture-codex','antigravity','fixture-chat',f.root,'Fixture','Fixture','running',null,null,at,at);let calls=0;engine.agyRpc=async(_p,method)=>{calls++;return method==='GetAllCascadeTrajectories'?{trajectorySummaries:{}}:{steps:[{userInput:{items:[{text:`[ANTIGRAVITY-CHATS:${id}]` }]}},{plannerResponse:{response:'Fixture response'}}]};};const result=await engine.getTaskStatus(id);assert.equal(result.status,'unknown_delivery');assert.equal(calls,2);}finally{await engine.close();}
});

test('fixture owned subprocess cancellation confirms exit and never kills foreign work',async()=>{
  const f=profileFixture();let child,stops=0;
  const engine=new MultiSpaceUnifyEngine({storageRoot:f.storage,stateDbPath:path.join(f.root,'data','dispatch.db'),worktrees:new WorktreeManager({root:path.join(f.root,'owned')}),spawnProcess:()=>{child=new EventEmitter();child.pid=424242;child.exitCode=null;child.stdout=new PassThrough();child.stderr=new PassThrough();return child;},stopProcess:async actual=>{assert.equal(actual,child);stops++;child.exitCode=1;child.stdout.end();child.stderr.end();child.emit('close',1);}});
  try{const taskId=randomUUID();const request=engine.sendTask({profileId:'fixture-codex',projectPath:f.root,message:'Fixture read only',requestId:taskId,taskMode:'read-only',waitForResponse:false});while(!child)await new Promise(r=>setImmediate(r));child.stdout.write(JSON.stringify({type:'item.started',item:{id:'fixture-command',type:'command_execution',command:'secret must not appear'}})+'\n');await new Promise(r=>setImmediate(r));const cancelled=await engine.cancelTask(taskId);assert.equal(cancelled.stopped,true);await request;assert.equal((await engine.getTaskStatus(taskId)).status,'cancelled');const events=(await engine.getTaskStatus(taskId)).events;assert(events.some(e=>e.message==='Command started'));assert(!JSON.stringify(events).includes('secret'));assert.equal((await engine.cancelTask(randomUUID())).supported,false);assert.equal(stops,1);}finally{await engine.close();}
});
