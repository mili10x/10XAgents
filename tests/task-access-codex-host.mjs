import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {CodexConnection,scopedCodexOptions,verifyScopedCodexThread} from '../runtime/codex-client.mjs';
import {taskReadTool} from '../runtime/task-access.mjs';

test('installed Codex resolves scoped thread overrides and advertises task tools to a loopback fixture provider', {timeout:30000}, async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-codex-protocol-')),cwd=path.join(root,'project');
  fs.mkdirSync(cwd);
  const inventory=Promise.withResolvers();
  const seen=[];
  const mock=http.createServer(async(req,res)=>{
    seen.push(req.method+' '+req.url);
    if(req.method==='POST'&&req.url==='/v1/responses'){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const body=JSON.parse(Buffer.concat(chunks));
      inventory.resolve(body.tools||[]);
    }
    res.writeHead(400,{'Content-Type':'application/json'});res.end('{"error":{"message":"End of local fixture probe"}}');
  });
  await new Promise(resolve=>mock.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+mock.address().port+'/v1';
  const env={};
  for(const key of ['SystemRoot','PATH','PATHEXT','LOCALAPPDATA','APPDATA','USERPROFILE','TEMP','TMP','COMSPEC','PROGRAMFILES','PROGRAMFILES(X86)'])
    if(process.env[key])env[key]=process.env[key];
  Object.assign(env,{CODEX_HOME:root,OPENAI_API_KEY:'synthetic-fixture',OPENAI_BASE_URL:url,NO_PROXY:'127.0.0.1,localhost',OTEL_SDK_DISABLED:'true'});
  const overrides={model_provider:'fixture','model_providers.fixture.name':'Fixture','model_providers.fixture.base_url':url,
    'model_providers.fixture.wire_api':'responses','model_providers.fixture.supports_websockets':false,
    'mcp_servers.fixture.enabled':false,'mcp_servers.fixture.url':url,'analytics.enabled':false};
  const engine={stopProcess:child=>child.kill(),getProfile:()=>({appKind:'codex'}),inspectProfileAuth:()=>({loggedIn:true}),getProfilePaths:()=>({codexHome:root}),
    spawnProcess:(bin,args,opts)=>spawn(bin,[...args,...Object.entries(overrides).flatMap(([key,value])=>['-c',key+'='+JSON.stringify(value)])],{...opts,cwd,env})};
  const conn=new CodexConnection({engine,profileId:'synthetic'});
  conn.on('notification',note=>{if(note.method==='error'||note.method==='turn/completed')seen.push(note.method+' '+JSON.stringify(note.params?.error||note.params?.turn?.error||null));});
  try{
    await conn.connect();const common=await scopedCodexOptions(conn,cwd);
    const thread=await conn.rpc('thread/start',{cwd,model:'fixture/model',permissions:':read-only',approvalPolicy:'never',
      ephemeral:true,allowProviderModelFallback:false,...common,dynamicTools:[{name:taskReadTool,description:'Fixture read',
        inputSchema:{type:'object',properties:{},additionalProperties:false}}]});
    assert.equal(thread.modelProvider,'fixture');assert.equal(thread.model,'fixture/model');
    assert(thread.activePermissionProfile?.id===':read-only'||thread.sandbox?.type==='readOnly');
    await verifyScopedCodexThread(conn,thread.thread.id);
    await conn.rpc('turn/start',{threadId:thread.thread.id,input:[{type:'text',text:'Synthetic tool inventory check',text_elements:[]}],
      model:'fixture/model',permissions:':read-only',approvalPolicy:'never'});
    const tools=await Promise.race([inventory.promise,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('Local fixture provider did not receive tool inventory: '+seen.join(', '))),10000);timer.unref();})]);
    const names=tools.flatMap(t=>t.type==='namespace'?(t.tools||[]).map(child=>child.name):[t.name||t.type]);
    assert(names.includes(taskReadTool),'Missing scoped tool. Advertised: '+names.join(', '));
    assert(names.every(name=>[taskReadTool,'request_user_input'].includes(name)),'Unexpected fixture tool surface: '+names.join(', '));
  }finally{await conn.close();mock.closeAllConnections();await new Promise(resolve=>mock.close(resolve));}
});
