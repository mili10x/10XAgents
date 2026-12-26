import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {changeEngine} from '../runtime/mind-changes.mjs';
import {startServer} from '../runtime/server.mjs';

const sha='4f3c2a1e7b6d5c4a3f2e1d0c9b8a7f6e5d4c3b2a190817161514131211100f0e';
const backend={owner:'10XAgents',mode:'in_process',version:'fixture',pid:123,registry:'fixture',credentialPrefix:'10XAgents:',capabilities:['sites','test','list','read','write','upload','download','mkdir','copy','move','delete','activity']};

test('authenticated Access HTTP preserves guarded edit and verified backup evidence',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenxagents-access-http-')),calls=[];
  process.env.TENX_AGENTOS_REGISTRY_ROOT=root;
  fs.mkdirSync(path.join(root,'access'));
  fs.writeFileSync(path.join(root,'access','projects.json'),JSON.stringify({version:1,projects:[{id:'demo',path:root,siteId:'fixture'}]}));
  const accessClient={
    async getSite(){return {backend,site:{id:'fixture',ftp:{host:'loopback.test',port:21}}};},
    async listSites(){return {readAt:new Date().toISOString(),backend,sites:[{id:'fixture',name:'Fixture site',domain:'fixture.local',remotePath:'/public_html',protocol:'ftp',ftp:{protocol:'ftp'},services:{ftp:true,cpanel:false},credentials:{ftp:true,cpanel:false}}]};},
    async action(input){
      calls.push(structuredClone(input));
      if(input.action==='access_ftp_list')return {siteId:'fixture',remotePath:input.remotePath,success:true,message:'پوشه خوانده شد.',backend,readAt:new Date().toISOString(),count:1,truncated:false,items:[{name:'app.js',path:'/public_html/app.js',directory:false,size:26,modified:'2026-10-15T12:00:00Z',permissions:'rw-r--r--'}]};
      if(input.action==='access_ftp_read')return {siteId:'fixture',remotePath:input.remotePath,success:true,message:'فایل خوانده شد.',backend,file:{remotePath:input.remotePath,content:'export const version = 1;\n',bytes:26,sha256:sha}};
      if(input.action==='access_ftp_pending')return {success:true,pending:null};
      if(input.action==='access_ftp_verify')return {success:true,observedSha256:sha};
      if(input.action==='access_ftp_write')return {siteId:'fixture',success:true,message:'ذخیره و readback تأیید شد.',backend,result:{remotePath:input.remotePath,bytes:26,sha256:createHash('sha256').update(input.content).digest('hex'),verified:true,previousExisted:true,previousSha256:sha,backupPath:'C:\\fixture\\backup\\app.js',rolledBack:false}};
      throw new Error(`Unexpected access action: ${input.action}`);
    }
  };
  let app;
  try{
    app=await startServer({dataRoot:root,accessClient});
    assert.equal((await fetch(app.origin+'/api/access/sites')).status,403);
    const login=await fetch(app.launch.url,{redirect:'manual'}),cookie=login.headers.get('set-cookie').split(';')[0],headers={Cookie:cookie,Origin:app.origin,'Content-Type':'application/json'};
    const sites=await fetch(app.origin+'/api/access/sites',{headers:{Cookie:cookie}});assert.equal(sites.status,200);assert.equal((await sites.json()).data.backend.mode,'in_process');
    const action=async body=>{const response=await fetch(app.origin+'/api/action',{method:'POST',headers,body:JSON.stringify(body)});assert.equal(response.status,200);return (await response.json()).data;};
    const listed=await action({action:'access_ftp_list',siteId:'fixture',remotePath:'/public_html'});assert.equal(listed.items[0].path,'/public_html/app.js');
    const read=await action({action:'access_ftp_read',siteId:'fixture',remotePath:'/public_html/app.js',maxBytes:4194304});assert.equal(read.file.sha256,sha);
    const written=await action({action:'access_ftp_write',operationId:'edit-0001',siteId:'fixture',remotePath:'/public_html/app.js',content:'export const version = 2;\n',expectedSha256:sha});
    assert.equal(written.result.verified,true);assert.match(written.result.backupPath,/backup/);
    assert.deepEqual(calls.at(-1),{expectedSiteRevision:'',expectedNetworkId:'',action:'access_ftp_write',operationId:'edit-0001',siteId:'fixture',remotePath:'/public_html/app.js',content:'export const version = 2;\n',expectedSha256:sha});
  }finally{
    if(app)await app.close();
    const db=path.join(root,'host-journals','.destinations');
    if (fs.existsSync(db)) (await changeEngine()).openStore(db).close();
    const resolved=path.resolve(root),temp=path.resolve(os.tmpdir());
    if(!resolved.startsWith(`${temp}${path.sep}`)||!path.basename(resolved).startsWith('tenxagents-access-http-'))throw new Error(`Refusing to remove unexpected fixture path: ${resolved}`);
    fs.rmSync(resolved,{recursive:true,force:true});
  }
});
