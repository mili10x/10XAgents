import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Exercise the exact browser model with independent fixtures, without a browser
// driver, accounts, provider calls, or a user's private conversation data.
const source=fs.readFileSync(new URL('../UI/app.js',import.meta.url),'utf8');
const start=source.indexOf('  function contextThreadModel(c, snapshot) {');
const end=source.indexOf('  function contextThreadDetails(',start);
assert(start>=0&&end>start,'Context model is not present');
const model=vm.runInNewContext(`(${source.slice(start,end).trim()})`);
const a={id:'chat-a',kind:'group',projectId:'project-a',roleIds:['qa','disabled','deleted']};
const b={id:'chat-b',kind:'single',projectId:'project-a'};
const snapshot={
  roles:[{id:'qa',name:'QA',enabled:true},{id:'disabled',name:'Disabled',enabled:false}],
  autonomousRuns:[
    {id:'run-a',conversationId:'chat-a',projectId:'project-a',taskIds:['task-a'],agents:[{id:'agent-a',name:'Agent A'}]},
    {id:'run-b',conversationId:'chat-b',projectId:'project-a',taskIds:['task-b'],agents:[{id:'agent-b',name:'Agent B'}]},
    {id:'wrong-project',conversationId:'chat-a',projectId:'project-b',taskIds:['other'],agents:[{id:'other-agent'}]}
  ],
  tasks:[
    {id:'task-a',projectId:'project-a',sourceConversationId:'chat-a',agentId:'agent-a'},
    {id:'task-b',projectId:'project-a',sourceConversationId:'chat-b',agentId:'agent-b'},
    {id:'wrong-agent',projectId:'project-a',sourceConversationId:'chat-b',agentId:'agent-a'},
    {id:'wrong-project-task',projectId:'project-b',sourceConversationId:'chat-a',agentId:'agent-a'},
    {id:'direct-a',projectId:'project-a',sourceConversationId:'chat-a',roleId:'conversation-0'},
    {id:'other',projectId:'project-b',sourceConversationId:'chat-a',agentId:'other-agent'}
  ]
};
test('group members preserve disabled and missing roles',()=>{
  const actual=model(a,snapshot);
  assert.deepEqual(Array.from(actual.members,item=>item.id),['qa','disabled','deleted']);
  assert.equal(actual.members[1].role.enabled,false);
  assert.equal(actual.members[2].role,null);
});
test('run associations require both conversation and project identity',()=>{
  assert.deepEqual(Array.from(model(a,snapshot).runGroups,item=>item.run.id),['run-a']);
  assert.deepEqual(Array.from(model(b,snapshot).runGroups,item=>item.run.id),['run-b']);
  assert.equal(model({...a,projectId:null},snapshot).runGroups.length,0);
});
test('agent tasks require the exact run task and agent identity',()=>{
  const result=model(a,snapshot);
  assert.deepEqual(Array.from(result.runGroups[0].agents[0].tasks,item=>item.id),['task-a']);
  assert.deepEqual(Array.from(model(b,snapshot).runGroups[0].agents[0].tasks,item=>item.id),['task-b']);
});
test('direct conversation delegation is shown once and never mixed across chats',()=>{
  assert.deepEqual(Array.from(model(a,snapshot).delegated,item=>item.id),['direct-a']);
  assert.deepEqual(Array.from(model(b,snapshot).delegated,item=>item.id),['wrong-agent']);
});
test('old roleId-based tasks remain visible without guessing from a shared account',()=>{
  const data={...snapshot,tasks:[{id:'task-a',projectId:'project-a',roleId:'agent-a'},{id:'task-x',projectId:'project-a',profileId:'shared'}]};
  assert.deepEqual(Array.from(model(a,data).runGroups[0].agents[0].tasks,item=>item.id),['task-a']);
});
test('missing optional arrays are safe and do not invent members or agents',()=>{
  const result=model({id:'empty',kind:'single'},{});
  assert.equal(result.members.length,0);assert.equal(result.runGroups.length,0);assert.equal(result.delegated.length,0);
});
