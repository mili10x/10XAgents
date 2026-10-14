import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {ConversationManager,atomicConversationState,DEFAULT_BRAIN_MODEL} from '../runtime/conversations.mjs';

const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'tenx-persistence-fixture-'));
const locked=()=>Object.assign(new Error('Explicit Windows contention fixture'),{code:'EPERM'});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function drain(manager){for(let i=0;i<20&&manager.pending.size;i++)await Promise.allSettled([...manager.pending]);assert.equal(manager.pending.size,0);}

test('Windows rename fixture: bounded transient retries preserve atomic replacement; permanent contention preserves old file',()=>{
  const root=temp(),file=path.join(root,'conversations.json');fs.writeFileSync(file,JSON.stringify({old:true}));let calls=0;const delays=[];
  atomicConversationState(file,{new:true},{wait:ms=>delays.push(ms),renameSync:(from,to)=>{calls++;assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),{old:true});if(calls<3)throw locked();fs.renameSync(from,to);}});
  assert.equal(calls,3);assert.deepEqual(delays,[5,10]);assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),{new:true});assert.deepEqual(fs.readdirSync(root),['conversations.json']);
  calls=0;delays.length=0;assert.throws(()=>atomicConversationState(file,{mustNotReplace:true},{wait:ms=>delays.push(ms),renameSync:()=>{calls++;throw locked();}}),error=>error.code==='EPERM');
  assert.equal(calls,6);assert.deepEqual(delays,[5,10,20,40,80]);assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),{new:true});assert.deepEqual(fs.readdirSync(root),['conversations.json']);
});

class NativePersistenceFixture extends EventEmitter {
  constructor(root){super();this.root=root;this.starts=0;this.thread={id:randomUUID(),turns:[]};}
  async connect(){return this;}
  async rpc(method,params){
    if(method==='model/list')return {data:[{id:DEFAULT_BRAIN_MODEL,model:DEFAULT_BRAIN_MODEL,displayName:'Explicit fixture model',inputModalities:['text']} ]};
    if(method==='thread/start')return {model:params.model,sandbox:{type:'readOnly'},thread:this.thread};
    if(method==='turn/start'){const durable=JSON.parse(fs.readFileSync(path.join(this.root,'conversations.json'),'utf8'));assert(durable.requests.some(r=>r.requestId===this.requestId&&r.dispatchStarted));this.starts++;this.turn={id:randomUUID(),status:'inProgress',items:[]};this.thread.turns.push(this.turn);return {turn:this.turn};}
    if(method==='turn/interrupt'){this.turn.status='interrupted';return {};}
    if(method==='thread/read')return {thread:this.thread};
    throw new Error('Unexpected fixture method '+method);
  }
  delta(text){this.emit('notification',{method:'item/agentMessage/delta',params:{threadId:this.thread.id,turnId:this.turn.id,itemId:'fixture-answer',delta:text}});}
  async close(){}
}
function fixture(){
  const root=temp(),native=new NativePersistenceFixture(root);let renames=0,failures=0,block=false;
  const atomicOptions={wait:()=>{},renameSync:(from,to)=>{renames++;if(block||failures-->0)throw locked();fs.renameSync(from,to);}};
  const account={id:'fixture-codex',name:'Explicit fixture',provider:'codex',loggedIn:true};const core={dataRoot:root,engine:{},state:{tasks:[]},account:()=>account,accounts:()=>[account]};
  const manager=new ConversationManager({orchestrator:core,connectionFactory:()=>native,atomicOptions,streamSaveDelay:20});
  return {root,native,manager,setFailures:n=>failures=n,setBlocked:value=>block=value,resetCount:()=>renames=0,count:()=>renames};
}

test('native visibility race: wait briefly for an owned turn; confirmed completion clears uncertainty without resend',async()=>{
  const f=fixture();try {
    const c=await f.manager.action({action:'conversation_create',profileId:'fixture-codex'}),requestId=randomUUID();f.native.requestId=requestId;
    await f.manager.action({action:'conversation_send',conversationId:c.id,text:'Visibility fixture',attachmentIds:[],requestId});await drain(f.manager);
    const request=f.manager.current(c),rpc=f.native.rpc.bind(f.native);let visible=false;
    f.native.rpc=async(method,params)=>method==='thread/read'&&!visible?{thread:{id:f.native.thread.id,turns:[]}}:rpc(method,params);
    await f.manager.detail(c.id);assert.equal(c.status,'running');assert(f.manager.live.has(c.id));
    request.dispatchAt=new Date(Date.now()-6000).toISOString();f.manager.refreshTimes.clear();await f.manager.detail(c.id);assert.equal(c.status,'unknown_delivery');
    visible=true;f.native.turn.status='completed';f.native.turn.items=[{type:'agentMessage',phase:'final_answer',text:'{"reply":"Confirmed fixture answer","delegation":null}'}];
    f.manager.refreshTimes.clear();await f.manager.detail(c.id);assert.equal(c.status,'idle');assert.equal(request.error,null);assert(c.messages.every(m=>m.error===null));assert.equal(f.native.starts,1);
    // Existing records from the old race are repaired only by exact native readback.
    request.error='Historical uncertain receipt';f.manager.userMessage(c,request).error=request.error;f.manager.save();visible=false;f.manager.refreshTimes.clear();await f.manager.detail(c.id);assert.equal(request.error,'Historical uncertain receipt');
    visible=true;f.manager.refreshTimes.clear();await f.manager.detail(c.id);assert.equal(request.error,null);assert.equal(f.manager.userMessage(c,request).error,null);assert.equal(f.native.starts,1);
  }finally{await f.manager.close();}
});

test('rapid delta fixture: coalesced atomic saves survive transient Windows locks, preserve native receipt and never redispatch',async()=>{
  const f=fixture();try{
    const c=await f.manager.action({action:'conversation_create',profileId:'fixture-codex'}),requestId=randomUUID();f.native.requestId=requestId;
    await f.manager.action({action:'conversation_send',conversationId:c.id,text:'Explicit fixture message',attachmentIds:[],requestId});await drain(f.manager);f.resetCount();f.setFailures(2);
    assert.doesNotThrow(()=>{f.native.delta('{"reply":"');for(let i=0;i<30;i++)f.native.delta('x');});assert.equal(f.count(),0);await pause(50);assert.equal(f.count(),3);
    const disk=JSON.parse(fs.readFileSync(f.manager.file,'utf8')),receipt=disk.requests.find(r=>r.requestId===requestId);assert.equal(receipt.threadId,f.native.thread.id);assert.equal(receipt.turnId,f.native.turn.id);assert.equal(receipt.raw,'{"reply":"'+'x'.repeat(30));assert.equal(c.messages.at(-1).text,'x'.repeat(30));assert.equal(f.native.starts,1);
    f.resetCount();f.setBlocked(true);assert.doesNotThrow(()=>{for(let i=0;i<10;i++)f.native.delta('y');});await pause(50);assert.equal(f.count(),6);assert.equal(c.status,'unknown_delivery');assert.match(c.error,/persistence unavailable/);assert.equal(f.native.starts,1);
    const preserved=JSON.parse(fs.readFileSync(f.manager.file,'utf8')).requests.find(r=>r.requestId===requestId);assert.equal(preserved.turnId,f.native.turn.id);assert.equal(preserved.threadId,f.native.thread.id);assert.equal(preserved.raw,receipt.raw);assert.equal((await f.manager.action({action:'conversation_send',conversationId:c.id,text:'Explicit fixture message',attachmentIds:[],requestId})).duplicate,true);assert.equal(f.native.starts,1);
  }finally{f.setBlocked(false);await f.manager.close();}
});

test('pre-dispatch persistence fixture: failed durable receipt cannot start a native turn',async()=>{
  const f=fixture();try{const c=await f.manager.action({action:'conversation_create',profileId:'fixture-codex'});f.setBlocked(true);f.resetCount();await assert.rejects(f.manager.action({action:'conversation_send',conversationId:c.id,text:'Must not dispatch',attachmentIds:[],requestId:randomUUID()}),error=>error.status===503&&error.persistence);assert.equal(f.count(),6);assert.equal(f.native.starts,0);assert.equal(c.status,'error');assert.equal(JSON.parse(fs.readFileSync(f.manager.file,'utf8')).requests.length,0);}finally{f.setBlocked(false);await f.manager.close();}
});

test('notification persistence fixture: permanent lock on final-item save is contained without crashing or retransmitting',async()=>{
  const f=fixture();try{const c=await f.manager.action({action:'conversation_create',profileId:'fixture-codex'}),requestId=randomUUID();f.native.requestId=requestId;await f.manager.action({action:'conversation_send',conversationId:c.id,text:'Explicit fixture message',attachmentIds:[],requestId});await drain(f.manager);f.resetCount();f.setBlocked(true);f.native.delta('{"reply":"partial');assert.doesNotThrow(()=>f.native.emit('notification',{method:'item/completed',params:{threadId:f.native.thread.id,turnId:f.native.turn.id,item:{type:'agentMessage',text:'{"reply":"actual fixture","delegation":null}'}}}));assert.equal(c.status,'unknown_delivery');assert.equal(f.count(),6);await pause(50);assert.equal(f.count(),6);assert.equal(f.native.starts,1);const durable=JSON.parse(fs.readFileSync(f.manager.file,'utf8')).requests.find(r=>r.requestId===requestId);assert.equal(durable.turnId,f.native.turn.id);}finally{f.setBlocked(false);await f.manager.close();}
});
