// Stdio MCP adapter to the authenticated 10XAgents native host. It never
// opens a separate registry or falls back to the old 10xAccess process.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {fileURLToPath} from 'node:url';

const specs={
  '10xaccess_list_sites':{action:'sites',properties:{},required:[]},
  '10xaccess_get_site':{action:'site',properties:{site_id:{type:'string'}},required:['site_id']},
  '10xaccess_test_connection':{action:'access_test',properties:{site_id:{type:'string'},service:{type:'string',enum:['ftp','cpanel']}},required:['site_id','service']},
  '10xaccess_ftp_list':{action:'access_ftp_list',properties:{site_id:{type:'string'},remote_path:{type:'string'}},required:['site_id']},
  '10xaccess_ftp_read':{action:'access_ftp_read',properties:{site_id:{type:'string'},remote_path:{type:'string'},max_bytes:{type:'integer'}},required:['site_id','remote_path']},
  '10xaccess_ftp_write':{action:'access_ftp_write',write:true,properties:{site_id:{type:'string'},remote_path:{type:'string'},content:{type:'string'},expected_sha256:{type:'string'}},required:['site_id','remote_path','content','expected_sha256']},
  '10xaccess_ftp_upload':{action:'access_ftp_upload',write:true,properties:{site_id:{type:'string'},local_path:{type:'string'},remote_path:{type:'string'}},required:['site_id','local_path','remote_path']},
  '10xaccess_ftp_download':{action:'access_ftp_download',write:true,properties:{site_id:{type:'string'},local_path:{type:'string'},remote_path:{type:'string'}},required:['site_id','remote_path']},
  '10xaccess_ftp_delete':{action:'access_ftp_delete',write:true,properties:{site_id:{type:'string'},remote_path:{type:'string'},is_directory:{type:'boolean'}},required:['site_id','remote_path','is_directory']},
  '10xaccess_ftp_mkdir':{action:'access_ftp_mkdir',write:true,properties:{site_id:{type:'string'},remote_path:{type:'string'}},required:['site_id','remote_path']},
  '10xaccess_cpanel_call':{action:'access_cpanel_call',write:true,properties:{site_id:{type:'string'},module:{type:'string'},function:{type:'string'},parameters:{type:'object'}},required:['site_id','module','function']}
};
export const tools=Object.entries(specs).map(([name,s])=>({name,description:`10XAgents internal access: ${name}. ${s.write?'Requires explicit current-request approval for the exact operation and confirm=true.':'Read-only.'}`,inputSchema:{type:'object',additionalProperties:false,properties:{...s.properties,...(s.write?{confirm:{type:'boolean',const:true}}:{})},required:[...s.required,...(s.write?['confirm']:[])]}}));

export class AccessMcpClient {
  constructor(root){this.root=path.resolve(root);}
  async session(){
    const files=fs.readdirSync(this.root,{withFileTypes:true}).filter(e=>e.isFile()&&/^host-launch-\d+\.json$/.test(e.name)).map(e=>path.join(this.root,e.name));
    const active=[];
    for(const file of files){
      try{
        const hostPid=Number(path.basename(file).slice(12,-5)),launch=JSON.parse(fs.readFileSync(file,'utf8')),u=new URL(launch.url);
        if(u.protocol!=='http:'||u.hostname!=='127.0.0.1'||u.pathname!=='/'||!/^\d+$/.test(u.port)||!/^([a-f0-9]{64})$/.test(u.searchParams.get('key')||'')||!Number.isInteger(launch.pid))continue;
        process.kill(hostPid,0);process.kill(launch.pid,0);
        const login=await fetch(u,{redirect:'manual',signal:AbortSignal.timeout(2000)}),cookie=login.headers.get('set-cookie')?.split(';')[0];
        if(login.status!==303||!/^tenx_session=[a-f0-9]{64}$/.test(cookie||''))continue;
        const probe=await fetch(u.origin+'/api/access/sites',{headers:{Cookie:cookie},signal:AbortSignal.timeout(3000)}),value=await probe.json();
        if(probe.ok&&value?.ok===true&&value.data?.backend?.owner==='10XAgents'&&value.data.backend.mode==='in_process')active.push({origin:u.origin,cookie});
      }catch{/* Stale or invalid host files are not modified. */}
    }
    if(active.length!==1)throw Error('Exactly one authenticated 10XAgents host is required; start the app and inspect any ambiguous sessions.');
    return active[0];
  }
  async request(session,endpoint,body){
    const headers={Cookie:session.cookie};if(body){headers.Origin=session.origin;headers['Content-Type']='application/json';}
    let response;try{response=await fetch(session.origin+endpoint,{method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(180000)});}catch{throw Error('10XAgents request failed.');}
    let data;try{data=await response.json();}catch{throw Error('10XAgents response was invalid.');}
    if(!response.ok||data.ok!==true)throw Error(String(data.error||'10XAgents operation failed').slice(0,1000));
    return data.data;
  }
  async call(name,args){
    const s=specs[name];if(!s||!args||typeof args!=='object'||Array.isArray(args))throw Error('Unsupported tool or arguments.');
    const allowed=new Set([...Object.keys(s.properties),...(s.write?['confirm']:[])]);
    if(Object.keys(args).some(k=>!allowed.has(k))||s.required.some(k=>args[k]===undefined)||(s.write&&args.confirm!==true))throw Error('Required fields or exact-operation confirmation are missing.');
    if(s.action==='access_ftp_write'&&!/^(?:absent|[a-f0-9]{64})$/i.test(String(args.expected_sha256||'')))throw Error('A valid expected SHA-256 or absent is required for text writes.');
    const session=await this.session();
    if(s.action==='sites'||s.action==='site'){
      const result=await this.request(session,'/api/access/sites');
      if(result?.backend?.owner!=='10XAgents'||result.backend.mode!=='in_process'||!Array.isArray(result.sites))throw Error('Native 10XAgents access core is unavailable.');
      if(s.action==='sites')return {success:true,sites:result.sites,backend:result.backend};
      const site=result.sites.find(x=>x.id===args.site_id);if(!site)throw Error('Site not found.');return {success:true,site,backend:result.backend};
    }
    const body={action:s.action,siteId:args.site_id};
    for(const [from,to] of [['remote_path','remotePath'],['local_path','localPath'],['max_bytes','maxBytes'],['expected_sha256','expectedSha256'],['is_directory','isDirectory'],['service','service'],['content','content'],['module','module'],['function','function'],['parameters','parameters']])if(args[from]!==undefined)body[to]=args[from];
    if(s.action==='access_ftp_list'&&body.remotePath===undefined)body.remotePath='';
    if(s.action==='access_ftp_delete')body.confirmPath=args.remote_path;
    if(s.action==='access_cpanel_call')body.confirmOperation=`${args.module}.${args.function}`;
    return this.request(session,'/api/action',body);
  }
}

async function main(){
  const root=process.env.TENXAGENTS_DATA_ROOT||path.join(process.env.LOCALAPPDATA||'','10XAgents'),client=new AccessMcpClient(root);
  const rl=readline.createInterface({input:process.stdin,crlfDelay:Infinity});
  for await(const line of rl){
    let msg;try{msg=JSON.parse(line);}catch{continue;}if(msg.id===undefined)continue;
    let result;
    try{
      if(msg.method==='initialize')result={protocolVersion:'2024-11-05',capabilities:{tools:{}},serverInfo:{name:'10xagents-access',version:'1.0.0'}};
      else if(msg.method==='tools/list')result={tools};
      else if(msg.method==='tools/call'){const value=await client.call(msg.params?.name,msg.params?.arguments||{});result={content:[{type:'text',text:JSON.stringify(value)}],isError:value?.success===false};}
      else {process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:msg.id,error:{code:-32601,message:'Method not found'}})+'\n');continue;}
    }catch(e){result={content:[{type:'text',text:String(e.message||'Access operation failed')}],isError:true};}
    process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:msg.id,result})+'\n');
  }
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(()=>{process.stderr.write('Access MCP stopped.\n');process.exitCode=1;});
