import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { resolveCodexCliBinary } from './multispace-unify.mjs';

export class CodexRpcError extends Error {
  constructor(message,{code=null,uncertain=false}={}){super(String(message).slice(0,2000));this.code=code;this.uncertain=uncertain;}
}

export async function scopedCodexOptions(connection,cwd) {
  const {config}=await connection.rpc('config/read',{cwd,includeLayers:false});
  if(!config||typeof config!=='object')throw new CodexRpcError('Cannot verify scoped Codex configuration.');
  // Thread overrides replace entire transport records. A disabled entry still
  // needs a valid transport definition, including for inherited HTTP servers.
  const servers=Object.fromEntries(Object.keys(config.mcp_servers||{}).map(id=>[id,{enabled:false,command:'10xagents-disabled-for-scoped-task'}]));
  return {selectedCapabilityRoots:[],config:{web_search:'disabled',features:{
    apps:false,plugins:false,shell_tool:false,unified_exec:false,js_repl:false,multi_agent:false,
    code_mode:false,goals:false,view_image:false,default_mode_request_user_input:false,image_generation:false
  },mcp_servers:servers}};
}

export async function verifyScopedCodexThread(connection,threadId) {
  let cursor=null;
  const seen=new Set();
  do{
    if(seen.has(cursor))throw new CodexRpcError('Invalid MCP inventory cursor.');
    seen.add(cursor);
    const inventory=await connection.rpc('mcpServerStatus/list',{threadId,limit:100,...(cursor?{cursor}:{})});
    if(!Array.isArray(inventory?.data)||inventory.data.some(server=>server.runtimeStatus!=='disabled'||Object.keys(server.tools||{}).length||server.resources?.length||server.resourceTemplates?.length))
      throw new CodexRpcError('Scoped Codex thread has external MCP servers; dispatch blocked.');
    cursor=inventory.nextCursor;
  }while(cursor);
}

/** Owns only the app-server process it launches. No account login or auth copying. */
export class CodexConnection extends EventEmitter {
  constructor({engine,profileId}) {
    super();this.engine=engine;this.profileId=profileId;this.pending=new Map();this.sequence=0;this.closed=false;this.child=null;this.connectPromise=null;
  }
  connect() {
    if(this.closed)return Promise.reject(new CodexRpcError('Codex connection is closed'));
    if(this.connectPromise)return this.connectPromise;
    this.connectPromise=this.open();return this.connectPromise;
  }
  async open() {
    const profile=this.engine.getProfile(this.profileId);
    if(profile.appKind!=='codex')throw new CodexRpcError('The conversation brain requires a Codex account');
    if(!this.engine.inspectProfileAuth(profile).loggedIn)throw new CodexRpcError('Selected Codex account is not authenticated');
    const paths=this.engine.getProfilePaths(profile);
    // An empty MCP table is merged with profile settings; it does not remove
    // inherited entries. Explicitly disable the legacy access launcher here.
    const args=['app-server','--listen','stdio://','-c','default_permissions=":read-only"','-c','approval_policy="never"','-c','features.multi_agent=false','-c','mcp_servers.10xaccess.enabled=false','-c','mcp_servers.10xaccess.command="10xagents-disabled-legacy-access"'];
    this.child=(this.engine.spawnProcess||spawn)(resolveCodexCliBinary(),args,{windowsHide:true,stdio:['pipe','pipe','pipe'],env:{...process.env,CODEX_HOME:paths.codexHome}});
    this.engine.appServerConnections?.add(this);
    this.reader=readline.createInterface({input:this.child.stdout,crlfDelay:Infinity});
    this.reader.on('line',line=>{
      let message;try{message=JSON.parse(line);}catch{return;}
      if(message.method&&message.id!==undefined){this.handleRequest(message);return;}
      if(message.id!==undefined){const waiter=this.pending.get(message.id);if(!waiter)return;this.pending.delete(message.id);clearTimeout(waiter.timer);if(message.error)waiter.reject(new CodexRpcError(message.error.message||'Codex RPC failed',{code:message.error.code}));else waiter.resolve(message.result);return;}
      if(typeof message.method==='string')this.emit('notification',message);
    });
    // Provider diagnostics can contain account/config details. Never expose raw stderr.
    this.child.stderr?.on('data',()=>{});
    this.child.stdin?.on('error',()=>this.fail(new CodexRpcError('Codex app-server input failed',{uncertain:true})));
    this.child.once('error',()=>this.fail(new CodexRpcError('Codex app-server could not be launched',{uncertain:this.pending.size>0})));
    this.child.once('close',(code)=>{this.fail(new CodexRpcError('Codex app-server closed'+(Number.isInteger(code)?' (exit '+code+')':''),{uncertain:true}));this.engine.appServerConnections?.delete(this);});
    await this.rpc('initialize',{clientInfo:{name:'10XAgents',title:'10XAgents private brain',version:'0.2.0'},capabilities:{experimentalApi:true}},15000);
    this.write({method:'initialized',params:{}});return this;
  }
  write(message){if(this.closed||!this.child?.stdin?.writable)throw new CodexRpcError('Codex app-server input is closed',{uncertain:true});this.child.stdin.write(JSON.stringify(message)+'\n');}
  rpc(method,params={},timeoutMs=30000) {
    if(!this.child||this.closed)return Promise.reject(new CodexRpcError('Codex app-server is not connected'));
    const id=++this.sequence;
    return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(id);reject(new CodexRpcError('Codex RPC timed out: '+method,{uncertain:true}));},timeoutMs);timer.unref?.();this.pending.set(id,{resolve,reject,timer});try{this.write({id,method,params});}catch(error){clearTimeout(timer);this.pending.delete(id);reject(error);}});
  }
  denyRequest(message) {
    try {
      if(/requestApproval$/.test(message.method)) {
        const result=/permissions/i.test(message.method)?{permissions:{},scope:'turn'}:{decision:'cancel'};
        this.write({id:message.id,result});
      }else this.write({id:message.id,error:{code:-32601,message:'Server-initiated action is not authorized by the private brain'}});
      this.emit('notification',{method:'10x/approvalDenied',params:{requestMethod:message.method}});
    }catch{}
  }
  handleRequest(message){
    if(message.method!=='item/tool/call'||!this.toolHandler){this.denyRequest(message);return;}
    Promise.resolve().then(()=>this.toolHandler(message.params)).then(data=>{
      this.write({id:message.id,result:{success:true,contentItems:[{type:'inputText',text:JSON.stringify(data)}]}});
    }).catch(error=>{try{this.write({id:message.id,result:{success:false,contentItems:[{type:'inputText',text:JSON.stringify({error:error.message})}]}});}catch{}});
  }
  fail(error){for(const waiter of this.pending.values()){clearTimeout(waiter.timer);waiter.reject(error);}this.pending.clear();this.emit('disconnect',error);}
  async close() {
    if(this.closed)return;this.closed=true;this.fail(new CodexRpcError('Codex connection closed',{uncertain:true}));
    const child=this.child;if(child){const exited=new Promise(resolve=>{if(child.exitCode!==null&&child.exitCode!==undefined)return resolve();child.once('close',resolve);setTimeout(resolve,1500).unref?.();});try{child.stdin.end();}catch{}await exited;if(child.exitCode===null||child.exitCode===undefined){try{await this.engine.stopProcess?.(child);}catch{}}}
    this.reader?.close();this.engine.appServerConnections?.delete(this);this.removeAllListeners();
  }
}
