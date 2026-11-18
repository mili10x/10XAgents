import {createHash} from 'node:crypto';
import path from 'node:path';
import {ActionError,allowedPath,validatePlan} from './orchestrator.mjs';
import {privatePath} from './worktrees.mjs';
const demand=(v,m)=>{if(!v)throw new ActionError(m,409);};
const text=(v,label,max)=>{demand(typeof v==='string'&&v.trim()&&v.length<=max,`Invalid ${label}`);return v.trim();};
const object=(v,fields,label)=>demand(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>fields.includes(k)),`Invalid ${label}`);
const hash=value=>createHash('sha256').update(value).digest('hex');

export function autonomousBrainSchema(profileIds){
  const agent={type:'object',additionalProperties:false,required:['id','name','role','description','profileId'],properties:{id:{type:'string'},name:{type:'string'},role:{type:'string'},description:{type:'string'},profileId:{type:'string',enum:profileIds}}};
  const output={anyOf:[{type:'object',additionalProperties:false,required:['kind','projectFile','executable'],properties:{kind:{type:'string',enum:['windows-portable']},projectFile:{type:'string'},executable:{type:'string'}}},{type:'object',additionalProperties:false,required:['kind','path'],properties:{kind:{type:'string',enum:['file']},path:{type:'string'}}}]};
  const task={type:'object',additionalProperties:false,required:['id','title','description','profileId','agentId','dependsOn','allowedPaths','acceptance','output'],properties:{id:{type:'string'},title:{type:'string'},description:{type:'string'},profileId:{type:'string',enum:profileIds},agentId:{type:'string'},dependsOn:{type:'array',items:{type:'string'}},allowedPaths:{type:'array',items:{type:'string'}},acceptance:{type:'array',items:{type:'string'}},output}};
  return {type:'object',additionalProperties:false,required:['reply','delegation'],properties:{reply:{type:'string'},delegation:{type:'object',additionalProperties:false,required:['goal','criteria','executionMode','agents','tasks'],properties:{goal:{type:'string'},criteria:{type:'string'},executionMode:{type:'string',enum:['variants','collaborative']},agents:{type:'array',items:agent},tasks:{type:'array',items:task}}}}};
}

export function validateAutonomousDocument(document,run,source){
  object(document,['reply','delegation'],'autonomous brain document');demand(typeof document.reply==='string'&&document.reply.trim(),'Invalid reply');const reply=document.reply,d=document.delegation;
  object(d,['goal','criteria','executionMode','agents','tasks'],'autonomous delegation');demand(['variants','collaborative'].includes(d.executionMode),'Unknown execution mode');
  const goal=text(d.goal,'goal',6000),criteria=text(d.criteria,'criteria',6000);
  demand(Array.isArray(d.agents)&&d.agents.length>=1,'Expected at least one named project agent');
  const agents=d.agents.map(a=>{object(a,['id','name','role','description','profileId'],'project agent');demand(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}$/.test(a.id||'')&&a.id.toLowerCase()!=='cos','Invalid or reserved agent id');demand(run.eligibleProfiles.includes(a.profileId),'Agent selects an unauthorized Developer account');return {id:a.id,name:text(a.name,'agent name',80),role:text(a.role,'agent role',80),description:text(a.description,'agent description',1000),profileId:a.profileId};});
  demand(new Set(agents.map(a=>a.id)).size===agents.length&&new Set(agents.map(a=>a.name.toLowerCase())).size===agents.length,'Agent ids and names must be unique');
  demand(Array.isArray(d.tasks)&&d.tasks.length>=1,'Expected at least one useful task');
  const tasks=d.tasks.map(t=>{object(t,['id','title','description','profileId','agentId','dependsOn','allowedPaths','acceptance','output'],'autonomous task');const agent=agents.find(a=>a.id===t.agentId);demand(agent&&agent.profileId===t.profileId,'Task agent/account mismatch');object(t.output,['kind','path','projectFile','executable'],'output declaration');let output;
    if(t.output.kind==='windows-portable'){const projectFile=allowedPath(t.output.projectFile);demand(projectFile.endsWith('.csproj')&&source.names.includes(projectFile),'Output must name an actual snapshotted C# project');demand(typeof t.output.executable==='string'&&/^[a-zA-Z0-9._-]{1,100}\.exe$/i.test(t.output.executable),'Output executable must be a basename');output={kind:'windows-portable',projectFile,executable:t.output.executable};}
    else{demand(t.output.kind==='file','Unsupported output kind');output={kind:'file',path:allowedPath(t.output.path)};}
    const {profileId,agentId,output:unused,...fields}=t;return {...fields,roleId:agent.id,profileId,agentId,output};});
  const validated=validatePlan({summary:goal.slice(0,3000),tasks:tasks.map(({profileId,agentId,output,...fields})=>fields)},agents);
  demand(new Set(tasks.map(t=>t.title.trim().toLowerCase())).size===tasks.length&&new Set(tasks.map(t=>t.description.trim().toLowerCase())).size===tasks.length,'Each variant needs a distinct feature title and scope');
  if(run.independentVariants){demand(d.executionMode==='variants','This goal requires separate variants, not a merged collaborative plan');demand(tasks.length===run.eligibleProfiles.length&&agents.length===run.eligibleProfiles.length,'This goal requires one variant per eligible Developer');for(const id of run.eligibleProfiles)demand(agents.filter(a=>a.profileId===id).length===1&&tasks.filter(t=>t.profileId===id).length===1,'Every eligible Developer needs exactly one independent version');}
  if(run.independentVariants&&source.names.includes('src-dotnet/TenXViewer.csproj'))demand(tasks.every(t=>t.output.kind==='windows-portable'),'Viewer version goal requires actual Windows variant builds, not report-only files');
  if(d.executionMode==='variants')demand(tasks.every(t=>t.dependsOn.length===0),'Variant snapshots must be independent; no dependency merging');
  for(const task of tasks)if(task.output.kind==='file')demand(task.allowedPaths.some(p=>task.output.path===p||task.output.path.startsWith(p+'/')),'Requested output path is outside task scope');
  return {reply,delegation:{goal,criteria,executionMode:d.executionMode,agents,tasks:validated.tasks.map((t,i)=>({...t,profileId:tasks[i].profileId,agentId:tasks[i].agentId,output:tasks[i].output}))}};
}

export async function boundedSourceContext(core,project,repoRun){
  const names=(await core.worktrees.git(project.path,['ls-tree','-r','-z','--name-only',repoRun.snapshotCommit])).split('\0').filter(Boolean).filter(n=>!privatePath(n));
  const priority=name=>/(?:\.csproj|\.sln)$|(?:App\.xaml\.cs|HistoryService\.cs|AppLogger\.cs|MainWindow\.xaml(?:\.cs)?|README\.md)$/i.test(name)?0:1;
  const selected=names.filter(n=>/\.(?:cs|xaml|csproj|sln|md|js|mjs|ts|tsx|jsx|py|php|html|css|go|rs|cpp|h)$/i.test(n)).sort((a,b)=>priority(a)-priority(b)||a.localeCompare(b));
  const files=[];let budget=48000;
  for(const name of selected.slice(0,24)){if(budget<=0)break;const content=await core.worktrees.git(project.path,['show',`${repoRun.snapshotCommit}:${name}`]);if(content.includes('\0'))continue;const bounded=content.slice(0,Math.min(7000,budget));budget-=bounded.length;files.push({path:name,sha256:hash(content),content:bounded,truncated:bounded.length<content.length});}
  demand(files.length,'No bounded readable source files found; planning cannot invent source context');
  return {sourceRoot:project.path,sourceHead:repoRun.baseCommit,snapshotCommit:repoRun.snapshotCommit,names:names.slice(0,600),files,omittedFileCount:Math.max(0,names.length-files.length),excluded:repoRun.excluded,contextDigest:hash(JSON.stringify(files)),readAt:new Date().toISOString()};
}
