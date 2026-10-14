import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {startServer} from '../runtime/server.mjs';import {MediaStore,MAX_ATTACHMENT_BYTES} from '../runtime/media.mjs';import {transcribeAudio} from '../runtime/voice.mjs';

test('fixture real private HTTP: attachment upload/retrieval gate, byte preservation, type safety and size boundary',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-media-http-'));
 const manager={snapshot:()=>[],detail:async()=>({fixture:true}),models:async()=>({fixture:true}),action:async()=>({fixture:true}),close:async()=>{}};
 const runtime={snapshot:()=>({ok:true}),action:async()=>({fixture:true}),close:async()=>{}};
 const media=new MediaStore({dataRoot:root});const app=await startServer({dataRoot:root,orchestrator:runtime,conversationManager:manager,mediaStore:media,uiRoot:root});
 try{
  const upload=app.origin+'/api/attachments?name=proof.txt&mime=text%2Fplain';
  assert.equal((await fetch(upload,{method:'POST',headers:{Origin:app.origin},body:'private exact fixture\n'})).status,403);
  const login=await fetch(app.launch.url,{redirect:'manual'}),cookie=login.headers.get('set-cookie').split(';')[0];
  const headers={Cookie:cookie,Origin:app.origin,'Content-Type':'application/octet-stream'};
  assert.equal((await fetch(upload,{method:'POST',headers:{...headers,Origin:'https://foreign.invalid'},body:'fixture'})).status,403);
  const bytes=Buffer.from('private exact fixture\n'),response=await fetch(upload,{method:'POST',headers,body:bytes});assert.equal(response.status,200);
  const attachment=(await response.json()).data;assert.equal(attachment.kind,'file');assert.equal(attachment.size,bytes.length);
  assert.equal((await fetch(app.origin+attachment.url)).status,403);
  const download=await fetch(app.origin+attachment.url,{headers:{Cookie:cookie}});assert.deepEqual(Buffer.from(await download.arrayBuffer()),bytes);assert.match(download.headers.get('content-disposition'),/^attachment/);
  assert.equal((await fetch(app.origin+'/api/attachments?name=..%2Fsecret.txt',{method:'POST',headers,body:'fixture'})).status,400);
  assert.equal((await fetch(upload,{method:'POST',headers,body:Buffer.alloc(MAX_ATTACHMENT_BYTES+1)})).status,413);
  const svg=await fetch(app.origin+'/api/attachments?name=script.svg&mime=image%2Fsvg%2Bxml',{method:'POST',headers,body:'<svg onload="alert(1)" />'});const svgMeta=(await svg.json()).data;assert.equal(svgMeta.kind,'file');assert.equal(svgMeta.mime,'application/octet-stream');
  const stored=new MediaStore({dataRoot:root});assert.equal(stored.get(attachment.id).name,'proof.txt');assert.equal(stored.text(attachment.id),'private exact fixture\n');
  assert.equal((await fetch(app.origin+'/api/models?profileId=fixture')).status,403);
  assert.equal((await fetch(app.origin+'/api/conversations/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',{headers:{Cookie:cookie}})).status,200);
 }finally{await app.close();}
});

test('fixture audio without API connection fails before network instead of inventing transcript',async()=>{
 const oldKey=process.env.OPENAI_API_KEY;delete process.env.OPENAI_API_KEY;const oldFetch=globalThis.fetch;let called=false;globalThis.fetch=async()=>{called=true;throw new Error('Unexpected network');};
 try{await assert.rejects(transcribeAudio({file:'fixture.wav',attachment:{mime:'audio/wav',name:'fixture.wav'}}),e=>e.status===503);assert.equal(called,false);}finally{globalThis.fetch=oldFetch;if(oldKey)process.env.OPENAI_API_KEY=oldKey;}
});
