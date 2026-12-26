import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import readline from 'node:readline';
import {fileURLToPath} from 'node:url';
import {startServer} from '../runtime/server.mjs';

test('stdio adapter reaches the authenticated 10XAgents host and guards mutations',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-access-mcp-')), calls=[];
  const backend={owner:'10XAgents',mode:'in_process',version:'fixture',pid:process.pid};
  process.env.TENX_AGENTOS_REGISTRY_ROOT=root;
  fs.mkdirSync(path.join(root,'access'));
  fs.writeFileSync(path.join(root,'access','projects.json'),JSON.stringify({version:1,projects:[{id:'demo',path:root,siteId:'fixture'}]}));
  let deleted=false;
  const accessClient={async getSite(){return {backend,site:{id:'fixture',ftp:{host:'loopback.test',port:21}}};},async identity(){return {backend};},async listSites(){return {backend,sites:[{id:'fixture',name:'Fixture'}]};},async action(input){
    if(input.action==='access_ftp_pending')return {success:true,pending:null};
    if(input.action==='access_ftp_verify')return {success:true,observedSha256:deleted?'absent':'1'.repeat(64)};
    calls.push(input);deleted=true;
    return {success:true,message:'fixture success',backend,result:{verified:true,writeConfirmed:true,contentMatched:true}};
  }};
  let app,child;
  try{
    app=await startServer({dataRoot:root,launchFile:path.join(root,`host-launch-${process.pid}.json`),accessClient});
    fs.writeFileSync(path.join(root,'host-launch-99999999.json'),'{"url":"http://127.0.0.1:1/?key='+('a'.repeat(64))+'","pid":99999999}');
    child=spawn(process.execPath,[fileURLToPath(new URL('../runtime/access-mcp.mjs',import.meta.url)),'--no-start'],{env:{...process.env,TENXAGENTS_DATA_ROOT:root},stdio:['pipe','pipe','pipe']});
    const rl=readline.createInterface({input:child.stdout}),it=rl[Symbol.asyncIterator]();
    const call=async(id,method,params)=>{child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');const next=await Promise.race([it.next(),new Promise((_,reject)=>setTimeout(()=>reject(Error('MCP response timeout')),5000))]);return JSON.parse(next.value);};
    assert.equal((await call(1,'initialize',{clientInfo:{name:'Fixture harness'}})).result.serverInfo.name,'10xagents-access');
    const catalog=(await call(2,'tools/list',{})).result.tools;
    assert.equal(catalog.length,21);
    const edit=catalog.find(tool=>tool.name==='10xaccess_edit_worktree');
    assert.equal(edit.annotations.readOnlyHint,false);
    for(const field of ['assignment_id','path','expected_sha256','old_text','new_text','event_id','confirm'])assert(edit.inputSchema.required.includes(field));
    const sites=await call(3,'tools/call',{name:'10xaccess_list_sites',arguments:{}});
    assert.equal(JSON.parse(sites.result.content[0].text).sites[0].id,'fixture');
    const denied=await call(4,'tools/call',{name:'10xaccess_ftp_delete',arguments:{site_id:'fixture',remote_path:'/test',is_directory:false}});
    assert.equal(denied.result.isError,true);assert.equal(calls.length,0);
    const accepted=await call(5,'tools/call',{name:'10xaccess_ftp_delete',arguments:{site_id:'fixture',remote_path:'/test',is_directory:false,event_id:'delete-0001',confirm:true}});
    assert.equal(accepted.result.isError,false);assert.equal(calls[0].confirmPath,'/test');
    await app.close();app=null;
    const offline=await call(6,'tools/call',{name:'10xaccess_list_sites',arguments:{}});
    assert.equal(offline.result.isError,true);
    const folder=path.join(root,'access','requests');
    const entries=fs.readdirSync(folder).flatMap(file=>fs.readFileSync(path.join(folder,file),'utf8').trim().split('\n').map(JSON.parse));
    assert.equal(entries.length,4);
    const measured=entries.find(e=>e.Request.operation==='list_sites'&&e.Type==='success').Request;
    assert.equal(measured.harness,'Fixture harness');
    assert.equal(measured.rpcOut,Buffer.byteLength(JSON.stringify(sites)));
    assert.equal(measured.rpcIn,Buffer.byteLength(JSON.stringify({jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'10xaccess_list_sites',arguments:{}}})));
    assert.equal(measured.received,null);assert.equal(measured.remoteMs,null);
    assert.equal(entries.filter(e=>e.Type==='error').length,2);
    child.stdin.end();await new Promise(resolve=>child.once('exit',resolve));
  }finally{child?.kill();if(app)await app.close();}
});
