#!/usr/bin/env node
import http from 'node:http';
import { TransferControl } from './transfer-control.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import readline from 'node:readline';
import { AccessError as ActionError, AccessClient } from './access-client.mjs';
import { NativeAccountsBridge } from './native-accounts-bridge.mjs';
import { ProjectRegistry } from './project-registry.mjs';
import {RequestJournal,scope,validId,operations} from './request-trace.mjs';
const defaultDataRoot=()=>path.join(process.env.LOCALAPPDATA || process.cwd(),'10XAgents');

const appRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const assets = new Map([
  ['/', ['index.html','text/html; charset=utf-8']],
  ['/index.html', ['index.html','text/html; charset=utf-8']],
  ['/icons.svg',['icons.svg','image/svg+xml']],
  ...['controls.js','activity.js','vendor/floating-ui.core.umd.min.js','vendor/floating-ui.dom.umd.min.js'].map(file=>['/'+file,[file,'text/javascript; charset=utf-8']]),
  ['/app.js', ['app.js','text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css','text/css; charset=utf-8']],
  ['/app-icon.png', ['app-icon.png','image/png']]
]);
const equal=(a,b)=>typeof a==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));

function atomic(file,value) {fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=file+'.'+randomUUID()+'.tmp';fs.writeFileSync(tmp,JSON.stringify(value)+'\n',{flag:'wx',mode:0o600});fs.renameSync(tmp,file);}
async function jsonBody(req) {
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw new ActionError('JSON content type required',400);
  let bytes=0; const chunks=[];
  for await(const chunk of req){bytes+=chunk.length;if(bytes>6*1024*1024)throw new ActionError('درخواست بیش از حد بزرگ است.',413);chunks.push(chunk);}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new ActionError('Invalid JSON body',400);}
}

function legacyKeyInUse(root,id) {
  const active = task => task.apiKeyId===id && ['preparing','running','unknown_delivery'].includes(task.status);
  const state = path.join(root,'state.json');
  if(fs.existsSync(state) && (JSON.parse(fs.readFileSync(state,'utf8')).tasks||[]).some(active))return true;
  const dir = path.join(root,'api-tasks');
  return fs.existsSync(dir) && fs.readdirSync(dir).filter(f=>f.endsWith('.json')).some(f=>active(JSON.parse(fs.readFileSync(path.join(dir,f),'utf8'))));
}

export async function startServer({port=0,dataRoot=defaultDataRoot(),launchFile,accessBridge,apiBridge,accessClient,trackingProjection,uiRoot=path.join(appRoot,'UI')}={}) {
  if(!Number.isInteger(port)||port<0||port>65535)throw new ActionError('Invalid port');
  if(launchFile&&!path.isAbsolute(launchFile))throw new ActionError('Launch file must be absolute');
  const projects = await ProjectRegistry.open(dataRoot,trackingProjection);
  const journal = new RequestJournal(dataRoot);
  const access = accessClient || new AccessClient({nativeBridge:accessBridge});
  const transfers = new TransferControl(dataRoot, access, projects);
  const apiAction=async input=>{
    if(!apiBridge)throw new ActionError('مخزن API فقط در برنامهٔ ویندوزی خصوصی در دسترس است.',503);
    const action=String(input.action||'');
    if(!['api_status','api_save_key','api_remove_key','api_rename_key','api_select_key','api_test'].includes(action))throw new ActionError('عملیات مخزن API مجاز نیست.',400);
    const payload={};
    if(input.keyId!==undefined){if(typeof input.keyId!=='string'||! /^[0-9a-f-]{36}$/i.test(input.keyId))throw new ActionError('کلید انتخاب‌شده معتبر نیست.',400);payload.keyId=input.keyId;}
    if(['api_remove_key','api_rename_key','api_select_key'].includes(action)&&!payload.keyId)throw new ActionError('کلید را از فهرست انتخاب کنید.',400);
    if(['api_save_key','api_rename_key'].includes(action)){if(typeof input.name!=='string'||!input.name.trim()||input.name.trim().length>80)throw new ActionError('عنوان کلید را وارد کنید؛ حداکثر ۸۰ نویسه.',400);payload.name=input.name.trim();}
    if(action==='api_remove_key' && legacyKeyInUse(dataRoot,payload.keyId))throw new ActionError('این کلید یک اجرای حل‌نشده در سوابق دارد.',409);
    if(action==='api_save_key'){
      const provider=input.provider||'openrouter';if(!['openrouter','cline-cli','openai-compatible'].includes(provider))throw new ActionError('سرویس معتبر نیست.',400);
      if(provider!=='cline-cli'&&(typeof input.key!=='string'||input.key.length<1||input.key.length>2048))throw new ActionError('کلید API معتبر نیست.',400);
      payload.key=provider==='cline-cli'?'':input.key;payload.provider=provider;
      if(input.baseUrl!==undefined){if(typeof input.baseUrl!=='string'||input.baseUrl.length>2048)throw new ActionError('آدرس API معتبر نیست.',400);payload.baseUrl=input.baseUrl;}
      if(input.freeOnly!==undefined){if(typeof input.freeOnly!=='boolean')throw new ActionError('سیاست هزینه معتبر نیست.',400);payload.freeOnly=input.freeOnly;}
    }
    return apiBridge.call(action,payload);
  };
  const launchKey=randomBytes(32).toString('hex'),session=randomBytes(32).toString('hex');
  let authority,origin,closing=false;
  const server=http.createServer(async(req,res)=>{
    let attached;
    const observe=(operation,args,work)=>{
      if(validId(req.headers['x-tenx-request'])){
        attached={id:req.headers['x-tenx-request']};
        return scope.run(attached,work);
      }
      return journal.run(operation,args,null,work,'access');
    };
    const send=(status,value)=>{
      if(attached){
        res.setHeader('X-Tenx-Request',attached.id);
        for(const key of ['remoteMs','received','sent'])if(Number.isFinite(attached[key]))res.setHeader('X-Tenx-'+key,String(attached[key]));
      }
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));
    };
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
        if(url.pathname!=='/api/action')return send(404,{ok:false,error:'Endpoint not found'});
        const input=await jsonBody(req);
        const action=input?.action;
        let data;
        if(typeof action!=='string')throw new ActionError('Invalid action',400);
        if(action.startsWith('access_')){
          const operation=action==='access_test'?'test_connection':action==='access_credential_types'?'list_site_credentials':action==='access_site_metadata'?'get_site_metadata':action.slice(7);
          const run=()=>transfers.action(input,scope.getStore());
          if(Object.hasOwn(operations,operation)){
            data=await observe(operation,{site_id:input.siteId,remote_path:input.remotePath||input.destinationPath,event_id:input.operationId||input.eventId,service:input.service,operation:input.operation,module:input.module,function:input.function},run);
          }else data=await run();
        }
        else if(action.startsWith('api_'))data=await apiAction(input);
        else if(action==='save_project'){
          if(input.siteId && !(await access.listSites()).sites.some(site=>site.id===input.siteId))throw new ActionError('سایت ثبت‌شده پیدا نشد.',400);
          data=projects.save(input);
          if(accessBridge){
            try{await accessBridge.call('access_project_saved',{projectName:data.name,siteId:data.siteId||null});}
            catch{return send(200,{ok:true,data,message:'پروژه ذخیره شد. ثبت رویداد در دسترس نبود.'});}
          }
        }else return send(404,{ok:false,error:'Action not available'});
        return send(200,{ok:true,data});
      }
      if(req.method!=='GET')return send(405,{ok:false,error:'Method not allowed'});
      if(url.pathname==='/api/state')return send(200,{ok:true,version:'0.4.6',mode:'access-center',projects:projects.list()});
      if(url.pathname==='/api/telemetry'){
        try{
          const siteList=await access.listSites();
          if(siteList?.success===false||!Array.isArray(siteList?.sites))throw new ActionError('Invalid site catalog response',503);
          return send(200,{ok:true,health:{backendStatus:'Connected',version:'0.4.6',sitesCount:siteList.sites.length,mcpLauncher:'Unknown'}});
        }catch(err){
          return send(200,{ok:true,health:{backendStatus:'Degraded',version:'0.4.6',sitesCount:null,mcpLauncher:'Unknown',error:String(err?.message||'Site inventory unavailable').slice(0,240)}});
        }
      }
      if(url.pathname==='/api/projects')return send(200,{ok:true,data:await observe('list_projects',{},()=>({projects:projects.list()}))});
      if(url.pathname==='/api/project-context'){
        const id=url.searchParams.get('id');
        return send(200,{ok:true,data:await observe('get_project_context',{project_id:id},()=>({project:projects.get(id)}))});
      }
      if(url.pathname==='/api/access/identity')return send(200,{ok:true,data:{...await access.identity(),transferProtocol:3}});
      if(url.pathname==='/api/access/site'){
        const id=url.searchParams.get('id');
        return send(200,{ok:true,data:await observe('get_site',{site_id:id},()=>access.getSite(id))});
      }
      if(url.pathname==='/api/access/sites')return send(200,{ok:true,data:await observe('list_sites',{},()=>access.listSites())});
      const asset=assets.get(url.pathname);if(!asset)return send(404,{ok:false,error:'Asset not allowed'});
      const file=path.join(uiRoot,asset[0]);if(!fs.existsSync(file))return send(503,{ok:false,error:'UI asset unavailable'});
      res.writeHead(200,{'Content-Type':asset[1],'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Permissions-Policy':'microphone=(), camera=()','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"});res.end(fs.readFileSync(file));
    }catch(e){if(!res.headersSent)send(e.status||500,{ok:false,error:e.status?e.message:'Runtime operation failed: '+e.message});else res.end();}
  });
  server.requestTimeout=60000;server.headersTimeout=15000;server.timeout=0;
  try {await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});}catch(e){throw e;}
  const boundPort=server.address().port;authority=`127.0.0.1:${boundPort}`;origin='http://'+authority;
  const launch={url:origin+'/?key='+launchKey,port:boundPort,pid:process.pid};
  if(launchFile)try{atomic(launchFile,launch);}catch(e){await new Promise(r=>server.close(r));throw e;}
  return {server,launch,origin,async close(){if(closing)return;closing=true;server.closeIdleConnections();const httpClose=new Promise(resolve=>server.close(resolve));server.closeAllConnections();await httpClose;if(launchFile)try{const value=JSON.parse(fs.readFileSync(launchFile,'utf8'));if(value.pid===process.pid&&value.url===launch.url)fs.unlinkSync(launchFile);}catch{}}};
}

async function main() {
  const args=process.argv.slice(2),arg=name=>{const i=args.indexOf(name);return i<0?undefined:args[i+1];};
  const launchFile=arg('--launch-file');if(!launchFile)throw new ActionError('--launch-file is required');
  const accessBridge=args.includes('--native-access')?new NativeAccountsBridge(process.stdout,'access'):null;
  const apiBridge=args.includes('--native-access')?new NativeAccountsBridge(process.stdout,'api'):null;
  const app=await startServer({port:Number(arg('--port')||0),dataRoot:arg('--data-root')||defaultDataRoot(),launchFile,accessBridge,apiBridge});
  let ending=false;const shutdown=async()=>{if(ending)return;ending=true;try{await app.close();}finally{process.exitCode=0;input.close();process.stdin.destroy();}};
  const input=readline.createInterface({input:process.stdin,crlfDelay:Infinity});
  input.on('line',line=>{if(line.trim()==='shutdown')shutdown().catch(()=>{process.exitCode=1;});else {accessBridge?.receive(line);apiBridge?.receive(line);}});input.on('close',()=>{accessBridge?.close();apiBridge?.close();shutdown().catch(()=>{process.exitCode=1;});});
  process.once('SIGINT',shutdown);process.once('SIGTERM',shutdown);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{process.stderr.write('10XAgents startup failed: '+e.message+'\n');process.exitCode=1;});
