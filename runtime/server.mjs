#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import readline from 'node:readline';
import { Orchestrator, defaultDataRoot, ActionError } from './orchestrator.mjs';
import { ConversationManager } from './conversations.mjs';
import { MediaStore, MAX_ATTACHMENT_BYTES } from './media.mjs';
import { transcribeAudio, voiceCapabilities } from './voice.mjs';
import { AutonomousRunManager } from './autonomous.mjs';
import { AccountsStore } from './accounts-store.mjs';
import { NativeAccountsBridge } from './native-accounts-bridge.mjs';
import { AccessClient } from './access-client.mjs';
import { ApiAgent } from './api-agent.mjs';
import { projectDirectory, projectFile } from './project-inspection.mjs';

const appRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const assets=new Map([['/',['index.html','text/html; charset=utf-8']],['/index.html',['index.html','text/html; charset=utf-8']],['/app.js',['app.js','text/javascript; charset=utf-8']],['/main.js',['main.js','text/javascript; charset=utf-8']],['/styles.css',['styles.css','text/css; charset=utf-8']],['/style.css',['style.css','text/css; charset=utf-8']],['/app-icon.png',['app-icon.png','image/png']]]);
const equal=(a,b)=>typeof a==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
assets.set('/selects.js',['selects.js','text/javascript; charset=utf-8']);
assets.set('/marked.umd.js',['marked.umd.js','text/javascript; charset=utf-8']);
function atomic(file,value) {fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=file+'.'+randomUUID()+'.tmp';fs.writeFileSync(tmp,JSON.stringify(value)+'\n',{flag:'wx',mode:0o600});fs.renameSync(tmp,file);}
async function jsonBody(req) {
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw new ActionError('JSON content type required',400);
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new ActionError('Invalid JSON body',400);}
}

export async function startServer({port=0,dataRoot=defaultDataRoot(),launchFile,orchestrator,conversationManager,mediaStore,autonomousManager,nativeBridge,accessBridge,apiBridge,accessClient,uiRoot=path.join(appRoot,'ui')}={}) {
  if(!Number.isInteger(port)||port<0||port>65535)throw new ActionError('Invalid port');
  if(launchFile&&!path.isAbsolute(launchFile))throw new ActionError('Launch file must be absolute');
  const runtime=orchestrator||new Orchestrator({dataRoot});
  const media=mediaStore||new MediaStore({dataRoot,transcribe:transcribeAudio});
  const api=apiBridge?new ApiAgent({bridge:apiBridge,orchestrator:runtime,media,dataRoot}):null;
  runtime.apiAgent=api;
  const access=accessClient||new AccessClient({nativeBridge:accessBridge});
  const conversations=conversationManager||new ConversationManager({orchestrator:runtime,media,apiAgent:api,accessClient:accessBridge||accessClient?access:null});
  runtime.roleConversationManager=conversations;
  const autonomous=autonomousManager||(runtime.state?.tasks?new AutonomousRunManager({orchestrator:runtime,conversations}):null);
  const accounts=new AccountsStore({core:runtime,nativeBridge,conversations,dataRoot});
  const apiAction=async input=>{
    if(!apiBridge)throw new ActionError('مخزن API فقط در برنامهٔ ویندوزی خصوصی در دسترس است.',503);
    const action=String(input.action||'');
    if(!['api_status','api_save_key','api_remove_key','api_rename_key','api_select_key','api_test','api_models','api_complete'].includes(action))throw new ActionError('عملیات مخزن API مجاز نیست.',400);
    const payload={};
    if(input.keyId!==undefined){if(typeof input.keyId!=='string'||! /^[0-9a-f-]{36}$/i.test(input.keyId))throw new ActionError('کلید انتخاب‌شده معتبر نیست.',400);payload.keyId=input.keyId;}
    if(['api_remove_key','api_rename_key','api_select_key'].includes(action)&&!payload.keyId)throw new ActionError('کلید را از فهرست انتخاب کنید.',400);
    if(['api_save_key','api_rename_key'].includes(action)){if(typeof input.name!=='string'||!input.name.trim()||input.name.trim().length>80)throw new ActionError('عنوان کلید را وارد کنید؛ حداکثر ۸۰ نویسه.',400);payload.name=input.name.trim();}
    if(action==='api_remove_key'&&(api?.list().some(task=>['running','unknown_delivery'].includes(task.status)&&task.apiKeyId===payload.keyId)||runtime.state?.tasks?.some(task=>['preparing','running','unknown_delivery'].includes(task.status)&&task.apiKeyId===payload.keyId)))throw new ActionError('این کلید در یک تسک در حال اجرا یا نامشخص استفاده می‌شود؛ پس از پایان یا توقف تأییدشده حذف کنید.',409);
    if(action==='api_save_key'){
      const provider=input.provider||'openrouter';if(!['openrouter','cline-cli','openai-compatible'].includes(provider))throw new ActionError('سرویس معتبر نیست.',400);
      if(provider!=='cline-cli'&&(typeof input.key!=='string'||input.key.length<1||input.key.length>2048))throw new ActionError('کلید API معتبر نیست.',400);
      payload.key=provider==='cline-cli'?'':input.key;payload.provider=provider;
      if(input.baseUrl!==undefined){if(typeof input.baseUrl!=='string'||input.baseUrl.length>2048)throw new ActionError('آدرس API معتبر نیست.',400);payload.baseUrl=input.baseUrl;}
      if(input.freeOnly!==undefined){if(typeof input.freeOnly!=='boolean')throw new ActionError('سیاست هزینه معتبر نیست.',400);payload.freeOnly=input.freeOnly;}
    }
    if(action==='api_complete'){
      if(typeof input.model!=='string'||input.model.length<2||input.model.length>200||typeof input.prompt!=='string'||!input.prompt.trim())throw new ActionError('مدل یا متن درخواست معتبر نیست.',400);
      payload.model=input.model;payload.prompt=input.prompt;
    }
    const result=await api.call(action,payload);
    if(['api_save_key','api_remove_key','api_rename_key','api_select_key'].includes(action))await api.refreshAccounts(true);
    return result;
  };
  const launchKey=randomBytes(32).toString('hex'),session=randomBytes(32).toString('hex');
  let authority,origin,closing=false;
  const server=http.createServer(async(req,res)=>{
    const send=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));};
    try {
      if(closing)return send(503,{ok:false,error:'Runtime is shutting down'});
      if(req.headers.host!==authority)return send(403,{ok:false,error:'Host denied'});
      const url=new URL(req.url,origin);
      if(req.method==='GET'&&url.pathname==='/'&&url.searchParams.has('key')) {
        if(!equal(url.searchParams.get('key'),launchKey))return send(403,{ok:false,error:'Session key denied'});
        res.writeHead(303,{'Location':'/','Set-Cookie':`tenx_session=${session}; HttpOnly; SameSite=Strict; Path=/`,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});return res.end();
      }
      const cookies=String(req.headers.cookie||'').split(';').map(v=>v.trim());
      if(!cookies.some(c=>c.startsWith('tenx_session=')&&equal(c.slice(13),session)))return send(403,{ok:false,error:'Private session required'});
      if(req.method==='POST') {
        if(req.headers.origin!==origin)return send(403,{ok:false,error:'Origin denied'});
        if(url.pathname==='/api/attachments')return send(200,{ok:true,data:await media.upload(req,{name:url.searchParams.get('name'),mime:url.searchParams.get('mime')})});
        if(url.pathname!=='/api/action')return send(404,{ok:false,error:'Endpoint not found'});
        const input=await jsonBody(req);const action=String(input.action||'');
        if(action==='remove_project'&&(conversations.snapshot().some(c=>c.projectId===input.projectId&&['running','unknown_delivery'].includes(c.status))||api?.list().some(t=>t.projectId===input.projectId&&t.status==='running')))throw new ActionError('ابتدا گفتگوی فعال یا اجرای API پروژه را متوقف کنید.',409);
        if(action==='dismiss_api_notice'){
          if(!api)throw new ActionError('API output service unavailable',503);
          return send(200,{ok:true,data:api.dismissNotice(input)});
        }
        if(['output_api_accept','output_api_delete'].includes(action)){
          if(!api)throw new ActionError('API output service unavailable',503);
          const data=api.reviewOutput(input,action==='output_api_delete');
          // Embedded chat summaries are snapshots; scrub deleted delivery text there too.
          if(action==='output_api_delete'&&conversations.state){for(const c of conversations.state.conversations)for(const message of c.messages)if(message.apiTasks)message.apiTasks=message.apiTasks.map(t=>t.id===input.taskId?data:t);conversations.save();}
          return send(200,{ok:true,data});
        }
        if(['access_save_site','access_delete_site','access_save_credential','access_merge_missing'].includes(action)&&conversations.changeAccessSettings){
          const data=await conversations.changeAccessSettings(action!=='access_merge_missing'&&typeof input.siteId==='string'?input.siteId:null,()=>access.action(input));
          return send(200,{ok:true,data});
        }
        const data=action.startsWith('conversation_')?await conversations.action(input):action.startsWith('account_')?await accounts.action(input):action.startsWith('access_')?await access.action(input):action.startsWith('api_')?await apiAction(input):await runtime.action(input);return send(200,{ok:true,data});
      }
      if(req.method!=='GET')return send(405,{ok:false,error:'Method not allowed'});
      if(url.pathname==='/api/state'){await api?.refreshAccounts();return send(200,{...runtime.snapshot(),accountManagement:accounts.snapshot(),conversations:conversations.snapshot(),apiTasks:api?.list()||[],conversationCapabilities:{brainProviders:conversations.capabilities?.().brainProviders||['codex'],freeApiTools:!!api,audio:voiceCapabilities(),maxAttachmentBytes:MAX_ATTACHMENT_BYTES,maxAttachments:8}});}
      if(url.pathname==='/api/project-tree'||url.pathname==='/api/project-file'){
        const id=url.searchParams.get('projectId'),relative=url.searchParams.get('path')||'';
        if(!id||id.length>128)throw new ActionError('پروژهٔ معتبر انتخاب کنید.',400);
        const p=runtime.isProjectRemoved?.(id)?null:(runtime.state?.projects||[]).find(item=>item.id===id)||(runtime.imported?.().projects||[]).find(item=>item.id===id);
        if(!p)throw new ActionError('پروژه در فهرست جاری پیدا نشد.',404);
        try{
          if(url.pathname==='/api/project-file')return send(200,{ok:true,data:projectFile(p.path,relative)});
          const raw=url.searchParams.get('offset')||'0';if(!/^\d{1,5}$/.test(raw))throw new Error('صفحهٔ نقشه معتبر نیست.');
          return send(200,{ok:true,data:await projectDirectory(p.path,relative,Number(raw))});
        }catch(error){throw new ActionError('خواندن نقشهٔ پروژه ناموفق بود: '+error.message,409);}
      }
      if(/^\/api\/api-tasks\/[0-9a-f-]+\/output$/i.test(url.pathname)){if(!api)throw new ActionError('API task service unavailable',503);const output=api.output(url.pathname.split('/')[3]);res.writeHead(200,{'Content-Type':output.contentType,'Content-Length':output.bytes.length,'Cache-Control':'no-store','Content-Disposition':`attachment; filename="${output.filename}"`,'X-Content-Type-Options':'nosniff'});return res.end(output.bytes);}
      if(url.pathname==='/api/access/sites')return send(200,{ok:true,data:await access.listSites()});
      if(/^\/api\/outputs\/[0-9a-f-]+\/[0-9a-f-]+$/i.test(url.pathname)){if(!autonomous)throw new ActionError('Output service unavailable',503);const parts=url.pathname.split('/'),output=autonomous.output(parts[3],parts[4]);if(url.searchParams.get('verify')==='1'){const {path:privatePath,...item}=output.item;return send(200,{ok:true,data:item});}res.writeHead(200,{'Content-Type':output.item.kind==='run-report'?'application/json':'application/octet-stream','Content-Length':output.item.size,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'",'Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(output.item.filename)}`});return fs.createReadStream(output.path).pipe(res);}
      if(url.pathname==='/api/models')return send(200,{ok:true,data:await conversations.models(url.searchParams.get('profileId'))});
      if(url.pathname==='/api/free-models'){if(!api)throw new ActionError('Windows API vault unavailable',503);const keyId=url.searchParams.get('keyId');if(keyId&&!/^[0-9a-f-]{36}$/i.test(keyId))throw new ActionError('Invalid API key identity',400);return send(200,{ok:true,data:await api.catalog(keyId)});}
      if(/^\/api\/conversations\/[0-9a-f-]+$/i.test(url.pathname))return send(200,{ok:true,data:await conversations.detail(url.pathname.split('/').at(-1))});
      if(/^\/api\/attachments\/[0-9a-f-]+$/i.test(url.pathname)){
        const id=url.pathname.split('/').at(-1),item=media.get(id),file=media.path(id);
        res.writeHead(200,{'Content-Type':item.mime,'Content-Length':item.size,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'",'Content-Disposition':`${item.kind==='image'||item.kind==='audio'?'inline':'attachment'}; filename*=UTF-8''${encodeURIComponent(item.name)}`});return fs.createReadStream(file).pipe(res);
      }
      if(url.pathname==='/legacy'||url.pathname==='/legacy.html'){res.writeHead(303,{'Location':'/?view=accounts','Cache-Control':'no-store'});return res.end();}
      const asset=assets.get(url.pathname);if(!asset)return send(404,{ok:false,error:'Asset not allowed'});
      const file=path.join(uiRoot,asset[0]);if(!fs.existsSync(file))return send(503,{ok:false,error:'UI asset unavailable'});
      res.writeHead(200,{'Content-Type':asset[1],'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Permissions-Policy':'microphone=(self), camera=()','Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"});res.end(fs.readFileSync(file));
    }catch(e){if(!res.headersSent)send(e.status||500,{ok:false,error:e.status?e.message:'Runtime operation failed: '+e.message});else res.end();}
  });
  server.requestTimeout=20000;server.headersTimeout=10000;
  try {await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});}catch(e){await runtime.close();throw e;}
  const boundPort=server.address().port;authority=`127.0.0.1:${boundPort}`;origin='http://'+authority;
  const launch={url:origin+'/?key='+launchKey,port:boundPort,pid:process.pid};
  if(launchFile)try{atomic(launchFile,launch);}catch(e){await new Promise(r=>server.close(r));await runtime.close();throw e;}
  return {server,runtime,conversations,autonomous,media,accounts,launch,origin,async close(){if(closing)return;closing=true;conversations.taskAccess?.clear();server.closeIdleConnections();const httpClose=new Promise(resolve=>server.close(resolve));await accounts.close();await autonomous?.close();await conversations.close();await runtime.close();server.closeAllConnections();await httpClose;if(launchFile)try{const value=JSON.parse(fs.readFileSync(launchFile,'utf8'));if(value.pid===process.pid&&value.url===launch.url)fs.unlinkSync(launchFile);}catch{}}};
}

async function main() {
  const args=process.argv.slice(2),arg=name=>{const i=args.indexOf(name);return i<0?undefined:args[i+1];};
  const launchFile=arg('--launch-file');if(!launchFile)throw new ActionError('--launch-file is required');
  const nativeBridge=args.includes('--native-accounts')?new NativeAccountsBridge():null;
  const accessBridge=args.includes('--native-accounts')?new NativeAccountsBridge(process.stdout,'access'):null;
  const apiBridge=args.includes('--native-accounts')?new NativeAccountsBridge(process.stdout,'api'):null;
  const app=await startServer({port:Number(arg('--port')||0),dataRoot:arg('--data-root')||defaultDataRoot(),launchFile,nativeBridge,accessBridge,apiBridge});
  let ending=false;const shutdown=async()=>{if(ending)return;ending=true;try{await app.close();}finally{process.exitCode=0;input.close();process.stdin.destroy();}};
  const input=readline.createInterface({input:process.stdin,crlfDelay:Infinity});
  input.on('line',line=>{if(line.trim()==='shutdown')shutdown().catch(()=>{process.exitCode=1;});else {nativeBridge?.receive(line);accessBridge?.receive(line);apiBridge?.receive(line);}});input.on('close',()=>{nativeBridge?.close();accessBridge?.close();apiBridge?.close();shutdown().catch(()=>{process.exitCode=1;});});
  process.once('SIGINT',shutdown);process.once('SIGTERM',shutdown);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{process.stderr.write('10XAgents startup failed: '+e.message+'\n');process.exitCode=1;});
