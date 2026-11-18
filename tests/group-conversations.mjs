import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {ConversationManager} from '../runtime/conversations.mjs';

const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function drain(manager){for(let i=0;i<30&&manager.pending.size;i++){await Promise.allSettled([...manager.pending]);await pause(1);}assert.equal(manager.pending.size,0);}

test('checked saved agents receive one shared message and keep independent responses and receipts',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-group-fixture-'));
  const first=randomUUID(),second=randomUUID(),accounts=[first,second].map((key,i)=>({id:'api:'+key,name:'API '+(i+1),kind:'api',provider:'openrouter',apiKeyId:key,loggedIn:true}));
  const roles=[{id:'reviewer',name:'Reviewer',description:'Review the idea',profileId:accounts[0].id,apiModel:'free/one'},{id:'developer',name:'Developer',description:'Explain implementation',profileId:accounts[1].id,apiModel:'free/two'}];
  const calls=[],apiAgent={
    async catalog(keyId){return {configured:true,models:[{id:keyId===first?'free/one':'free/two',model:keyId===first?'free/one':'free/two',name:'Free fixture',inputModalities:['text'],supportedParameters:[]}]};},
    async call(action,args){assert.equal(action,'api_complete');calls.push(structuredClone(args));if(args.keyId===first)await pause(70);return {model:args.model,message:{role:'assistant',content:args.keyId===first?'Review response':'Developer response'},finishReason:'stop'};}
  };
  const core={engine:{},dataRoot:root,state:{roles},account:id=>accounts.find(a=>a.id===id),accounts:()=>accounts};
  const manager=new ConversationManager({orchestrator:core,apiAgent});
  try{
    const group=await manager.action({action:'conversation_create',kind:'group',title:'Team',roleIds:['reviewer','developer']});
    assert.equal(group.kind,'group');assert.deepEqual(group.roleIds,['reviewer','developer']);
    const requestId=randomUUID();await manager.action({action:'conversation_send',conversationId:group.id,requestId,text:'What should we build?',attachmentIds:[]});await drain(manager);
    let detail=await manager.detail(group.id);assert.equal(detail.status,'idle');assert.equal(detail.messages.length,3);assert.equal(detail.messages[0].text,'What should we build?');
    assert.deepEqual(detail.messages.slice(1).map(m=>[m.agentName,m.text,m.status]),[['Developer','Developer response','completed'],['Reviewer','Review response','completed']]);
    assert(Date.parse(detail.messages[1].replyAt)<=Date.parse(detail.messages[2].replyAt));
    assert.equal(manager.snapshot().length,1);assert.equal(calls.length,2);assert.deepEqual(calls.map(call=>call.model).sort(),['free/one','free/two']);
    assert(calls.every(call=>!call.tools));assert(calls[0].messages[0].content.includes('Review the idea'));assert(calls[1].messages[0].content.includes('Explain implementation'));
    assert((await manager.action({action:'conversation_send',conversationId:group.id,requestId,text:'What should we build?',attachmentIds:[]})).duplicate);assert.equal(calls.length,2);
    await manager.action({action:'conversation_send',conversationId:group.id,requestId:randomUUID(),text:'What next?',attachmentIds:[]});await drain(manager);
    detail=await manager.detail(group.id);assert.equal(detail.messages.length,6);assert(calls.slice(2).every(call=>String(call.messages[1].content).includes('Review response')&&String(call.messages[1].content).includes('Developer response')));
    await manager.action({action:'conversation_update',conversationId:group.id,roleIds:['reviewer']});assert.deepEqual((await manager.detail(group.id)).roleIds,['reviewer']);assert.deepEqual(detail.messages.slice(4,6).map(m=>m.agentName),['Developer','Reviewer']);
    roles[0].apiModel='free/missing';const before=calls.length;
    await manager.action({action:'conversation_send',conversationId:group.id,requestId:randomUUID(),text:'Use the saved model',attachmentIds:[]});await drain(manager);
    detail=await manager.detail(group.id);assert.equal(detail.status,'error');assert.match(detail.messages.at(-1).error,/no replacement was selected/);assert.equal(calls.length,before);
    roles[0].apiModel='free/one';await manager.action({action:'conversation_send',conversationId:group.id,requestId:randomUUID(),text:'Try after correction',attachmentIds:[]});await drain(manager);
    assert.equal((await manager.detail(group.id)).status,'idle');assert.equal(calls.length,before+1);
    await manager.close();const restored=new ConversationManager({orchestrator:core,apiAgent});try{assert.equal((await restored.detail(group.id)).messages.length,10);assert.equal(restored.snapshot().length,1);}finally{await restored.close();}
  }finally{if(!manager.closed)await manager.close();}
});

test('stopping a group during model lookup does not dispatch a late member request',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-group-stop-'));
  const key=randomUUID(),account={id:'api:'+key,name:'API',kind:'api',provider:'openrouter',apiKeyId:key,loggedIn:true};
  const roles=[{id:'reviewer',name:'Reviewer',description:'Review',profileId:account.id,apiModel:'free/one'}];
  let releaseCatalog;const catalogGate=new Promise(resolve=>{releaseCatalog=resolve;});let calls=0;
  const apiAgent={async catalog(){await catalogGate;return {configured:true,models:[{id:'free/one',model:'free/one',name:'Free fixture',inputModalities:['text'],supportedParameters:[]}]};},async call(){calls++;throw Error('A stopped group must not call the provider');}};
  const core={engine:{},dataRoot:root,state:{roles},account:id=>id===account.id?account:null,accounts:()=>[account]};
  const manager=new ConversationManager({orchestrator:core,apiAgent});
  try{
    const group=await manager.action({action:'conversation_create',kind:'group',title:'Review',roleIds:['reviewer']});
    await manager.action({action:'conversation_send',conversationId:group.id,requestId:randomUUID(),text:'Please review',attachmentIds:[]});
    const stopped=await manager.action({action:'conversation_stop',conversationId:group.id});assert.equal(stopped.acknowledged,true);
    releaseCatalog();await drain(manager);
    const detail=await manager.detail(group.id);assert.equal(detail.messages.at(-1).status,'interrupted');assert.equal(calls,0);
  }finally{releaseCatalog();await manager.close();}
});
