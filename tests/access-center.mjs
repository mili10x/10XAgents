
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {startServer} from '../runtime/server.mjs';
import {AccessMcpClient} from '../runtime/access-mcp.mjs';

test('legacy project context reaches the harness without chat storage, secret values or repeated native discovery',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-center-'));
  const old={projects:[{id:'known',name:'Known',path:root,goal:'Deliver',criteria:'Verify',repo:{url:'https://user:password@example.org/repo',branch:'main'},plan:{prompt:'private history'}},{id:'removed'}],projectRemovals:[{id:'removed'}]};
  const state=JSON.stringify(old);fs.writeFileSync(path.join(root,'state.json'),state);
  fs.writeFileSync(path.join(root,'conversations.json'),'untouched legacy bytes');
  const backend={owner:'10XAgents',mode:'in_process',pid:process.pid};let probes=0,lists=0;
  const bridge={async call(action,input){
    if(action==='access_identity'){probes++;return {backend};}
    if(action==='access_sites'){lists++;return {backend,sites:[{id:'example',name:'Example'}]};}
    if(action==='access_site')return {backend,site:{id:input.siteId,name:'Example',ftp:{password:'fixture-secret'}}};
    if(action==='access_credential_types')return {backend,success:true,credentials:[{kind:'ftp',lastWritten:null,secret:'fixture-secret'}]};
    throw Error('Unexpected native action');
  }};
  const start=()=>startServer({dataRoot:root,accessBridge:bridge,launchFile:path.join(root,'host-launch-'+process.pid+'.json')});
  let app=await start();
  try{
    const mcp=new AccessMcpClient(root),session=await mcp.session();
    const projects=await mcp.call('10xaccess_list_projects',{});
    assert.deepEqual(projects.projects.map(p=>p.id),['known']);
    const context=await mcp.call('10xaccess_get_project_context',{project_id:'known'});
    assert.equal(context.project.branch,'main');assert.equal(context.project.repository,'');
    assert(!JSON.stringify(context).includes('private history'));
    await assert.rejects(mcp.call('10xaccess_get_project_context',{project_id:'removed'}));
    const site=await mcp.call('10xaccess_get_site',{site_id:'example'});
    const credentials=await mcp.call('10xaccess_list_site_credentials',{site_id:'example'});
    assert.equal(site.site.id,'example');assert.equal(credentials.credentials[0].kind,'ftp');
    assert(!JSON.stringify([site,credentials]).includes('fixture-secret'));
    assert.equal(probes,1);assert.equal(lists,0);
    const headers={Cookie:session.cookie,Origin:session.origin,'Content-Type':'application/json'};
    const send=(input,h=headers)=>fetch(app.origin+'/api/action',{method:'POST',headers:h,body:JSON.stringify(input)});
    for(const action of ['conversation_create','conversation_send','start','plan','approve_plan','create_role','start_autonomous']){
      assert.equal((await send({action})).status,404);
    }
    for(const endpoint of ['/api/models','/api/conversations/123','/legacy','/marked.umd.js']){
      assert.equal((await fetch(app.origin+endpoint,{headers})).status,404);
    }
    assert.equal((await fetch(app.origin+'/api/projects')).status,403);
    assert.equal((await send({action:'save_project'},{...headers,Origin:'http://example.invalid'})).status,403);
    const args={action:'save_project',...context.project,siteId:'example',goal:'Updated'};
    assert.equal((await send(args)).status,200);
    await app.close();app=await start();
    const revised=await mcp.call('10xaccess_get_project_context',{project_id:'known'});
    assert.equal(revised.project.goal,'Updated');assert.equal(revised.project.siteId,'example');
    assert.equal(fs.readFileSync(path.join(root,'state.json'),'utf8'),state);
    assert.equal(fs.readFileSync(path.join(root,'conversations.json'),'utf8'),'untouched legacy bytes');
  }finally{await app.close();fs.rmSync(root,{recursive:true,force:true});}
});
