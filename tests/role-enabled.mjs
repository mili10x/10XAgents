import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {Orchestrator,validatePlan} from '../runtime/orchestrator.mjs';
import {ConversationManager} from '../runtime/conversations.mjs';
import {AutonomousRunManager} from '../runtime/autonomous.mjs';
import {startServer} from '../runtime/server.mjs';

const engine=()=>({listAccounts:()=>[
  {profileId:'fixture-cos',name:'Fixture CoS',appKind:'codex',loggedIn:true},
  {profileId:'fixture-worker',name:'Fixture worker',appKind:'codex',loggedIn:true},
  {profileId:'fixture-spare',name:'Fixture spare',appKind:'codex',loggedIn:true}
],close:async()=>{}});
const roles=()=>[
  {id:'cos',name:'CoS',description:'Plan',profileId:'fixture-cos'},
  {id:'qa',name:'Quality',description:'Verify evidence',profileId:'fixture-worker'}
];
function fixture(){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-role-enabled-'));
  const core=new Orchestrator({dataRoot:root,storageRoot:path.join(root,'isolated-accounts'),engine:engine(),refreshInterval:0});
  core.state.roles=roles();core.save();return {root,core};
}
const plan={summary:'Fixture',tasks:[{id:'one',title:'Verify',description:'Verify behavior',roleId:'qa',dependsOn:[],allowedPaths:['report.txt'],acceptance:['Evidence exists']}]};

test('legacy roles default to active; toggle is durable, idempotent, and survives a stale role edit',async()=>{
  const f=fixture();let restored;
  try{
    const before=structuredClone(f.core.state.roles[0]);
    const off=await f.core.action({action:'set_role_enabled',roleId:'qa',enabled:false});
    assert.equal(off.enabled,false);assert.equal(f.core.state.roles[1].enabled,false);
    assert.deepEqual(f.core.state.roles[0],before);
    await f.core.action({action:'set_role_enabled',roleId:'qa',enabled:false});
    await f.core.action({action:'save_roles',roles:roles()});
    assert.equal(f.core.state.roles.find(r=>r.id==='qa').enabled,false,'an old role form must not silently re-enable the role');
    await assert.rejects(f.core.action({action:'set_role_enabled',roleId:'qa',enabled:'false'}));
    await f.core.close();restored=new Orchestrator({dataRoot:f.root,storageRoot:path.join(f.root,'isolated-accounts'),engine:engine(),refreshInterval:0});
    assert.equal(restored.state.roles.find(r=>r.id==='qa').enabled,false);
    await restored.action({action:'set_role_enabled',roleId:'qa',enabled:true});
    assert.equal(restored.state.roles.find(r=>r.id==='qa').enabled,true);
  }finally{await (restored||f.core).close();}
});

test('adding a disabled specialist preserves an existing ready plan and its tasks',async()=>{
  const f=fixture();try{
    const project={id:'fixture-project',path:f.root,plan:{version:1,status:'ready',approved:true,tasks:[{id:'work',roleId:'qa'}]}};
    const task={id:randomUUID(),projectId:project.id,planVersion:1,roleId:'qa',profileId:'fixture-worker',status:'ready'};
    f.core.state.projects.push(project);f.core.state.tasks.push(task);
    const beforePlan=structuredClone(project.plan),beforeTask=structuredClone(task),beforeRoles=structuredClone(f.core.state.roles);
    const added=await f.core.action({action:'create_role',role:{id:'impact',name:'Impact',description:'Inspect impact',profileId:'fixture-cos',enabled:false}});
    assert.equal(added.enabled,false);assert.deepEqual(project.plan,beforePlan);assert.deepEqual(task,beforeTask);
    assert.deepEqual(f.core.state.roles.slice(0,beforeRoles.length),beforeRoles);
    await assert.rejects(f.core.action({action:'create_role',role:{id:'impact',name:'Duplicate',description:'Duplicate',profileId:'fixture-cos'}}),/exists/i);
    await assert.rejects(f.core.action({action:'create_role',role:{id:'other',name:'Invalid',description:'Invalid',profileId:'missing'}}),/account/i);
  }finally{await f.core.close();}
});

test('a new API role keeps the chosen key and tool-capable model without accepting an invalid model',async()=>{
  const f=fixture(),key=randomUUID(),profileId='api:'+key;
  f.core.apiAgent={refreshAccounts:async()=>{},accounts:()=>[{id:profileId,name:'Fixture API',kind:'api',provider:'openrouter',apiKeyId:key,loggedIn:true}],catalog:async()=>({models:[{id:'fixture/tools',supportedParameters:['tools']},{id:'fixture/plain',supportedParameters:[]}]})};
  try{
    const role=await f.core.action({action:'create_role',role:{id:'api-role',name:'API review',description:'Review',profileId,apiModel:'fixture/tools',enabled:false}});
    assert.equal(role.apiModel,'fixture/tools');assert.equal(role.profileId,profileId);assert.equal(role.enabled,false);
    await assert.rejects(f.core.action({action:'create_role',role:{id:'api-bad',name:'Bad',description:'Review',profileId,apiModel:'fixture/plain'}}),/مدل|model/i);
    assert.equal(f.core.state.roles.some(r=>r.id==='api-bad'),false);
  }finally{await f.core.close();}
});

test('disabled roles are rejected for new plans and existing group sends without erasing history',async()=>{
  const f=fixture(),manager=new ConversationManager({orchestrator:f.core});f.core.roleConversationManager=manager;
  try{
    const group=await manager.action({action:'conversation_create',kind:'group',title:'Fixture group',roleIds:['qa']});
    await f.core.action({action:'set_role_enabled',roleId:'qa',enabled:false});
    assert.throws(()=>validatePlan(plan,f.core.state.roles),/غیرفعال|disabled/i);
    await assert.rejects(manager.action({action:'conversation_create',kind:'group',title:'New',roleIds:['qa']}),/غیرفعال|disabled/i);
    const before=structuredClone(manager.conversation(group.id));
    await assert.rejects(manager.action({action:'conversation_send',conversationId:group.id,requestId:randomUUID(),text:'Fixture',attachmentIds:[]}),/غیرفعال|disabled/i);
    assert.deepEqual(manager.conversation(group.id),before,'refused send must not create a partial group turn');
    await f.core.action({action:'set_role_enabled',roleId:'qa',enabled:true});
    assert.equal(validatePlan(plan,f.core.state.roles).tasks.length,1);
  }finally{await manager.close();await f.core.close();}
});

test('cannot turn off a role with a planned, ready, running or uncertain task',async()=>{
  const f=fixture();try{
    for(const status of ['planned','ready','preparing','running','unknown_delivery']){
      f.core.state.tasks=[{id:randomUUID(),roleId:'qa',status}];
      await assert.rejects(f.core.action({action:'set_role_enabled',roleId:'qa',enabled:false}),/تسک|کار|اجرا|نامشخص/i);
      assert.notEqual(f.core.state.roles.find(r=>r.id==='qa').enabled,false);
    }
    f.core.state.tasks=[{id:randomUUID(),roleId:'qa',status:'response_ready'}];
    await f.core.action({action:'set_role_enabled',roleId:'qa',enabled:false});
    assert.equal(f.core.state.tasks[0].status,'response_ready');
  }finally{await f.core.close();}
});

test('a queued group member blocks disable and turning off after interruption preserves group history',async()=>{
  const f=fixture(),manager=new ConversationManager({orchestrator:f.core});f.core.roleConversationManager=manager;
  let release;const gate=new Promise(resolve=>{release=resolve;});manager.groupModel=async()=>{await gate;return {model:'fixture',inputModalities:['text']};};
  try{
    const group=await manager.action({action:'conversation_create',kind:'group',title:'Fixture',roleIds:['qa']});
    await manager.action({action:'conversation_send',conversationId:group.id,requestId:randomUUID(),text:'Fixture',attachmentIds:[]});
    await assert.rejects(f.core.action({action:'set_role_enabled',roleId:'qa',enabled:false}),/گروه|گفتگو|اجرا/i);
    const stored=manager.conversation(group.id);stored.groupTurns[0].stopRequested=true;release();await Promise.allSettled([...manager.pending]);
    await f.core.action({action:'set_role_enabled',roleId:'qa',enabled:false});
    assert.equal(manager.conversation(group.id).messages.length,1);
  }finally{release();await manager.close();await f.core.close();}
});

test('turning off CoS prevents both manual and autonomous planning before dispatch',async()=>{
  const f=fixture(),manager=new ConversationManager({orchestrator:f.core});f.core.roleConversationManager=manager;
  const autonomous=new AutonomousRunManager({orchestrator:f.core,conversations:manager,refreshInterval:0});
  try{
    f.core.state.projects.push({id:'fixture-project',path:f.root,goal:'Fixture',criteria:'Fixture'});
    await f.core.action({action:'set_role_enabled',roleId:'cos',enabled:false});
    await assert.rejects(f.core.action({action:'plan',projectId:'fixture-project',profileId:'fixture-cos'}),/غیرفعال|disabled/i);
    await assert.rejects(autonomous.action({action:'autonomous_run',projectId:'fixture-project',requestId:randomUUID(),coordinatorProfileId:'fixture-cos'}),/غیرفعال|disabled/i);
    assert.equal(f.core.state.tasks.length,0);assert.equal(f.core.state.autonomousRuns.length,0);
  }finally{await autonomous.close();await manager.close();await f.core.close();}
});

test('automatic runs exclude accounts whose assigned execution roles are all disabled and receive enabled role templates',async()=>{
  const f=fixture(),manager=new ConversationManager({orchestrator:f.core});f.core.roleConversationManager=manager;
  const autonomous=new AutonomousRunManager({orchestrator:f.core,conversations:manager,refreshInterval:0});autonomous.plan=async()=>{};
  try{
    f.core.state.projects.push({id:'fixture-project',path:f.root,goal:'Fixture',criteria:'Fixture'});
    f.core.state.roles.push({id:'dev',name:'Developer',description:'Implement with evidence',profileId:'fixture-spare'});
    await f.core.action({action:'set_role_enabled',roleId:'qa',enabled:false});
    const id=randomUUID();await autonomous.action({action:'autonomous_run',projectId:'fixture-project',requestId:id,coordinatorProfileId:'fixture-cos'});
    const run=f.core.state.autonomousRuns.find(r=>r.id===id);
    assert.deepEqual(run.eligibleProfiles,['fixture-spare']);assert.deepEqual(run.roleTemplates.map(r=>r.id),['dev']);
    assert.match(autonomous.instructionsFor({autonomousRunId:id},null),/Implement with evidence/);
    await assert.rejects(f.core.action({action:'set_role_enabled',roleId:'dev',enabled:false}),/خودکار|اجرا/i);
  }finally{await autonomous.close();await manager.close();await f.core.close();}
});

test('a second enabled role keeps a shared account eligible without re-enabling the disabled role',async()=>{
  const f=fixture(),manager=new ConversationManager({orchestrator:f.core});
  const autonomous=new AutonomousRunManager({orchestrator:f.core,conversations:manager,refreshInterval:0});autonomous.plan=async()=>{};
  try{
    f.core.state.projects.push({id:'fixture-project',path:f.root,goal:'Fixture',criteria:'Fixture'});
    f.core.state.roles.push({id:'developer',name:'Developer',description:'Implementation',profileId:'fixture-worker'});
    await f.core.action({action:'set_role_enabled',roleId:'qa',enabled:false});
    const id=randomUUID();await autonomous.action({action:'autonomous_run',projectId:'fixture-project',requestId:id,coordinatorProfileId:'fixture-cos'});
    const run=f.core.state.autonomousRuns.find(r=>r.id===id);
    assert.ok(run.eligibleProfiles.includes('fixture-worker'));assert.ok(run.eligibleProfiles.includes('fixture-spare'));
    assert.deepEqual(run.roleTemplates.map(r=>r.id),['developer']);
  }finally{await autonomous.close();await manager.close();await f.core.close();}
});

test('a persisted ready task cannot start with a disabled registered role',async()=>{
  const f=fixture();let prepared=false;
  try{
    await f.core.action({action:'set_role_enabled',roleId:'qa',enabled:false});
    const project={id:'fixture-project',path:f.root,plan:{version:1,approved:true,status:'ready'},run:null};
    f.core.state.projects.push(project);f.core.state.tasks.push({id:randomUUID(),projectId:project.id,planVersion:1,roleId:'qa',profileId:'fixture-worker',status:'ready'});
    f.core.worktrees={identity:async()=>({sourceRoot:f.root}),prepareRun:async()=>{prepared=true;throw Error('must not prepare a run');}};
    await assert.rejects(f.core.action({action:'start',projectId:project.id}),/غیرفعال|disabled/i);
    assert.equal(prepared,false);assert.equal(project.run,null);
  }finally{await f.core.close();}
});

test('validated planner tasks carry the selected role responsibility to the worker',async()=>{
  const f=fixture();try{
    const project={id:'fixture-project',path:f.root,plan:{version:1,status:'generating'},scheduler:null};
    f.core.state.projects.push(project);
    const planner=f.core.makeTask(project,{roleId:'cos',planVersion:1,status:'running',profileId:'fixture-cos'});f.core.state.tasks.push(planner);
    await f.core.consume(planner,{status:'response_ready',finalResponse:JSON.stringify({...plan,readiness:'ready',blockers:[]}),events:[]});
    const task=f.core.state.tasks.find(t=>t.roleId==='qa');
    assert.equal(project.plan.status,'ready');assert.ok(task);assert.match(task.prompt,/Verify evidence/);assert.match(task.prompt,/Allowed paths/);
  }finally{await f.core.close();}
});

test('an autonomous project agent passes its selected responsibility into its actual task prompt',async()=>{
  const f=fixture();try{
    const project={id:'fixture-project',path:f.root,plan:null,scheduler:null};f.core.state.projects.push(project);
    f.core.start=async()=>({status:'fixture-only'});
    const run={id:randomUUID(),projectId:project.id,agents:[{id:'fixture-coordinator'}],repoRun:{runId:'fixture'}};
    const document={goal:'Verify behavior',executionMode:'collaborative',agents:[{id:'qa-agent',name:'Quality',role:'QA',description:'Capture revision and exact evidence',profileId:'fixture-worker'}],tasks:[{id:'work',title:'Verify',description:'Inspect behavior',agentId:'qa-agent',roleId:'qa-agent',profileId:'fixture-worker',dependsOn:[],allowedPaths:['report.txt'],acceptance:['Evidence exists'],output:{kind:'file',path:'report.txt'}}]};
    await f.core.applyAutonomousPlan({run,document,sourceConversationId:'fixture-conversation',sourceMessageId:'fixture-message'});
    const task=f.core.state.tasks.find(t=>t.autonomousRunId===run.id);assert.ok(task);assert.match(task.prompt,/Capture revision and exact evidence/);
  }finally{await f.core.close();}
});

test('the real local HTTP route requires a session and persists role toggles',async()=>{
  const f=fixture();let app,restored;
  try{
    app=await startServer({dataRoot:f.root,orchestrator:f.core,uiRoot:path.resolve('UI')});
    const body=JSON.stringify({action:'set_role_enabled',roleId:'qa',enabled:false});
    assert.equal((await fetch(app.origin+'/api/action',{method:'POST',headers:{'Content-Type':'application/json',Origin:app.origin},body})).status,403);
    const login=await fetch(app.launch.url,{redirect:'manual'}),cookie=login.headers.get('set-cookie').split(';')[0];
    const headers={Cookie:cookie,Origin:app.origin,'Content-Type':'application/json'};
    const response=await fetch(app.origin+'/api/action',{method:'POST',headers,body});assert.equal(response.status,200);assert.equal((await response.json()).data.enabled,false);
    const state=await (await fetch(app.origin+'/api/state',{headers:{Cookie:cookie}})).json();
    assert.equal(state.roles.find(r=>r.id==='qa').enabled,false);assert.equal(state.capabilities.roleToggle,true);assert.equal(state.capabilities.roleCreate,true);
    await app.close();app=null;
    restored=new Orchestrator({dataRoot:f.root,storageRoot:path.join(f.root,'isolated-accounts'),engine:engine(),refreshInterval:0});
    assert.equal(restored.state.roles.find(r=>r.id==='qa').enabled,false);
  }finally{if(app)await app.close();if(restored)await restored.close();else if(!f.core.closed)await f.core.close();}
});
