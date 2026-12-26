import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL} from 'node:url';
import {registerHooks} from 'node:module';

// Use isolated module copies. Neither a real host session nor operator policy
// is needed. The installed path must resolve the same guard as integrated MCP.
test('Mind protection covers installed MCP, bundled MCP and panel before dispatch',async t=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-auth-'));
  const mind=path.join(tmp,'10xMind');
  const engine=path.join(mind,'engine','source-authority.mjs');
  const previous=process.env.TENX_SOURCE_ENGINE_ROOT;
  process.env.TENX_SOURCE_ENGINE_ROOT=path.join(tmp,'invalid-override');
  const hooks=registerHooks({
    resolve(name,context,next) {
      if(name==='file:///E:/10xMind/engine/source-authority.mjs')
        return {shortCircuit:true,url:pathToFileURL(engine).href};
      return next(name,context);
    }
  });
  t.after(()=>{
    hooks.deregister();
    if(previous===undefined) delete process.env.TENX_SOURCE_ENGINE_ROOT;
    else process.env.TENX_SOURCE_ENGINE_ROOT=previous;
    fs.rmSync(tmp,{recursive:true,force:true});
  });
  fs.mkdirSync(path.dirname(engine),{recursive:true});
  fs.writeFileSync(engine,"export function assertHostWrite(site,file){if(site==='demo' && file==='/hold') throw Error('SOURCE_HOLD synthetic');}");
  const dirs=[path.join(tmp,'Programs','10XAgents'),path.join(mind,'integrations','10xagents')];
  const runtime=file=>new URL('../runtime/'+file,import.meta.url);
  const guard=/SOURCE_HOLD synthetic/;
  const mutations={write:{content:'x',expected_sha256:'absent'},upload:{local_path:'synthetic'},delete:{is_directory:false},mkdir:{}};
  for (const dir of dirs) {
    const target=path.join(dir,'runtime');
    fs.mkdirSync(target,{recursive:true});
    for(const file of ['access-mcp.mjs','worktrees.mjs','mind-changes.mjs','request-trace.mjs','transfer-control.mjs','access-client.mjs'])
      fs.copyFileSync(runtime(file),path.join(target,file));
    const module=name=>import(pathToFileURL(path.join(target,name+'.mjs')).href);
    const {AccessMcpClient}=await module('access-mcp');
    const mcp=new AccessMcpClient(tmp);
    mcp.session=()=>{throw Error('fixture session');};
    const common={confirm:true,site_id:'demo',event_id:'event-001',remote_path:'/hold'};
    for(const [action,fields] of Object.entries(mutations)){
      const send=(overrides={})=>mcp.execute('10xaccess_ftp_'+action,{...common,...fields,...overrides});
      await assert.rejects(send(),guard);
      await assert.rejects(send({remote_path:'/other'}),/fixture session/);
      await assert.rejects(send({confirm:false}),/confirmation/);
    }
    if(dir!==dirs[0])continue;
    const {TransferControl}=await module('transfer-control');
    const panel=new TransferControl(tmp,{action:async()=>({read:true})},{});
    const send=(kind,options={})=>panel.action({action:'access_ftp_'+kind,operationId:'event-002',siteId:'demo',remotePath:'/hold',...options});
    for(const kind of Object.keys(mutations))await assert.rejects(send(kind,{destinationPath:'/other'}),guard);
    for(const kind of ['copy','move'])await assert.rejects(send(kind,{sourcePath:'/other',destinationPath:'/hold',remotePath:'/other'}),guard);
    await assert.rejects(send('move',{sourcePath:'/hold',destinationPath:'/other'}),guard);
    assert.deepEqual(await send('read'),{read:true});
  }
});
