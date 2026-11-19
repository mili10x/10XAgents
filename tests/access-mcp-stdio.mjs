import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import readline from 'node:readline';
import {fileURLToPath} from 'node:url';
import {Orchestrator} from '../runtime/orchestrator.mjs';
import {startServer} from '../runtime/server.mjs';

test('stdio adapter reaches the authenticated 10XAgents host and guards mutations',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-access-mcp-')), calls=[];
  const core=new Orchestrator({dataRoot:root,engine:{listAccounts:()=>[],close:async()=>{}},refreshInterval:0});
  const backend={owner:'10XAgents',mode:'in_process',version:'fixture',pid:process.pid};
  const accessClient={async listSites(){return {backend,sites:[{id:'fixture',name:'Fixture'}]};},async action(input){calls.push(input);return {success:true,message:'fixture success',backend};}};
  let app,child;
  try{
    app=await startServer({dataRoot:root,launchFile:path.join(root,`host-launch-${process.pid}.json`),orchestrator:core,accessClient});
    fs.writeFileSync(path.join(root,'host-launch-99999999.json'),'{"url":"http://127.0.0.1:1/?key='+('a'.repeat(64))+'","pid":99999999}');
    child=spawn(process.execPath,[fileURLToPath(new URL('../runtime/access-mcp.mjs',import.meta.url))],{env:{...process.env,TENXAGENTS_DATA_ROOT:root},stdio:['pipe','pipe','pipe']});
    const rl=readline.createInterface({input:child.stdout}),it=rl[Symbol.asyncIterator]();
    const call=async(id,method,params)=>{child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');const next=await Promise.race([it.next(),new Promise((_,reject)=>setTimeout(()=>reject(Error('MCP response timeout')),5000))]);return JSON.parse(next.value);};
    assert.equal((await call(1,'initialize',{})).result.serverInfo.name,'10xagents-access');
    assert.equal((await call(2,'tools/list',{})).result.tools.length,11);
    const sites=await call(3,'tools/call',{name:'10xaccess_list_sites',arguments:{}});
    assert.equal(JSON.parse(sites.result.content[0].text).sites[0].id,'fixture');
    const denied=await call(4,'tools/call',{name:'10xaccess_ftp_delete',arguments:{site_id:'fixture',remote_path:'/test',is_directory:false}});
    assert.equal(denied.result.isError,true);assert.equal(calls.length,0);
    const accepted=await call(5,'tools/call',{name:'10xaccess_ftp_delete',arguments:{site_id:'fixture',remote_path:'/test',is_directory:false,confirm:true}});
    assert.equal(accepted.result.isError,false);assert.equal(calls[0].confirmPath,'/test');
    await app.close();app=null;
    const offline=await call(6,'tools/call',{name:'10xaccess_list_sites',arguments:{}});
    assert.equal(offline.result.isError,true);
    child.stdin.end();await new Promise(resolve=>child.once('exit',resolve));
  }finally{child?.kill();if(app)await app.close();else await core.close();}
});
