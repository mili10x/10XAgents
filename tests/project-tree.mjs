import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {projectDirectory,projectFile} from '../runtime/project-inspection.mjs';
import {Orchestrator} from '../runtime/orchestrator.mjs';
import {startServer} from '../runtime/server.mjs';

const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'tenx-workspace-tree-'));
const engine=()=>({listAccounts:()=>[],close:async()=>{}});

test('project tree lists actual immediate files while excluding private paths and links',async()=>{
  const root=temp(),outside=temp();fs.mkdirSync(path.join(root,'src'));
  fs.writeFileSync(path.join(root,'README.md'),'readme');fs.writeFileSync(path.join(root,'.env'),'secret');
  fs.writeFileSync(path.join(root,'src','entry.js'),'export const ok = 1;');fs.mkdirSync(path.join(root,'.git'));
  fs.symlinkSync(outside,path.join(root,'outside-link'),'junction');
  const top=await projectDirectory(root);const names=top.entries.map(item=>item.name);
  assert(names.includes('src'));assert(names.includes('README.md'));assert(!names.includes('.env'));assert(!names.includes('.git'));assert(!names.includes('outside-link'));
  const nested=await projectDirectory(root,'src');assert.deepEqual(nested.entries.map(item=>item.path),['src/entry.js']);
  assert.equal(projectFile(root,'src/entry.js').content,'export const ok = 1;');
  await assert.rejects(projectDirectory(root,'outside-link'));await assert.rejects(projectDirectory(root,'../'));
  await assert.rejects(projectDirectory(root,'.git'));assert.throws(()=>projectFile(root,'.env'));
});

test('large directories paginate without duplicate or missing visible entries',async()=>{
  const root=temp();for(let i=0;i<181;i++)fs.writeFileSync(path.join(root,`f${String(i).padStart(3,'0')}.js`),'x');
  const first=await projectDirectory(root),second=await projectDirectory(root,'',first.nextOffset);
  assert.equal(first.entries.length,160);assert.equal(second.entries.length,21);assert.equal(second.nextOffset,null);
  assert.equal(new Set([...first.entries,...second.entries].map(item=>item.path)).size,181);
  await assert.rejects(projectDirectory(root,'',-1));await assert.rejects(projectDirectory(root,'',16001));
});

test('authenticated local API restricts tree and file reads to a registered project',async()=>{
  const root=temp(),data=temp(),id=randomUUID();fs.writeFileSync(path.join(root,'code.js'),'const answer = 42;');fs.writeFileSync(path.join(root,'.env'),'secret');
  const core=new Orchestrator({dataRoot:data,storageRoot:path.join(data,'accounts'),engine:engine(),refreshInterval:0});
  core.state.projects=[{id,name:'Fixture',path:root,goal:'',criteria:'',plan:null}];core.save();
  core.imported=()=>({projects:[{id:'import-fixture',name:'Imported fixture',path:root,readOnly:true}],tasks:[],errors:[]});
  const app=await startServer({dataRoot:data,orchestrator:core,uiRoot:path.resolve('UI')});
  try{
    const endpoint=`/api/project-tree?projectId=${id}`;assert.equal((await fetch(app.origin+endpoint)).status,403);
    const login=await fetch(app.launch.url,{redirect:'manual'});const cookie=login.headers.get('set-cookie').split(';')[0],headers={Cookie:cookie};
    const get=async url=>{const response=await fetch(app.origin+url,{headers});return {status:response.status,body:await response.json()};};
    const listing=await get(endpoint);assert.equal(listing.status,200);assert(listing.body.data.entries.some(item=>item.name==='code.js'));assert(!listing.body.data.entries.some(item=>item.name==='.env'));
    const file=await get(`/api/project-file?projectId=${id}&path=code.js`);assert.equal(file.status,200);assert.equal(file.body.data.content,'const answer = 42;');
    assert.equal((await get(`/api/project-file?projectId=${id}&path=.env`)).status,409);
    assert.equal((await get(`/api/project-tree?projectId=${id}&path=..%2F`)).status,409);
    assert.equal((await get(`/api/project-tree?projectId=${randomUUID()}`)).status,404);
    assert.equal((await get(`/api/project-tree?projectId=${id}&offset=-1`)).status,409);
    assert.equal((await get('/api/project-tree?projectId=import-fixture')).status,200);
    core.state.projectRemovals.push({id:'import-fixture'});assert.equal((await get('/api/project-tree?projectId=import-fixture')).status,404);
  }finally{await app.close();}
});
