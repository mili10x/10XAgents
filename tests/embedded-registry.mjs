import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {ProjectRegistry} from '../runtime/project-registry.mjs';
import {sourceEngineRoot} from '../runtime/mind-changes.mjs';
import {AccessMcpClient} from '../runtime/access-mcp.mjs';
import {startServer} from '../runtime/server.mjs';

test('Windows app and MCP use Mind core and refuse stale roots', {skip:process.platform!=='win32'}, async t=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'tx-embedded-'));
  const engine=path.join(base,'10xMind'), registry=path.join(engine,'core','runtime');
  const projects=path.join(engine,'core','projects');
  const old=path.join(base,'AgentOS');
  const root=path.join(base,'Local','10XAgents');
  const trackingSource=path.join(sourceEngineRoot(),'engine','project-tracking.mjs');
  const oldEnv={...process.env};
  t.after(()=>{
    for (const k of ['LOCALAPPDATA','TENX_SOURCE_ENGINE_ROOT','TENX_AGENTOS_REGISTRY_ROOT','TENX_AGENTOS_RUNTIME_ROOT','TENX_AGENTS_ROOT']) {
      if (oldEnv[k]==null) delete process.env[k]; else process.env[k]=oldEnv[k];
    }
  });
  Object.assign(process.env,{LOCALAPPDATA:path.dirname(root),TENX_SOURCE_ENGINE_ROOT:engine,
    TENX_AGENTOS_REGISTRY_ROOT:registry,TENX_AGENTOS_RUNTIME_ROOT:registry,TENX_AGENTS_ROOT:projects});
  for(const dir of [path.join(engine,'engine'),path.join(registry,'projects'),projects,path.join(old,'projects'),path.join(old,'runtime'),root]) {
    fs.mkdirSync(dir,{recursive:true});
  }
  fs.copyFileSync(trackingSource,path.join(engine,'engine','project-tracking.mjs'));
  function add(id,source=true) {
    const reg=path.join(registry,'projects',id);
    const codeRoot=id==='TENXMIND'?engine:id==='10XOS'?registry:path.join(base,'src',id);
    const containerRoot=path.join(projects,id),trackingRoot=path.join(containerRoot,'.agentos');
    const roots={codeRoot,containerRoot,trackingRoot};
    const dirs=[reg,path.join(trackingRoot,'tasks')];if(source)dirs.push(codeRoot);
    for(const dir of dirs)fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(reg,'workspace.json'),JSON.stringify(roots));
    fs.writeFileSync(path.join(reg,'project.json'),JSON.stringify({project_id:id,status:'ACTIVE',name:id}));
    fs.writeFileSync(path.join(trackingRoot,'project.json'),JSON.stringify({...roots,projectId:id}));
  }
  add('TENXMIND');add('10XOS');add('ONLINE');add('OFFLINE',false);
  const empty=new ProjectRegistry(root);
  const bytes=fs.readFileSync(empty.file);
  process.env.TENX_AGENTOS_REGISTRY_ROOT=path.join(old,'runtime');
  await assert.rejects(ProjectRegistry.open(root),e=>e.status===503);
  process.env.TENX_AGENTOS_REGISTRY_ROOT=registry;
  process.env.TENX_AGENTS_ROOT=path.join(old,'projects');
  await assert.rejects(ProjectRegistry.open(root),e=>e.status===503);
  process.env.TENX_AGENTS_ROOT=projects;
  const launchFile=path.join(root,'host-launch-'+process.pid+'.json');
  const backend={pid:process.pid,mode:'in_process',owner:'10XAgents'};
  const app=await startServer({launchFile,accessClient:{identity:async()=>({backend})}});
  t.after(async()=>app.close());
  const loginUrl=new URL(JSON.parse(fs.readFileSync(launchFile,'utf8')).url);
  const login=await fetch(loginUrl,{redirect:'manual'});
  assert.equal(login.status,303);
  const panel=async endpoint=>{
    const res=await fetch(loginUrl.origin+endpoint,{headers:{Cookie:login.headers.get('set-cookie').split(';')[0]}});
    assert.equal(res.status,200);
    return (await res.json()).data;
  };
  const viaPanel=(await panel('/api/projects')).projects;
  assert.deepEqual(viaPanel.map(p=>p.id).sort(),['10XOS','ONLINE','TENXMIND']);
  assert(viaPanel.every(p=>p.managed&&p.trackingRoot===path.join(projects,p.id,'.agentos')));
  const clients=[AccessMcpClient];
  if(process.env.TEST_10XAGENTS_MIND_ADAPTER){
    clients.push((await import(pathToFileURL(process.env.TEST_10XAGENTS_MIND_ADAPTER))).AccessMcpClient);
  }
  for(const Client of clients){
    const client=new Client(root);
    assert.deepEqual((await client.execute('10xaccess_list_projects',{})).projects,viaPanel);
    for(const p of viaPanel){
      const viaChat=await client.execute('10xaccess_get_project_context',{project_id:p.id});
      assert.deepEqual(viaChat,await panel('/api/project-context?id='+p.id));
    }
  }
  assert.deepEqual(fs.readFileSync(empty.file),bytes);
});