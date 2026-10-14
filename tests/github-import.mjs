import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID,createHash} from 'node:crypto';
import {Orchestrator} from '../runtime/orchestrator.mjs';
const fixture=()=>new Orchestrator({dataRoot:fs.mkdtempSync(path.join(os.tmpdir(),'tenx-repo-fixture-')),storageRoot:'Z:\\absent-fixture',engine:{listAccounts:()=>[],close:async()=>{}},refreshInterval:0});
const input=()=>({action:'create_github_project',requestId:randomUUID(),repository:'fixture/repo',name:'Explicit fixture',goal:'Fixture goal',criteria:'Fixture acceptance'});

test('import boundary fixture: unavailable account, non-live repo and forged URL cannot start clone',async()=>{
  const core=fixture();try{
    await assert.rejects(core.action({...input(),requestId:'not-an-id'}),/UUID/);
    core.githubRepos=async()=>({available:false,repos:[]});await assert.rejects(core.action(input()),/unavailable/);
    core.githubRepos=async()=>({available:true,repos:[]});await assert.rejects(core.action(input()),/current live/);
    core.githubRepos=async()=>({available:true,repos:[{nameWithOwner:'fixture/repo',url:'https://another.invalid/fixture/repo',defaultBranchRef:{name:'main'}}]});await assert.rejects(core.action(input()),/current live/);
    assert.equal(core.state.repositoryImports.length,0);assert.equal(fs.existsSync(path.join(core.dataRoot,'repositories')),false);
  }finally{await core.close();}
});
test('import receipt fixture: completed request returns existing project; unresolved request cannot clone again',async()=>{
  const core=fixture();try{
    const request=input(),signature=createHash('sha256').update(JSON.stringify({name:request.name,goal:request.goal,criteria:request.criteria,repository:request.repository})).digest('hex');
    core.state.projects.push({id:'fixture-project'});core.state.repositoryImports.push({requestId:request.requestId,signature,status:'completed',projectId:'fixture-project'});
    core.githubRepos=async()=>{throw new Error('Must not access network for duplicate receipt');};
    assert.equal((await core.action(request)).id,'fixture-project');assert.equal(core.state.projects.length,1);
    await assert.rejects(core.action({...request,name:'Changed parameters'}),/another project/);
    core.state.repositoryImports[0].status='unknown_delivery';await assert.rejects(core.action(request),/unresolved/);
  }finally{await core.close();}
});
