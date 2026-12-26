import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import {pathToFileURL} from 'node:url';
import {ProjectRegistry} from '../runtime/project-registry.mjs';
import {sourceEngineRoot} from '../runtime/mind-changes.mjs';
import {startServer} from '../runtime/server.mjs';
import {AccessMcpClient} from '../runtime/access-mcp.mjs';

test('only validated AgentOS routes project into both panel and MCP, without registry writes',async()=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'tx-pr-'));
  const registry=path.join(base,'runtime'), root=path.join(base,'data');
  process.env.TENX_AGENTOS_REGISTRY_ROOT=registry;
  process.env.TENX_AGENTS_ROOT=path.join(base,'projects');
  const {resolveTrackingRoute}=await import(pathToFileURL(path.resolve(sourceEngineRoot(),'engine/project-tracking.mjs')));
  const projection={registry,resolve:resolveTrackingRoute};
  function add(id){
    const reg=path.join(registry,'projects',id),codeRoot=path.join(base,'src',id);
    const containerRoot=path.join(base,'projects',id),trackingRoot=path.join(containerRoot,'.agentos');
    const roots={codeRoot,containerRoot,trackingRoot};
    for(const dir of [reg,codeRoot,path.join(trackingRoot,'tasks')])fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(reg,'workspace.json'),JSON.stringify(roots));
    fs.writeFileSync(path.join(reg,'project.json'),JSON.stringify({project_id:id,status:'ACTIVE',name:id}));
    fs.writeFileSync(path.join(trackingRoot,'project.json'),JSON.stringify({...roots,projectId:id}));
    return {...roots,reg};
  }
  const {codeRoot,trackingRoot}=add('DEMO');
  const pending=add('PENDING');
  fs.writeFileSync(path.join(pending.reg,'.registration-pending'),'1');
  const stale=add('STALE');
  fs.writeFileSync(path.join(stale.trackingRoot,'project.json'),JSON.stringify({...stale,projectId:'WRONG'}));
  const missing=add('MISSING');
  fs.renameSync(path.join(missing.trackingRoot,'tasks'),path.join(missing.trackingRoot,'old-tasks'));
  const local=new ProjectRegistry(root);
  local.save({name:'Local metadata',path:codeRoot,siteId:'explicit',goal:'preserved'});
  const fileBefore=fs.readFileSync(local.file);
  const isolated=await ProjectRegistry.open(root);
  assert.equal(isolated.list()[0].managed,undefined);
  const projects=await ProjectRegistry.open(root,projection);
  assert.deepEqual(projects.list(),[{id:'DEMO',name:'Local metadata',path:codeRoot,siteId:'explicit',managed:true,trackingRoot}]);
  assert.equal(projects.get('DEMO').goal,'preserved');
  assert.throws(()=>projects.save({id:'DEMO',path:codeRoot,name:'edited'}),e=>e.status===403);
  assert.throws(()=>projects.save({path:codeRoot,name:'alias'}),e=>e.status===409);
  const backend={pid:process.pid,mode:'in_process',owner:'10XAgents'};
  const app=await startServer({dataRoot:root,trackingProjection:projection,accessClient:{identity:async()=>({backend})},launchFile:path.join(root,'host-launch-'+process.pid+'.json')});
  try {
    const client=new AccessMcpClient(root);
    const list=await client.execute('10xaccess_list_projects',{});
    assert.deepEqual(list.projects,projects.list());
    const context=await client.execute('10xaccess_get_project_context',{project_id:'DEMO'});
    assert.equal(context.project.trackingRoot,trackingRoot);
    assert.deepEqual(fs.readFileSync(local.file),fileBefore);
    assert(!fs.existsSync(path.join(missing.trackingRoot,'tasks')));
    add('ADDED');
    assert.equal((await client.execute('10xaccess_list_projects',{})).projects.length,2);
  }finally{await app.close();}
});
