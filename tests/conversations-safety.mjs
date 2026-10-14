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

test('explicit stdio fixture: app-server flags, account home, initialize and server approval denial',async()=>{
  const root=temp();let child,args,environment;const outgoing=[];
  const engine={appServerConnections:new Set(),getProfile:()=>({id:'fixture-brain',appKind:'codex'}),inspectProfileAuth:()=>({loggedIn:true}),getProfilePaths:()=>({codexHome:root}),spawnProcess:(_binary,a,options)=>{args=a;environment=options.env;child=new EventEmitter();child.exitCode=null;child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();child.stdin.on('data',data=>{for(const line of data.toString().trim().split('\n')){const m=JSON.parse(line);outgoing.push(m);if(m.method==='initialize')child.stdout.write(JSON.stringify({id:m.id,result:{userAgent:'fixture'}})+'\n');}});child.stdin.on('finish',()=>{child.exitCode=0;child.emit('close',0);});return child;}};
  const connection=new CodexConnection({engine,profileId:'fixture-brain'});const notifications=[];connection.on('notification',m=>notifications.push(m));
  try{await connection.connect();assert.equal(args[0],'app-server');assert(!args.includes('--ignore-user-config'));assert.equal(environment.CODEX_HOME,root);assert(outgoing.some(m=>m.method==='initialized'));child.stdout.write(JSON.stringify({id:'approval-fixture',method:'item/commandExecution/requestApproval',params:{command:'must not execute'}})+'\n');child.stdout.write(JSON.stringify({method:'fixture/full-notification',params:{actual:true}})+'\n');await tick();assert.deepEqual(outgoing.find(m=>m.id==='approval-fixture').result,{decision:'cancel'});assert(notifications.some(m=>m.method==='fixture/full-notification'&&m.params.actual));}finally{await connection.close();}assert.equal(engine.appServerConnections.size,0);
});

test('catalog fixture: exact unavailable default persists, provider/unknown model rejected, explicit available selection works',async()=>{
  const root=temp(),native=new NativeFixture(['gpt-5.6-terra']),manager=new ConversationManager({orchestrator:coreFixture(root),connectionFactory:native.factory});
  try{assert.equal(DEFAULT_BRAIN_MODEL,'gpt-5.6-sol');const c=await manager.action({action:'conversation_create',profileId:'fixture-brain'});assert.equal(c.model,DEFAULT_BRAIN_MODEL);assert.equal(c.modelAvailable,false);assert.match(c.error,/No model was substituted/);await assert.rejects(send(manager,c),/not available/);assert.equal(native.turnStarts,0);await assert.rejects(manager.action({action:'conversation_create',profileId:'fixture-agy',model:DEFAULT_BRAIN_MODEL}),/Codex/);await assert.rejects(manager.action({action:'conversation_update',conversationId:c.id,model:'invented-model'}),/not available/);await manager.action({action:'conversation_update',conversationId:c.id,model:'gpt-5.6-terra'});assert.equal(c.model,'gpt-5.6-terra');assert.equal(c.modelAvailable,true);c.model='gpt-6.1-sol';manager.save();const restored=new ConversationManager({orchestrator:coreFixture(root),connectionFactory:native.factory});assert.equal(restored.snapshot()[0].model,'gpt-6.1-sol');assert.equal(DEFAULT_BRAIN_MODEL,'gpt-5.6-sol');await restored.close();}finally{await manager.close();}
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
