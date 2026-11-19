import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import {AccessMcpClient} from '../runtime/access-mcp.mjs';

test('absent, authenticated, stale, warming and ambiguous app sessions; concurrent start and restart',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-session-fixture-')),servers=[];
  const child=spawn(process.execPath,['-e','process.stdin.resume()'],{stdio:['pipe','ignore','ignore'],windowsHide:true});
  await once(child,'spawn');let starts=0,ready=true;
  async function open(hostPid){
    const key=randomBytes(32).toString('hex'),cookie='tenx_session='+randomBytes(32).toString('hex');
    const server=http.createServer((req,res)=>{
      if(req.url==='/?key='+key){res.writeHead(303,{'Set-Cookie':cookie+'; HttpOnly; SameSite=Strict','Location':'/'});res.end();return;}
      if(req.url==='/api/access/sites'&&req.headers.cookie===cookie){
        res.writeHead(ready?200:503);res.end(JSON.stringify({ok:ready,data:{backend:{owner:'10XAgents',mode:'in_process',pid:hostPid}}}));return;
      }
      res.writeHead(req.url==='/api/access/identity'?404:403);res.end();
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));servers.push(server);
    const origin='http://127.0.0.1:'+server.address().port;
    fs.writeFileSync(path.join(root,'host-launch-'+hostPid+'.json'),JSON.stringify({pid:process.pid,url:origin+'/?key='+key}));
    return origin;
  }
  try{
    const inspect=new AccessMcpClient(root);
    await assert.rejects(inspect.session(),{code:'NO_HOST'});
    fs.writeFileSync(path.join(root,'host-launch-999999999.json'),'{}');
    const client=new AccessMcpClient(root,{startHost:async()=>{starts++;await open(process.pid);}});
    const [first,again]=await Promise.all([client.session(),client.session()]);assert.deepEqual(first,again);assert.equal(starts,1);
    ready=false;await assert.rejects(inspect.session(),{code:'HOST_STARTING'});
    const timer=setTimeout(()=>{ready=true;},120);await client.session();clearTimeout(timer);assert.equal(starts,1);
    await open(child.pid);await assert.rejects(client.session(),{code:'AMBIGUOUS_HOST'});assert.equal(starts,1);
    await new Promise(resolve=>servers[0].close(resolve));const recovered=await client.session();
    assert.notEqual(recovered.origin,first.origin);assert.notEqual(recovered.cookie,first.cookie);
    assert.equal(starts,1);
  }finally{
    for(const server of servers)if(server.listening){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    const exited=once(child,'exit');child.stdin.end();await exited;
  }
});
