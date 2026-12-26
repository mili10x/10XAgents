import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { startServer } from '../runtime/server.mjs';
import { ftpFixture } from './ftp-fixture.mjs';

const dll=process.env.TENX_TEST_FIXTURE_DLL || path.join(import.meta.dirname,'FtpHarness','bin','Debug','net8.0-windows10.0.17763.0','Fixture.dll');
const sha=b=>createHash('sha256').update(b).digest('hex');
function lines(child){
  child.stderr.on('data',b=>process.stderr.write(b));
  const iterator=readline.createInterface({input:child.stdout})[Symbol.asyncIterator]();
  return async message=>{
    child.stdin.write(JSON.stringify(message)+'\n');
    const reply=await iterator.next();
    assert(!reply.done,'Fixture process terminated');
    return JSON.parse(reply.value);
  };
}

test('stdio MCP and HTTP share native FTP operations on loopback', {skip:!fs.existsSync(dll), timeout:120000},async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tx-l-'));
  const fixture=ftpFixture('127.0.0.1'),port=await fixture.ready;
  const options={windowsHide:true,stdio:['pipe','pipe','pipe']};
  const native=spawn('dotnet',[dll,String(port)],{...options,env:{...process.env,TENX_FIXTURE_APPROVE:'1'}});
  const send=lines(native);
  const accessBridge={async call(action,payload){
    const reply=await send({action,payload});
    if (reply.backend) reply.backend.pid=process.pid; // Fixture simulates the in-process desktop host.
    if (action==='access_ftp_write' && payload.operationId==='lost-reply' && reply.success) {
      throw Error('Test interruption after successful native write');
    }
    if (reply.error) throw Error(reply.error);
    return reply;
  }};
  process.env.TENX_AGENTOS_REGISTRY_ROOT=root;
  fs.mkdirSync(path.join(root,'access'));
  fs.writeFileSync(path.join(root,'access','projects.json'),JSON.stringify({version:1,projects:
    ['ftp','alias'].map(siteId=>({siteId,id:'project-'+siteId,path:root}))}));
  let app,stdio;
  try {
    app=await startServer({dataRoot:root,launchFile:path.join(root,'host-launch-'+process.pid+'.json'),accessBridge});
    const login=await fetch(app.launch.url,{redirect:'manual'});
    const headers={Cookie:login.headers.get('set-cookie').split(';')[0],Origin:app.origin,'Content-Type':'application/json'};
    const panel=async request=>{
      const wire=await fetch(app.origin+'/api/action',{method:'POST',headers,body:JSON.stringify({siteId:'ftp',...request})});
      const result=await wire.json();
      assert(result.ok && result.data?.success,JSON.stringify(result));
      return result.data;
    };
    stdio=spawn(process.execPath,[path.resolve(import.meta.dirname,'../runtime/access-mcp.mjs'),'--no-start'],
      {...options,env:{...process.env,TENXAGENTS_DATA_ROOT:root}});
    const rpc=lines(stdio);
    let id=1;
    await rpc({jsonrpc:'2.0',id,method:'initialize',params:{clientInfo:{name:'Loopback'}}});
    const mcp=async(name,args)=>{
      const reply=await rpc({jsonrpc:'2.0',id:++id,method:'tools/call',params:{name:'10xaccess_ftp_'+name,arguments:{site_id:'ftp',...args}}});
      assert.equal(reply.result.isError,false,reply.result.content[0].text);
      return JSON.parse(reply.result.content[0].text);
    };
    const op={action:'access_ftp_write',operationId:'text-0001',remotePath:'/code/my-test.txt',content:'hello\n',expectedSha256:'absent'};
    const text=await panel(op);
    assert.equal(text.changeReceipt.after,sha(op.content));
    assert.equal(fixture.files.get(op.remotePath)?.toString(),op.content);
    const replay=await mcp('write',{event_id:op.operationId,remote_path:op.remotePath,content:op.content,expected_sha256:'absent',confirm:true});
    assert.equal(replay.replayed,true);
    await mcp('mkdir',{remote_path:'/code/my-directory',event_id:'dir-0001',confirm:true});
    const bytes=Buffer.alloc(6*1024*1024,0x8d);
    const local=path.join(root,'test.bin');
    fs.writeFileSync(local,bytes);
    const upload=await mcp('upload',{local_path:local,remote_path:'/code/my-test.bin',event_id:'upload-0001',confirm:true});
    assert.equal(upload.changeReceipt.after,sha(bytes));
    assert.equal(sha(fixture.files.get('/code/my-test.bin')),sha(bytes));
    await panel({action:'access_ftp_copy',operationId:'copy-0001',sourcePath:op.remotePath,destinationPath:'/code/my-copy.txt'});
    await panel({action:'access_ftp_move',operationId:'move-0001',sourcePath:'/code/my-copy.txt',destinationPath:'/code/my-moved.txt'});
    assert(!fixture.files.has('/code/my-copy.txt'));
    assert.equal(fixture.files.get('/code/my-moved.txt').toString(),op.content);
    await mcp('delete',{event_id:'delete-0001',remote_path:op.remotePath,is_directory:false,confirm:true});
    assert(!fixture.files.has(op.remotePath));
    await panel({action:'access_ftp_delete',operationId:'delete-0002',remotePath:'/code/my-directory',confirmPath:'/code/my-directory',isDirectory:true});
    assert(!fixture.dirs.has('/code/my-directory'));
    assert.equal((await mcp('pending',{})).pending,null);
    await assert.rejects(panel({...op,operationId:'lost-reply',remotePath:'/code/interrupted.txt'}),/Test interruption/);
    const {pending}=await mcp('pending',{});
    assert.equal(pending.observedSha256,sha(op.content));
    const cleared=await mcp('resolve',{operation_id:pending.operationId,lock_id:pending.lockId,
      remote_path:pending.remotePath,expected_observed_sha256:pending.observedSha256,reason:'Fixture user approval',confirm:true});
    assert.equal(cleared.transferConfirmed,false);
    assert.equal((await mcp('pending',{})).pending,null);
  } finally {
    stdio?.stdin.end();
    native.stdin.end();
    if (app) await app.close();
    await fixture.close();
  }
});
