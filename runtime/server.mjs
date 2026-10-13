#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import readline from 'node:readline';
import { Orchestrator, defaultDataRoot, ActionError } from './orchestrator.mjs';

const appRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const assets=new Map([['/',['index.html','text/html; charset=utf-8']],['/index.html',['index.html','text/html; charset=utf-8']],['/legacy',['legacy.html','text/html; charset=utf-8']],['/legacy.html',['legacy.html','text/html; charset=utf-8']],['/app.js',['app.js','text/javascript; charset=utf-8']],['/main.js',['main.js','text/javascript; charset=utf-8']],['/styles.css',['styles.css','text/css; charset=utf-8']],['/style.css',['style.css','text/css; charset=utf-8']],['/app-icon.png',['app-icon.png','image/png']]]);
const equal=(a,b)=>typeof a==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
function atomic(file,value) {fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=file+'.'+randomUUID()+'.tmp';fs.writeFileSync(tmp,JSON.stringify(value)+'\n',{flag:'wx',mode:0o600});fs.renameSync(tmp,file);}
async function jsonBody(req) {
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw new ActionError('JSON content type required',400);
  if(Number(req.headers['content-length'])>65536)throw new ActionError('JSON body exceeds 64KB',413);
  let length=0;const chunks=[];for await(const chunk of req){length+=chunk.length;if(length>65536)throw new ActionError('JSON body exceeds 64KB',413);chunks.push(chunk);}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new ActionError('Invalid JSON body',400);}
}

export async function startServer({port=0,dataRoot=defaultDataRoot(),launchFile,orchestrator,uiRoot=path.join(appRoot,'ui')}={}) {
  if(!Number.isInteger(port)||port<0||port>65535)throw new ActionError('Invalid port');
  if(launchFile&&!path.isAbsolute(launchFile))throw new ActionError('Launch file must be absolute');
  const runtime=orchestrator||new Orchestrator({dataRoot});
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
        if(url.pathname!=='/api/action')return send(404,{ok:false,error:'Endpoint not found'});
        const data=await runtime.action(await jsonBody(req));return send(200,{ok:true,data});
      }
      if(req.method!=='GET')return send(405,{ok:false,error:'Method not allowed'});
      if(url.pathname==='/api/state')return send(200,runtime.snapshot());
      const asset=assets.get(url.pathname);if(!asset)return send(404,{ok:false,error:'Asset not allowed'});
      const file=path.join(uiRoot,asset[0]);if(!fs.existsSync(file))return send(503,{ok:false,error:'UI asset unavailable'});
      res.writeHead(200,{'Content-Type':asset[1],'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"});res.end(fs.readFileSync(file));
    }catch(e){if(!res.headersSent)send(e.status||500,{ok:false,error:e.status?e.message:'Runtime operation failed: '+e.message});else res.end();}
  });
  server.requestTimeout=20000;server.headersTimeout=10000;
  try {await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});}catch(e){await runtime.close();throw e;}
  const boundPort=server.address().port;authority=`127.0.0.1:${boundPort}`;origin='http://'+authority;
  const launch={url:origin+'/?key='+launchKey,port:boundPort,pid:process.pid};
  if(launchFile)try{atomic(launchFile,launch);}catch(e){await new Promise(r=>server.close(r));await runtime.close();throw e;}
  return {server,runtime,launch,origin,async close(){if(closing)return;closing=true;server.closeIdleConnections();const httpClose=new Promise(resolve=>server.close(resolve));await runtime.close();server.closeAllConnections();await httpClose;if(launchFile)try{const value=JSON.parse(fs.readFileSync(launchFile,'utf8'));if(value.pid===process.pid&&value.url===launch.url)fs.unlinkSync(launchFile);}catch{}}};
}

async function main() {
  const args=process.argv.slice(2),arg=name=>{const i=args.indexOf(name);return i<0?undefined:args[i+1];};
  const launchFile=arg('--launch-file');if(!launchFile)throw new ActionError('--launch-file is required');
  const app=await startServer({port:Number(arg('--port')||0),dataRoot:arg('--data-root')||defaultDataRoot(),launchFile});
  let ending=false;const shutdown=async()=>{if(ending)return;ending=true;try{await app.close();}finally{process.exitCode=0;input.close();process.stdin.destroy();}};
  const input=readline.createInterface({input:process.stdin,crlfDelay:Infinity});
  input.on('line',line=>{if(line.trim()==='shutdown')shutdown().catch(()=>{process.exitCode=1;});});input.on('close',()=>shutdown().catch(()=>{process.exitCode=1;}));
  process.once('SIGINT',shutdown);process.once('SIGTERM',shutdown);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{process.stderr.write('10XAgents startup failed: '+e.message+'\n');process.exitCode=1;});
