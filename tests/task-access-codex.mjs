import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {ConversationManager} from '../runtime/conversations.mjs';
import {taskReadTool} from '../runtime/task-access.mjs';

test('scoped Codex coordinator delegates to an approved native role; wrong turns, recursion and active external MCP fail closed',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-task-codex-'));
  const accounts=['coordinator','reader'].map(id=>({id,provider:'codex',loggedIn:true}));
  const role={id:'review',profileId:'reader',enabled:true},projectId='project',model='fixture/model';
  const core={dataRoot:root,engine:{},state:{tasks:[],roles:[role]},accounts:()=>accounts,account:id=>accounts.find(a=>a.id===id),
    project:id=>{assert.equal(id,projectId);return {id,path:root};}};
  const started=[],connections=new Map();let nativeReads=0,external=false;
  const accessClient={listSites:async()=>({sites:[{id:'site',name:'fixture',domain:'fixture.invalid'}]}),
    action:async input=>{assert.deepEqual(input,{action:'access_ftp_list',siteId:'site',remotePath:'/public_html'});nativeReads++;return {success:true,items:[]};}};
  class Connection extends EventEmitter{
    constructor(id){super();this.id=id;}
    async connect(){return this;}
    async close(){}
    async rpc(method,params){
      if(method==='model/list')return {data:[{id:model,model,inputModalities:['text']}]};
      if(method==='config/read')return {config:{mcp_servers:{inherited:{enabled:true}}}};
      if(method==='mcpServerStatus/list')return {data:[{runtimeStatus:external?'connected':'disabled',tools:{},resources:[],resourceTemplates:[]}],nextCursor:null};
      if(method==='thread/start'){
        this.tools=params.dynamicTools.map(tool=>tool.name);
        if(this.tools.includes(taskReadTool)){assert.equal(params.config.mcp_servers.inherited.enabled,false);assert.equal(params.config.features.shell_tool,false);}
        this.threadId=randomUUID();return {thread:{id:this.threadId,turns:[]},model,sandbox:{type:'readOnly'}};
      }
      if(method==='turn/start'){this.turnId=randomUUID();started.push(this.id);return {turn:{id:this.turnId}};}
      throw Error('Unexpected fixture RPC '+method);
    }
    tool(tool,args,callId=randomUUID()){
      return this.toolHandler({threadId:this.threadId,turnId:this.turnId,tool,arguments:args,callId});
    }
    finish(text){
      this.emit('notification',{method:'turn/completed',params:{threadId:this.threadId,turn:{id:this.turnId,status:'completed',items:[
        {type:'agentMessage',phase:'final_answer',text:JSON.stringify({reply:text,delegation:null})}]}}});
    }
  }
  const manager=new ConversationManager({orchestrator:core,accessClient,connectionFactory:({profileId})=>{
    const conn=new Connection(profileId);connections.set(profileId,conn);return conn;}});
  const drain=async()=>{for(let i=0;i<10&&manager.pending.size;i++)await Promise.allSettled([...manager.pending]);};
  try{
    const c=await manager.create({profileId:'coordinator',model,projectId});
    const [choice]=await manager.action({action:'conversation_access_options'});
    const scope={projectId,profileId:'coordinator',model,siteId:'site',revision:choice.revision,minutes:5,
      operations:['ftp.list'],directories:['/public_html'],files:[],delegates:[{id:role.id,profileId:role.profileId,model}]};
    const send=accessScope=>manager.action({action:'conversation_send',conversationId:c.id,requestId:randomUUID(),text:'Fixture task',...(accessScope?{accessScope}:{})});
    await send(scope);await drain();
    const parent=connections.get('coordinator'),args={siteId:'site',operation:'ftp.list',remotePath:'/public_html'};
    assert.deepEqual(parent.tools,[taskReadTool,'tenx_access_delegate']);await parent.tool(taskReadTool,args);
    await assert.rejects(parent.toolHandler({threadId:parent.threadId,turnId:randomUUID(),tool:taskReadTool,arguments:args}));
    await assert.rejects(parent.tool('tenx_access_delete',{confirm:true}));await assert.rejects(parent.tool('tenx_access_delegate',{roleId:'other',prompt:'read'}));
    const delegated=parent.tool('tenx_access_delegate',{roleId:role.id,prompt:'Read the directory'},'delivery-1');
    await new Promise(resolve=>setImmediate(resolve));await drain();
    const reader=connections.get('reader');assert.deepEqual(reader.tools,[taskReadTool]);await reader.tool(taskReadTool,args);
    await assert.rejects(reader.tool('tenx_access_delegate',{roleId:role.id,prompt:'again'}));
    await assert.rejects(reader.tool(taskReadTool,{...args,siteId:'other'}));
    reader.finish('Read in fixture');const receipt=await delegated;assert.equal(receipt.answer,'Read in fixture');
    assert.equal((await parent.tool('tenx_access_delegate',{roleId:role.id,prompt:'Read the directory'},'delivery-1')).requestId,receipt.requestId);
    await assert.rejects(parent.tool('tenx_access_delegate',{roleId:role.id,prompt:'Different assignment'},'delivery-1'));
    assert.equal(nativeReads,2);assert.deepEqual(started,['coordinator','reader']);assert.equal(manager.snapshot().length,1);
    const events=c.messages.at(-1).accessActivity;assert.equal(events[1].agentId,receipt.requestId);assert.equal(events[1].grantId,events[0].grantId);
    parent.finish('Done');await drain();assert.equal(manager.taskAccess.size,0);
    await assert.rejects(reader.tool(taskReadTool,args));
    external=true;await send(scope);await drain();assert.equal(c.status,'error');assert.deepEqual(started,['coordinator','reader']);
    external=false;await send();await drain();assert(!parent.tools.includes('tenx_access_list'));assert(!parent.tools.includes(taskReadTool));
    await assert.rejects(parent.tool('tenx_access_list',{siteId:'site',remotePath:'/public_html'}));parent.finish('Normal turn');await drain();
  }finally{await manager.close();}
});
