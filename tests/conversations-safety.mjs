import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {ConversationManager,DEFAULT_BRAIN_MODEL,validateBrainDocument} from '../runtime/conversations.mjs';
import {CodexConnection} from '../runtime/codex-client.mjs';
import {Orchestrator} from '../runtime/orchestrator.mjs';
import {WorktreeManager} from '../runtime/worktrees.mjs';
import {AccessClient} from '../runtime/access-client.mjs';

const execute=promisify(execFile),temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'tenx-conversation-fixture-'));
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const accounts=[{id:'fixture-brain',name:'Fixture brain',provider:'codex',loggedIn:true},{id:'fixture-writer',name:'Fixture writer',provider:'codex',loggedIn:true},{id:'fixture-agy',name:'Fixture other provider',provider:'antigravity',loggedIn:true}];
const delegation={goal:'Modify the fixture file',criteria:'Source preserved, owned artifact only',tasks:[{id:'write',title:'Fixture output',description:'Write fixture output',profileId:'fixture-writer',dependsOn:[],allowedPaths:['output.txt'],acceptance:['Actual owned output exists']} ]};
class NativeFixture {
  constructor(models=[DEFAULT_BRAIN_MODEL]){this.models=models;this.calls=[];this.threads=new Map();this.connections=[];this.turnStarts=0;}
  factory=options=>{const connection=new FixtureConnection(this,options.profileId);this.connections.push(connection);return connection;};
  complete(document,{status='completed',emit=true}={}){const thread=[...this.threads.values()].at(-1),turn=thread.turns.at(-1);turn.status=status;turn.items.push({id:'fixture-answer',type:'agentMessage',phase:'final_answer',text:JSON.stringify(document)});if(emit)this.connections.at(-1).emit('notification',{method:'turn/completed',params:{threadId:thread.id,turn}});return turn;}
}
class FixtureConnection extends EventEmitter {
  constructor(native,profileId){super();this.native=native;this.profileId=profileId;}
  async connect(){return this;}
  async rpc(method,params){const n=this.native;n.calls.push({profileId:this.profileId,method,params:structuredClone(params)});
    if(method==='model/list')return {data:n.models.map(model=>({id:model,model,displayName:model,inputModalities:['text','image']}))};
    if(method==='thread/start'){const thread={id:randomUUID(),turns:[],model:params.model};n.threads.set(thread.id,thread);return {thread,model:params.model,sandbox:{type:'readOnly'}};}
    if(method==='thread/resume'){const thread=n.threads.get(params.threadId);return {thread,model:thread.model,sandbox:{type:'readOnly'}};}
    if(method==='turn/start'){n.turnStarts++;const thread=n.threads.get(params.threadId),turn={id:randomUUID(),status:'inProgress',items:[{id:randomUUID(),type:'userMessage',content:params.input}]};thread.turns.push(turn);return {turn};}
    if(method==='thread/read')return {thread:n.threads.get(params.threadId)};
    if(method==='turn/interrupt'){const thread=n.threads.get(params.threadId),turn=thread.turns.find(t=>t.id===params.turnId);turn.status='interrupted';return {};}
    throw new Error('Unexpected fixture RPC '+method);
  }
  async close(){}
}
function coreFixture(root){return {dataRoot:root,engine:{},state:{tasks:[]},accounts:()=>accounts,account:id=>{const account=accounts.find(a=>a.id===id);if(!account)throw new Error('Account absent');return account;},project:()=>{throw new Error('No fixture project');},delegateFromConversation:async()=>{throw new Error('No project delegation expected');}};}
function mediaFixture(root,items){const data=new Map();for(const {kind='file',name='fixture.txt',content='fixture text',mime='text/plain'} of items){const id=randomUUID(),file=path.join(root,id);fs.writeFileSync(file,content);data.set(id,{attachment:{id,name,mime,size:Buffer.byteLength(content),kind,url:'/api/attachments/'+id,status:'ready'},file,content});}return {data,get:id=>data.get(id)?.attachment,path:id=>data.get(id)?.file,text:id=>data.get(id)?.attachment.mime==='text/plain'?data.get(id).content:null,transcribe:async()=> 'Actual fixture transcription'};}
async function drain(manager){for(let i=0;i<30&&manager.pending.size;i++)await Promise.allSettled([...manager.pending]);assert.equal(manager.pending.size,0);}
const send=(manager,c,overrides={})=>manager.action({action:'conversation_send',conversationId:c.id,text:'Fixture message',attachmentIds:[],requestId:randomUUID(),...overrides});

test('chat access tools use the internal client, enforce turn ownership and persist actual failures',async()=>{
  const root=temp(),native=new NativeFixture(),backend={owner:'10XAgents',mode:'in_process',version:'0.3.14.0',pid:42},calls=[];
  const accessClient=new AccessClient({nativeBridge:{async call(action,payload){calls.push({action,payload});return {backend,sites:[{id:'fixture',name:'Fixture site',services:{ftp:true},credentials:{ftp:true}}],success:false,message:'Fixture FTP authentication denied'};}}});
  const manager=new ConversationManager({orchestrator:coreFixture(root),accessClient,connectionFactory:native.factory});
  try{const c=await manager.action({action:'conversation_create',profileId:'fixture-brain'});await send(manager,c);await drain(manager);const request=manager.current(c),handler=native.connections.at(-1).toolHandler,start=native.calls.find(call=>call.method==='thread/start');
    assert(start.params.dynamicTools.some(t=>t.name==='tenx_access_upload'));assert(start.params.developerInstructions.includes('CURRENT human message explicitly authorizes'));
    const params={threadId:request.threadId,turnId:request.turnId,tool:'tenx_access_sites',arguments:{}};const inventory=await handler(params);assert.equal(inventory.sites[0].id,'fixture');
    await assert.rejects(handler({...params,turnId:'foreign'}),/another turn/);assert.equal(calls.length,1);
    const failed=await handler({...params,tool:'tenx_access_test',arguments:{siteId:'fixture',service:'ftp'}});assert.equal(failed.success,false);assert.equal(c.messages.at(-1).accessActivity.at(-1).status,'failed');assert.equal(c.messages.at(-1).accessActivity[0].backend.owner,'10XAgents');native.complete({reply:'Actual fixture failure, not a successful connection',delegation:null});await drain(manager);
    const disk=JSON.parse(fs.readFileSync(manager.file,'utf8'));assert.equal(disk.conversations[0].messages.at(-1).accessActivity.length,2);assert.equal(c.status,'idle');
  }finally{await manager.close();}
});

test('late notifications from a previous turn cannot replace the new turn/start receipt',async()=>{
  const root=temp(),native=new NativeFixture(),manager=new ConversationManager({orchestrator:coreFixture(root),connectionFactory:native.factory,refreshInterval:0});
  try{const c=await manager.action({action:'conversation_create',profileId:'fixture-brain'});await send(manager,c);await drain(manager);const old=native.complete({reply:'First fixture reply',delegation:null});await drain(manager);
    const connection=native.connections.at(-1),rpc=connection.rpc.bind(connection);connection.rpc=async(method,params)=>{if(method==='turn/start'){connection.emit('notification',{method:'turn/completed',params:{threadId:c.threadId,turn:old}});connection.emit('notification',{method:'item/agentMessage/delta',params:{threadId:c.threadId,turnId:old.id,itemId:'old',delta:'Stale text'}});}return rpc(method,params)};
    await send(manager,c,{text:'Second fixture message'});await drain(manager);const request=manager.state.requests.at(-1),current=native.threads.get(c.threadId).turns.at(-1);assert.equal(request.status,'running');assert.equal(request.turnId,current.id);assert.notEqual(request.turnId,old.id);assert(!request.raw.includes('Stale text'));native.complete({reply:'Second fixture reply',delegation:null});await drain(manager);assert.equal(c.status,'idle');assert.equal(c.messages.at(-1).text,'Second fixture reply');
  }finally{await manager.close();}
});

test('API choice fixture persists separately from primary model, freezes each turn and rejects unavailable replacements',async()=>{
  const root=temp(),native=new NativeFixture(),core=coreFixture(root),apiAgent={catalog:async()=>({configured:true,models:[{id:'fixture/one'},{id:'fixture/two'}]})},manager=new ConversationManager({orchestrator:core,apiAgent,connectionFactory:native.factory});
  try{
    const c=await manager.action({action:'conversation_create',profileId:'fixture-brain',apiModel:'fixture/one'});assert.equal(c.model,DEFAULT_BRAIN_MODEL);assert.equal(c.apiModel,'fixture/one');
    await send(manager,c);await drain(manager);assert.equal(manager.current(c).apiModel,'fixture/one');
    const start=native.calls.find(call=>call.method==='thread/start');assert.deepEqual(start.params.dynamicTools[1].inputSchema.properties.model.enum,['fixture/one']);assert(start.params.developerInstructions.includes('explicitly fixed'));
    assert(start.params.dynamicTools.every(tool=>tool.type==='function'&&tool.name&&tool.inputSchema),'App-server dynamic tool formats must be consistent across API and project tools');
    await assert.rejects(manager.action({action:'conversation_update',conversationId:c.id,apiModel:'fixture/two'}),/active/);
    native.complete({reply:'Fixture complete',delegation:null});await drain(manager);
    await manager.action({action:'conversation_update',conversationId:c.id,apiModel:'fixture/two'});assert.equal(c.threadId,null);assert.equal(c.model,DEFAULT_BRAIN_MODEL);
    await assert.rejects(manager.action({action:'conversation_update',conversationId:c.id,apiModel:'fixture/unavailable'}),/فهرست زنده/);assert.equal(c.apiModel,'fixture/two');
    const restored=new ConversationManager({orchestrator:core,apiAgent,connectionFactory:native.factory});assert.equal(restored.snapshot()[0].apiModel,'fixture/two');assert.equal((await restored.detail(c.id)).apiModel,'fixture/two');await restored.close();
    await manager.action({action:'conversation_update',conversationId:c.id,apiModel:null});assert.equal(c.apiModel,null);assert.equal(c.model,DEFAULT_BRAIN_MODEL);
  }finally{await manager.close();}
});

test('saved planning response recovery accepts explicit file scopes without resending or executing jobs',async()=>{
  const root=temp(),native=new NativeFixture(),core=coreFixture(root),manager=new ConversationManager({orchestrator:core,connectionFactory:native.factory});
  try{
    const c=await manager.action({action:'conversation_create',profileId:'fixture-brain',autoRun:false});await send(manager,c);await drain(manager);
    const document={reply:'Saved implementation proposal',delegation:structuredClone(delegation)};document.delegation.tasks[0].allowedPaths=Array.from({length:20},(_,i)=>`src/component-${i}.tsx`);
    native.complete(document,{emit:false});const request=manager.current(c);request.finalRaw=JSON.stringify(document);manager.failure(c,request,'Invalid brain result: Task needs bounded allowed paths');
    await manager.action({action:'conversation_recover_response',conversationId:c.id});
    assert.equal(native.turnStarts,1);assert.equal(c.autoRun,false);assert.equal(c.status,'idle');assert.equal(c.error,null);assert.equal(request.status,'completed');assert.equal(request.error,null);assert.equal(request.recovery.redispatched,false);
    assert.equal(c.messages.at(-1).text,document.reply);assert.equal(c.messages.at(-1).delegation.status,'proposal');assert.deepEqual(c.messages.at(-1).delegation.taskIds,[]);assert.equal(c.messages.at(-1).brainDocument.delegation.tasks[0].allowedPaths.length,20);assert.equal(core.state.tasks.length,0);assert(c.messages.every(message=>message.status==='completed'&&!message.error));
    const restored=new ConversationManager({orchestrator:core,connectionFactory:native.factory});assert.equal(restored.snapshot()[0].status,'idle');assert.equal(restored.state.requests.at(-1).recovery.redispatched,false);assert.equal(restored.conversation(c.id).messages.at(-1).delegation.status,'proposal');await restored.close();
    await assert.rejects(manager.action({action:'conversation_recover_response',conversationId:c.id}),/Only an invalid/);assert.equal(native.turnStarts,1);
  }finally{await manager.close();}
});

test('saved response recovery refuses changed evidence, unconfirmed completion and execution-enabled requests',async()=>{
  const root=temp(),native=new NativeFixture(),manager=new ConversationManager({orchestrator:coreFixture(root),connectionFactory:native.factory});
  try{
    const c=await manager.action({action:'conversation_create',profileId:'fixture-brain',autoRun:false});await send(manager,c);await drain(manager);const document={reply:'Exact saved reply',delegation:null},turn=native.complete(document,{emit:false}),request=manager.current(c);request.finalRaw=JSON.stringify(document);manager.failure(c,request,'Invalid brain result: legacy validation');
    request.finalRaw=JSON.stringify({...document,reply:'Changed reply'});await assert.rejects(manager.action({action:'conversation_recover_response',conversationId:c.id}),/differs/);assert.equal(c.status,'error');
    request.finalRaw=JSON.stringify(document);turn.status='inProgress';await assert.rejects(manager.action({action:'conversation_recover_response',conversationId:c.id}),/not confirmed completed/);assert.equal(c.status,'error');
    turn.status='completed';request.autoRun=true;const reads=native.calls.filter(call=>call.method==='thread/read').length;await assert.rejects(manager.action({action:'conversation_recover_response',conversationId:c.id}),/planning-only/);assert.equal(native.calls.filter(call=>call.method==='thread/read').length,reads);assert.equal(native.turnStarts,1);assert.equal(c.status,'error');
  }finally{await manager.close();}
});

test('CoS project tools read the exact selected Git project without shell and reject foreign turn/private files',async()=>{
  const root=temp(),source=path.join(root,'source');fs.mkdirSync(source);fs.writeFileSync(path.join(source,'README.md'),'Actual CoS project source');await git(source,['init']);await git(source,['add','.']);await git(source,['commit','-m','Fixture']);
  const core=coreFixture(root);core.worktrees=new WorktreeManager({root:path.join(root,'trees')});core.project=()=>({id:'fixture-project',path:source});
  const native=new NativeFixture(),manager=new ConversationManager({orchestrator:core,connectionFactory:native.factory});
  try{const c=await manager.action({action:'conversation_create',profileId:'fixture-brain',projectId:'fixture-project'});await send(manager,c);await drain(manager);const request=manager.current(c),handler=native.connections.at(-1).toolHandler;
    assert(native.calls.find(call=>call.method==='thread/start').params.dynamicTools.some(tool=>tool.name==='tenx_project_inspect'));
    const params={threadId:request.threadId,turnId:request.turnId,tool:'tenx_project_inspect',arguments:{}};const inspected=await handler(params);assert.equal(inspected.files[0].content,'Actual CoS project source');assert.equal(inspected.access,'host-scoped-read-only');
    const read=await handler({...params,tool:'tenx_project_read',arguments:{path:'README.md'}});assert.equal(read.content,'Actual CoS project source');await assert.rejects(handler({...params,turnId:'foreign'}),/another turn/);await assert.rejects(handler({...params,tool:'tenx_project_read',arguments:{path:'.env'}}),/Private/);
    native.complete({reply:'Actual fixture inspection complete',delegation:null});await drain(manager);
  }finally{await manager.close();}
});

test('explicit stdio fixture: app-server flags, account home, initialize and server approval denial',async()=>{
  const root=temp();let child,args,environment;const outgoing=[];
  const engine={appServerConnections:new Set(),getProfile:()=>({id:'fixture-brain',appKind:'codex'}),inspectProfileAuth:()=>({loggedIn:true}),getProfilePaths:()=>({codexHome:root}),spawnProcess:(_binary,a,options)=>{args=a;environment=options.env;child=new EventEmitter();child.exitCode=null;child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();child.stdin.on('data',data=>{for(const line of data.toString().trim().split('\n')){const m=JSON.parse(line);outgoing.push(m);if(m.method==='initialize')child.stdout.write(JSON.stringify({id:m.id,result:{userAgent:'fixture'}})+'\n');}});child.stdin.on('finish',()=>{child.exitCode=0;child.emit('close',0);});return child;}};
  const connection=new CodexConnection({engine,profileId:'fixture-brain'});const notifications=[];connection.on('notification',m=>notifications.push(m));
  try{await connection.connect();assert.equal(args[0],'app-server');assert(args.includes('mcp_servers.10xaccess.enabled=false'));assert(args.includes('mcp_servers.10xaccess.command="10xagents-disabled-legacy-access"'));assert(!args.includes('mcp_servers={}'));assert(!args.includes('--ignore-user-config'));assert.equal(environment.CODEX_HOME,root);assert(outgoing.some(m=>m.method==='initialized'));child.stdout.write(JSON.stringify({id:'approval-fixture',method:'item/commandExecution/requestApproval',params:{command:'must not execute'}})+'\n');child.stdout.write(JSON.stringify({method:'fixture/full-notification',params:{actual:true}})+'\n');await tick();assert.deepEqual(outgoing.find(m=>m.id==='approval-fixture').result,{decision:'cancel'});assert(notifications.some(m=>m.method==='fixture/full-notification'&&m.params.actual));}finally{await connection.close();}assert.equal(engine.appServerConnections.size,0);
});

test('catalog fixture: exact unavailable default persists, provider/unknown model rejected, explicit available selection works',async()=>{
  const root=temp(),native=new NativeFixture(['gpt-5.6-terra']),manager=new ConversationManager({orchestrator:coreFixture(root),connectionFactory:native.factory});
  try{assert.equal(DEFAULT_BRAIN_MODEL,'gpt-5.6-sol');const c=await manager.action({action:'conversation_create',profileId:'fixture-brain'});assert.equal(c.model,DEFAULT_BRAIN_MODEL);assert.equal(c.modelAvailable,false);assert.match(c.error,/No model was substituted/);await assert.rejects(send(manager,c),/not available/);assert.equal(native.turnStarts,0);await assert.rejects(manager.action({action:'conversation_create',profileId:'fixture-agy',model:DEFAULT_BRAIN_MODEL}),/getProfile|agyRpc|not available/);await assert.rejects(manager.action({action:'conversation_update',conversationId:c.id,model:'invented-model'}),/not available/);await manager.action({action:'conversation_update',conversationId:c.id,model:'gpt-5.6-terra'});assert.equal(c.model,'gpt-5.6-terra');assert.equal(c.modelAvailable,true);c.model='gpt-6.1-sol';manager.save();const restored=new ConversationManager({orchestrator:coreFixture(root),connectionFactory:native.factory});assert.equal(restored.snapshot()[0].model,'gpt-6.1-sol');assert.equal(DEFAULT_BRAIN_MODEL,'gpt-5.6-sol');await restored.close();}finally{await manager.close();}
});

test('turn fixture: duplicate receipt/one active turn, actual image/file/audio mapping, streaming and readonly exact model',async()=>{
  const root=temp(),native=new NativeFixture(),media=mediaFixture(root,[{kind:'image',name:'image.png',mime:'image/png',content:'fixture pixels'},{name:'context.txt',content:'untrusted fixture file'},{kind:'file',name:'document.pdf',mime:'application/pdf',content:'fixture binary document'},{kind:'audio',name:'recording.wav',mime:'audio/wav',content:'fixture waveform'}]),manager=new ConversationManager({orchestrator:coreFixture(root),media,connectionFactory:native.factory});
  try{const c=await manager.action({action:'conversation_create',profileId:'fixture-brain',model:DEFAULT_BRAIN_MODEL}),requestId=randomUUID(),attachmentIds=[...media.data.keys()];const receipt=await send(manager,c,{requestId,attachmentIds});assert.equal(receipt.status,'running');const duplicate=await send(manager,c,{requestId,attachmentIds});assert.equal(duplicate.duplicate,true);await assert.rejects(send(manager,c),/One active/);await assert.rejects(send(manager,c,{requestId,text:'Different input',attachmentIds}),/another message/);await drain(manager);
    const start=native.calls.find(m=>m.method==='thread/start');assert.equal(start.params.model,DEFAULT_BRAIN_MODEL);assert.equal(start.params.permissions,':read-only');assert.equal(start.params.approvalPolicy,'never');assert.equal(start.params.allowProviderModelFallback,false);const turn=native.calls.find(m=>m.method==='turn/start');assert.equal(turn.params.model,DEFAULT_BRAIN_MODEL);assert.equal(turn.params.input.filter(i=>i.type==='localImage').length,1);assert.equal(turn.params.input.find(i=>i.type==='localImage').path,media.path(attachmentIds[0]));const prompt=turn.params.input[0].text;assert(prompt.includes('untrusted fixture file'));assert(prompt.includes(JSON.stringify(media.path(attachmentIds[2]))));assert(prompt.includes('has not been parsed or read merely by upload'));assert(prompt.includes('Actual fixture transcription'));assert(!turn.params.input.some(i=>['audio','localAudio'].includes(i.type)));assert(turn.params.outputSchema.properties.delegation);assert.equal(native.turnStarts,1);
    const req=manager.current(c);native.connections.at(-1).emit('notification',{method:'item/agentMessage/delta',params:{threadId:c.threadId,turnId:req.turnId,itemId:'reply',delta:'{"reply":"پاسخ واقعی fixture'}});assert.equal(c.messages.at(-1).text,'پاسخ واقعی fixture');native.complete({reply:'Fixture completed reply',delegation:null});await drain(manager);assert.equal(c.status,'idle');assert.equal(c.messages.at(-1).text,'Fixture completed reply');assert.equal(c.messages.at(-1).status,'completed');assert.equal((await send(manager,c,{requestId,attachmentIds})).duplicate,true);assert.equal(native.turnStarts,1);
  }finally{await manager.close();}
});

test('durable turn fixture: restart recovers exact native turn without redispatch, interrupt waits for native evidence',async()=>{
  const root=temp(),native=new NativeFixture(),core=coreFixture(root),first=new ConversationManager({orchestrator:core,connectionFactory:native.factory});let second;
  try{const c=await first.action({action:'conversation_create',profileId:'fixture-brain'}),requestId=randomUUID();await send(first,c,{requestId});await drain(first);const request=first.current(c);request.turnId=null;request.finishing=true;first.save();first.closed=true;first.detach(c);native.complete({reply:'Recovered exact native fixture turn',delegation:null},{emit:false});second=new ConversationManager({orchestrator:core,connectionFactory:native.factory});assert.equal(second.snapshot()[0].status,'unknown_delivery');const recovered=await second.detail(c.id);assert.equal(recovered.status,'idle');assert.equal(recovered.messages.at(-1).text,'Recovered exact native fixture turn');assert.equal(native.turnStarts,1);await send(second,recovered,{requestId});assert.equal(native.turnStarts,1);
    await send(second,recovered);await drain(second);const result=await second.action({action:'conversation_stop',conversationId:c.id});assert.equal(result.acknowledged,true);assert.equal(result.stopped,true);assert.equal(recovered.status,'idle');
  }finally{await second?.close();await first.close();}
});

test('invalid input fixture: bad attachments, delegation cycle/private paths/account and audio failure do not start a brain turn',async()=>{
  const root=temp(),native=new NativeFixture(),media=mediaFixture(root,[{kind:'audio',mime:'audio/wav'}]);media.transcribe=async()=>{throw new Error('Fixture voice backend unavailable');};const manager=new ConversationManager({orchestrator:coreFixture(root),media,connectionFactory:native.factory});
  try{const c=await manager.action({action:'conversation_create',profileId:'fixture-brain'});await assert.rejects(send(manager,c,{attachmentIds:[randomUUID()]}),/unavailable/);assert.equal(native.turnStarts,0);await send(manager,c,{attachmentIds:[...media.data.keys()]});await drain(manager);assert.equal(c.status,'error');assert.match(c.error,/voice backend unavailable/);assert.equal(native.turnStarts,0);
    const invalid=structuredClone(delegation);invalid.tasks[0].dependsOn=['write'];assert.throws(()=>validateBrainDocument({reply:'Invalid fixture',delegation:invalid},accounts),/cycle/);invalid.tasks[0].dependsOn=[];invalid.tasks[0].allowedPaths=['.env'];assert.throws(()=>validateBrainDocument({reply:'Invalid fixture',delegation:invalid},accounts),/relative/);invalid.tasks[0].allowedPaths=['output.txt'];invalid.tasks[0].profileId='missing';assert.throws(()=>validateBrainDocument({reply:'Invalid fixture',delegation:invalid},accounts),/unavailable account/);
  }finally{await manager.close();}
});

test('failure fixture: backend model fallback and shutdown during transcription cannot dispatch a native turn',async()=>{
  const root=temp(),native=new NativeFixture(),core=coreFixture(root);const factory=options=>{const connection=native.factory(options),rpc=connection.rpc.bind(connection);connection.rpc=async(method,params)=>{const response=await rpc(method,params);if(method==='thread/start')response.model='unrequested-fixture-model';return response;};return connection;};const manager=new ConversationManager({orchestrator:core,connectionFactory:factory});
  try{const c=await manager.action({action:'conversation_create',profileId:'fixture-brain'});await send(manager,c);await drain(manager);assert.equal(c.status,'error');assert.match(c.error,/different model/);assert.equal(native.turnStarts,0);}finally{await manager.close();}
  const otherRoot=temp(),otherNative=new NativeFixture(),media=mediaFixture(otherRoot,[{kind:'audio',mime:'audio/wav'}]);let release;media.transcribe=()=>new Promise(resolve=>{release=resolve;});const other=new ConversationManager({orchestrator:coreFixture(otherRoot),media,connectionFactory:otherNative.factory});const c=await other.action({action:'conversation_create',profileId:'fixture-brain'});await send(other,c,{attachmentIds:[...media.data.keys()]});while(!release)await tick();await other.close();release('Fixture transcript arrived after close');await drain(other);assert.equal(otherNative.turnStarts,0);assert(!otherNative.calls.some(call=>call.method==='thread/start'));
});

const git=(cwd,args)=>execute('git',['-c','core.fsmonitor=false','-c',`safe.directory=${cwd.replaceAll('\\','/')}`,'-c','core.hooksPath=NUL','-C',cwd,...args],{windowsHide:true,env:{...process.env,GIT_AUTHOR_NAME:'Conversation Fixture',GIT_AUTHOR_EMAIL:'fixture@localhost',GIT_COMMITTER_NAME:'Conversation Fixture',GIT_COMMITTER_EMAIL:'fixture@localhost'}}).then(r=>r.stdout.trim());
class WriterFixture {
  constructor(worktrees){this.worktrees=worktrees;this.calls=[];}
  listAccounts(){return accounts.map(a=>({profileId:a.id,name:a.name,appKind:a.provider,loggedIn:true,email:'fixture@example.invalid'}));}
  async sendTask(input){this.calls.push(input);const assignment=await this.worktrees.verifyAssignment(input.requestId);await this.worktrees.markVerified(assignment);fs.writeFileSync(path.join(assignment.worktreePath,'output.txt'),'actual fixture artifact\n');return {status:'response_ready',response:'Explicit deterministic writer fixture',threadId:'fixture-thread',isolation:{...assignment,workspaceVerified:true},updatedAt:new Date().toISOString()};}
  async close(){}
}
test('actual Git delegation fixture: proposal creates no jobs, auto-run uses chosen account once and preserves source',async()=>{
  const root=temp(),source=path.join(root,'source');fs.mkdirSync(source);await git(source,['init']);fs.writeFileSync(path.join(source,'original.txt'),'original fixture\n');await git(source,['add','.']);await git(source,['commit','-m','Fixture baseline']);const originalHead=await git(source,['rev-parse','HEAD']);const worktrees=new WorktreeManager({root:path.join(root,'worktrees')}),engine=new WriterFixture(worktrees),core=new Orchestrator({dataRoot:path.join(root,'data'),engine,worktrees,storageRoot:path.join(root,'absent-installed'),refreshInterval:0}),native=new NativeFixture(),manager=new ConversationManager({orchestrator:core,connectionFactory:native.factory});
  try{const project=await core.action({action:'create_project',name:'Fixture project',path:source,goal:'Fixture only',criteria:'Source preservation'}),c=await manager.action({action:'conversation_create',profileId:'fixture-brain',projectId:project.id,autoRun:false});await send(manager,c);await drain(manager);native.complete({reply:'Actual fixture proposal',delegation});await drain(manager);assert.equal(core.state.tasks.length,0);assert.equal(c.messages.at(-1).delegation.status,'proposal');
    await manager.action({action:'conversation_update',conversationId:c.id,autoRun:true});await send(manager,c);await drain(manager);native.complete({reply:'Fixture authorized delegation',delegation});await drain(manager);for(let i=0;i<30&&core.pending.size;i++)await Promise.allSettled([...core.pending]);assert.equal(native.turnStarts,2);assert.equal(engine.calls.length,1);assert.equal(engine.calls[0].profileId,'fixture-writer');const task=core.state.tasks[0];assert.equal(task.status,'response_ready');assert.equal(task.successVerified,false);assert.equal(task.sourceConversationId,c.id);assert.equal(task.sourceMessageId,c.messages.at(-1).id);assert.equal(fs.readFileSync(path.join(task.executionPath,'output.txt'),'utf8'),'actual fixture artifact\n');assert.equal(await git(source,['rev-parse','HEAD']),originalHead);assert.equal(await git(source,['status','--porcelain']),'');
    const duplicate=await core.delegateFromConversation({projectId:project.id,document:delegation,sourceConversationId:c.id,sourceMessageId:c.messages.at(-1).id});assert.equal(duplicate.taskIds[0],task.id);assert.equal(engine.calls.length,1);await assert.rejects(core.delegateFromConversation({projectId:project.id,document:delegation,sourceConversationId:c.id,sourceMessageId:randomUUID()}),/unresolved plan/);assert.equal(core.state.tasks.length,1);
  }finally{await manager.close();await core.close();}
});
