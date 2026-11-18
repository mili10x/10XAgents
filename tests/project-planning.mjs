// Deterministic planning responses; actual Git/files verify the host inspection boundary.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {Orchestrator,validatePlan} from '../runtime/orchestrator.mjs';
import {WorktreeManager} from '../runtime/worktrees.mjs';
import {inspectProject,projectFile} from '../runtime/project-inspection.mjs';
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'tenx-project-inspection-'));
const role={id:'coder',profileId:'fixture',name:'Writer',description:'Fixture'};
const ready={readiness:'ready',blockers:[],summary:'Implement actual code',tasks:[{id:'code',title:'Code',description:'Implement',roleId:'coder',dependsOn:[],allowedPaths:['app.js'],acceptance:['Runs']}]};
const git=(root,args)=>execFileSync('git',['-c',`safe.directory=${root}`,'-c','core.hooksPath=NUL','-C',root,...args],{encoding:'utf8',windowsHide:true,env:{...process.env,GIT_AUTHOR_NAME:'Fixture',GIT_AUTHOR_EMAIL:'fixture@localhost',GIT_COMMITTER_NAME:'Fixture',GIT_COMMITTER_EMAIL:'fixture@localhost'}}).trim();

test('cancelled planner cannot remain generating live or after restart',async()=>{
  const root=temp(),engine={listAccounts:()=>[],close:async()=>{}};let core=new Orchestrator({dataRoot:root,engine,refreshInterval:0});
  try{const p=await core.action({action:'create_project',name:'Cancellation fixture',path:root,goal:'Fixture only',criteria:'Correct plan state'});p.plan={version:1,status:'generating',approved:false,tasks:[]};const t=core.makeTask(p,{roleId:'cos',status:'running'});core.state.tasks.push(t);
    await core.consume(t,{status:'cancelled',events:[]});assert.equal(p.plan.status,'failed');p.plan.status='generating';core.save();await core.close();core=new Orchestrator({dataRoot:root,engine,refreshInterval:0});assert.equal(core.project(p.id).plan.status,'failed');assert.equal(core.project(p.id).plan.approved,false);
  }finally{await core.close();}
});

test('host inspection supplies actual Git and source without model shell; private paths and links are denied',async()=>{
  const root=temp(),source=path.join(root,'source');fs.mkdirSync(source);fs.writeFileSync(path.join(source,'README.md'),'Actual fixture source');fs.writeFileSync(path.join(source,'.env'),'SECRET_MUST_NOT_LEAK');git(source,['init']);git(source,['add','README.md']);git(source,['commit','-m','Fixture']);
  const core={worktrees:new WorktreeManager({root:path.join(root,'trees')})},evidence=await inspectProject(core,{path:source});
  assert.equal(evidence.head,git(source,['rev-parse','HEAD']));assert.equal(evidence.cwd,source);assert.equal(evidence.files[0].content,'Actual fixture source');assert(!JSON.stringify(evidence).includes('SECRET_MUST_NOT_LEAK'));assert.equal(evidence.access,'host-scoped-read-only');
  assert.throws(()=>projectFile(source,'.env'),/Private/);assert.throws(()=>projectFile(source,'../outside'),/escaping/);
  fs.symlinkSync(os.tmpdir(),path.join(source,'escape'),'junction');assert.throws(()=>projectFile(source,'escape/outside.txt'),/links/);
  assert.equal(git(source,['log','--format=%s','-1']),'Fixture');
});

test('blocked or missing readiness cannot create executable tasks; persisted false-ready plan is blocked on restart',async()=>{
  const root=temp(),source=path.join(root,'source');fs.mkdirSync(source);let sends=0;
  const engine={listAccounts:()=>[{profileId:'fixture',name:'Fixture',appKind:'codex',loggedIn:true}],close:async()=>{},sendTask:async()=>{sends++;return {status:'response_ready',response:JSON.stringify({readiness:'blocked',blockers:['No required evidence'],summary:'Inspection unavailable',tasks:[]})};}};
  let core=new Orchestrator({dataRoot:path.join(root,'data'),engine,refreshInterval:0});const project=await core.action({action:'create_project',name:'Fixture',path:source,goal:'Implement code',criteria:'Runnable'});await core.action({action:'save_roles',roles:[role]});
  await assert.rejects(core.action({action:'plan',projectId:project.id,profileId:'fixture'}),/inspection blocked/);assert.equal(sends,0);assert.equal(project.plan.status,'blocked');assert.equal(core.state.tasks.length,0);
  fs.writeFileSync(path.join(source,'README.md'),'Fixture');git(source,['init']);git(source,['add','.']);git(source,['commit','-m','Fixture']);await core.action({action:'plan',projectId:project.id,profileId:'fixture'});await Promise.all([...core.pending]);assert.equal(project.plan.status,'blocked');assert.equal(project.plan.approved,false);assert.equal(core.state.tasks.filter(task=>task.roleId!=='cos').length,0);assert.equal(sends,1);
  await assert.rejects(core.action({action:'approve_plan',projectId:project.id,version:project.plan.version}),/ready/);await assert.rejects(core.action({action:'start',projectId:project.id}),/valid plan/);
  engine.sendTask=async()=>({status:'response_ready',response:JSON.stringify({summary:ready.summary,tasks:ready.tasks})});await core.action({action:'plan',projectId:project.id,profileId:'fixture'});await Promise.all([...core.pending]);assert.equal(project.plan.status,'failed');assert.equal(core.state.tasks.filter(task=>task.roleId!=='cos').length,0);
  project.plan={version:3,status:'ready',approved:true,summary:'به‌علت مسدودبودن اجرای حتی فرمان‌های فقط‌خواندنی',tasks:ready.tasks};core.state.tasks.push({...core.makeTask(project,{}),status:'ready'});core.save();await core.close();
  core=new Orchestrator({dataRoot:path.join(root,'data'),engine,refreshInterval:0});assert.equal(core.project(project.id).plan.status,'blocked');assert.equal(core.project(project.id).plan.approved,false);assert.equal(core.state.tasks.at(-1).status,'blocked');await core.close();
  assert.throws(()=>validatePlan({...ready,readiness:'blocked',blockers:['Denied']},[role]),/Plan blocked/);assert.throws(()=>validatePlan({...ready,blockers:['Still missing']},[role]),/Plan blocked/);
});
