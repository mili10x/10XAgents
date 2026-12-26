import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {gitExecutable} from './mind-changes.mjs';
const execute = promisify(execFile);
const digest = value => createHash('sha256').update(value).digest('hex');
const same = (a,b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const split = value => value.split('\0').filter(Boolean);
const stamp = () => new Date().toISOString();
function id(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(value)) throw new Error('Invalid run/assignment ID');
  return value;
}
export function privatePath(name) {
  return /(^|\/)(\.git|\.10xmind|\.10xunify|\.codex|\.aws|\.gemini|secrets?|credentials?)(\/|$)/i.test(name)
    || /(^|\/)(\.env(?:\..*)?|auth\.json|credentials?\.json|secrets?\.(?:json|ya?ml)|client_secret[^/]*\.json|service[-_]account[^/]*\.json|\.npmrc|\.pypirc|\.netrc|\.mcp\.json|.*\.(?:pem|key|p12|pfx)|id_rsa(?:\..*)?|id_ed25519(?:\..*)?)$/i.test(name);
}
function atomicJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value,null,2)+'\n', { flag:'wx' });
  fs.renameSync(tmp,file);
}
function json(file) { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,'utf8')) : null; }

export class WorktreeManager {
  constructor({ root = process.env.TENX_AGENT_WORKTREES_ROOT || 'C:\\Codex\\agent-worktrees', beforeSnapshotVerify } = {}) {
    if (!path.isAbsolute(root)) throw new Error('Worktree root must be absolute');
    this.root = path.resolve(root); this.state = path.join(this.root,'.state');
    this.beforeSnapshotVerify = beforeSnapshotVerify;
    fs.mkdirSync(path.join(this.state,'empty-hooks'),{recursive:true});
  }
  async git(cwd, args, extra = {}) {
    try {
      const result = await execute(gitExecutable, ['-c','core.fsmonitor=false','-c','core.autocrlf=false','-c',`safe.directory=${path.resolve(cwd).replaceAll('\\','/')}`,'-c',`core.hooksPath=${path.join(this.state,'empty-hooks')}`,'-C',cwd,...args], {
        windowsHide:true, maxBuffer:32*1024*1024, timeout:60000, ...extra,
        env:{...process.env,...extra.env},
      });
      return result.stdout;
    } catch(e) { throw new Error(`Git ${args[0]} failed: ${String(e.stderr || e.message).slice(0,1200)}`); }
  }
  async identity(projectPath) {
    if (!path.isAbsolute(projectPath || '')) throw new Error('Exact absolute project path is required');
    const resolved = fs.realpathSync(projectPath);
    if (!fs.statSync(resolved).isDirectory()) throw new Error('Project must be a directory');
    let root;
    try { root = (await this.git(resolved,['rev-parse','--show-toplevel'])).trim(); } catch { return null; }
    root = fs.realpathSync(root);
    const common = fs.realpathSync((await this.git(root,['rev-parse','--path-format=absolute','--git-common-dir'])).trim());
    const head = (await this.git(root,['rev-parse','--verify','HEAD'])).trim();
    const slug = path.basename(root).replace(/[^a-zA-Z0-9_-]/g,'-').replace(/^-+|-+$/g,'').slice(0,24) || 'project';
    return { sourceRoot:root,commonGitDir:common,baseCommit:head,repoId:`${slug}-${digest(common.toLowerCase()).slice(0,12)}` };
  }
  async locked(key, fn) {
    const file = path.join(this.state,'locks',`${digest(key)}.lock`);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    let handle;
    try { handle=fs.openSync(file,'wx'); } catch { throw new Error(`Operation already reserved; inspect lock without reclaiming it: ${file}`); }
    fs.writeFileSync(handle,JSON.stringify({pid:process.pid,at:stamp(),key}));
    try { return await fn(); } finally { fs.closeSync(handle); fs.unlinkSync(file); }
  }
  runFile(runId) { return path.join(this.state,'runs',`${id(runId)}.json`); }
  assignmentFile(assignmentId) { return path.join(this.state,'assignments',`${id(assignmentId)}.json`); }
  threadFile(owner,threadId) { return path.join(this.state,'threads',`${digest(`${owner}:${threadId}`)}.json`); }
  async indexContentHash(root) { return digest(await this.git(root,['ls-files','-z','--stage','-v'])); }
  async capture(root) {
    // HEAD names are needed too: a staged deletion is absent from the real index.
    const names = [...new Set([...split(await this.git(root,['ls-tree','-rz','--name-only','HEAD'])),...split(await this.git(root,['ls-files','-z','--cached','--others','--exclude-standard']))])].sort();
    const entries = names.map(name => {
      if (privatePath(name)) return {name,excluded:true};
      const file=path.resolve(root,name);
      if (!file.startsWith(root+path.sep)) throw new Error('Source path escaped project');
      try {
        const stat=fs.lstatSync(file);
        if(stat.isSymbolicLink()) return {name,hash:digest(fs.readlinkSync(file)),kind:'symlink'};
        if(!stat.isFile()) throw new Error(`Submodules/directories need explicit handling: ${name}`);
        return {name,hash:digest(fs.readFileSync(file)),kind:'file'};
      } catch(e) { if(e.code==='ENOENT')return {name,deleted:true}; throw e; }
    });
    const ignored=split(await this.git(root,['ls-files','-z','--others','--ignored','--exclude-standard','--directory']));
    const indexPath=(await this.git(root,['rev-parse','--path-format=absolute','--git-path','index'])).trim();
    return { head:(await this.git(root,['rev-parse','HEAD'])).trim(),entries,ignored,indexHash:fs.existsSync(indexPath)?digest(fs.readFileSync(indexPath)):null };
  }
  async prepareRun({ projectPath, runId=randomUUID() }) {
    id(runId);
    const repo=await this.identity(projectPath);
    if(!repo)throw new Error('Project is not a Git repository; no repository was initialized');
    return this.locked(`run:${runId}`,async()=>{
      const previous=json(this.runFile(runId));
      if(previous){if(!same(previous.sourceRoot,repo.sourceRoot)||!same(previous.commonGitDir,repo.commonGitDir))throw new Error('Run belongs to another source checkout');return previous;}
      if((await this.git(repo.sourceRoot,['ls-files','--unmerged','-z'])).length)throw new Error('Unresolved merge conflicts cannot become a baseline');
      for(const marker of ['MERGE_HEAD','CHERRY_PICK_HEAD','REBASE_HEAD','rebase-merge','rebase-apply']){
        const markerPath=(await this.git(repo.sourceRoot,['rev-parse','--path-format=absolute','--git-path',marker])).trim();
        if(fs.existsSync(markerPath))throw new Error('Finish the existing integration/rebase before preparing another baseline');
      }
      const before=await this.capture(repo.sourceRoot);
      const sourceIndexContentHash=await this.indexContentHash(repo.sourceRoot);
      const index=path.join(this.state,'tmp',`${runId}.index`);
      fs.mkdirSync(path.dirname(index),{recursive:true});
      const env={GIT_INDEX_FILE:index,GIT_AUTHOR_NAME:'10X Worktree Snapshot',GIT_AUTHOR_EMAIL:'snapshot@localhost',GIT_COMMITTER_NAME:'10X Worktree Snapshot',GIT_COMMITTER_EMAIL:'snapshot@localhost'};
      try {
        await this.git(repo.sourceRoot,['read-tree',before.head],{env});
        const allowed=before.entries.filter(e=>!e.excluded&&!e.deleted).map(e=>e.name);
        const excluded=before.entries.filter(e=>e.excluded).map(e=>e.name);
        const removed=before.entries.filter(e=>e.excluded||e.deleted).map(e=>e.name);
        for(let i=0;i<removed.length;i+=60)await this.git(repo.sourceRoot,['update-index','--force-remove','--',...removed.slice(i,i+60)],{env});
        // Argument batches avoid Windows command length limits and preserve literal paths.
        for(let i=0;i<allowed.length;i+=60)await this.git(repo.sourceRoot,['add','-A','--',...allowed.slice(i,i+60)],{env});
        const tree=(await this.git(repo.sourceRoot,['write-tree'],{env})).trim();
        if(this.beforeSnapshotVerify)await this.beforeSnapshotVerify();
        const after=await this.capture(repo.sourceRoot);
        if(JSON.stringify(before)!==JSON.stringify(after))throw new Error('Source changed during snapshot; dispatch stopped');
        if(await this.indexContentHash(repo.sourceRoot)!==sourceIndexContentHash)throw new Error('Source staging changed during snapshot; dispatch stopped');
        const snapshotCommit=(await this.git(repo.sourceRoot,['commit-tree',tree,'-p',before.head,'-m',`Private worktree baseline ${runId}`],{env})).trim();
        const snapshotRef=`refs/10x-worktrees/runs/${runId}`;
        await this.git(repo.sourceRoot,['update-ref',snapshotRef,snapshotCommit,'0'.repeat(before.head.length)]);
        const run={version:1,...repo,runId,snapshotCommit,snapshotRef,createdAt:stamp(),excluded:[...new Set([...excluded,...before.ignored])],sourceFingerprint:digest(JSON.stringify(before)),sourceIndexHash:before.indexHash,sourceIndexContentHash,sourceContentFingerprint:digest(JSON.stringify({...before,indexHash:sourceIndexContentHash}))};
        atomicJson(this.runFile(runId),run);return run;
      } finally {if(fs.existsSync(index))fs.unlinkSync(index);}
    });
  }
  async prepareAssignment({ projectPath, runId, assignmentId=randomUUID(), owner='local', taskMode='isolated-write', threadId }) {
    id(assignmentId);
    if(taskMode && !['isolated-write','read-only'].includes(taskMode))throw new Error('Unsupported taskMode');
    const input=fs.realpathSync(projectPath);
    const binding=threadId?json(this.threadFile(owner,threadId)):null;
    if(binding){
      const assigned=json(this.assignmentFile(binding.assignmentId));
      if(!assigned||assigned.owner!==owner||(!same(input,assigned.sourceRoot)&&!same(input,assigned.worktreePath)))throw new Error('Thread belongs to another worktree/project');
      if(runId&&runId!==assigned.runId)throw new Error('Cannot move a running thread to another baseline');
      return {...await this.verifyAssignment(assigned.assignmentId),taskMode:taskMode||assigned.taskMode};
    }
    const repo=await this.identity(input);
    if(taskMode==='read-only')return {taskMode:'read-only',sourceRoot:repo?.sourceRoot||input,worktreePath:input,workspaceVerified:false};
    if(!repo)throw new Error('Coding isolation needs an existing Git repository');
    if(threadId)throw new Error('Existing thread has no verified worktree ownership; create an independent conversation');
    // Never snapshot an owned worker again just because a caller passed its path.
    const assignments=path.join(this.state,'assignments');
    if(fs.existsSync(assignments))for(const file of fs.readdirSync(assignments).filter(f=>f.endsWith('.json'))){
      const a=json(path.join(assignments,file));
      if(same(a.worktreePath,input)){
        const phase=runId?json(this.runFile(runId)):null;
        if(a.owner!=='coordinator'||!phase||!same(phase.sourceRoot,input))throw new Error('Owned worker path needs its exact thread binding; a reviewed integration needs an explicitly prepared new run');
      }
    }
    const run=await this.prepareRun({projectPath:repo.sourceRoot,runId:runId||assignmentId});
    return this.locked(`assignment:${assignmentId}`,async()=>{
      const previous=json(this.assignmentFile(assignmentId));
      if(previous){if(previous.owner!==owner||previous.runId!==run.runId||!same(previous.sourceRoot,run.sourceRoot))throw new Error('Assignment ID already has another owner/baseline');return this.verifyAssignment(assignmentId);}
      const branch=`codex/awt-${run.runId}-${assignmentId}`;
      const worktreePath=path.join(this.root,run.repoId,run.runId,assignmentId);
      if(fs.existsSync(worktreePath))throw new Error('Unowned worktree path already exists');
      const assignment={...run,assignmentId,owner,branch,worktreePath,taskMode:'isolated-write',workspaceVerified:false,status:'allocating',createdAt:stamp()};
      atomicJson(this.assignmentFile(assignmentId),assignment);
      try {
        fs.mkdirSync(path.dirname(worktreePath),{recursive:true});
        await this.git(run.sourceRoot,['worktree','add','-b',branch,worktreePath,run.snapshotCommit]);
        assignment.status='prepared';atomicJson(this.assignmentFile(assignmentId),assignment);
        return this.verifyAssignment(assignmentId);
      } catch(e){assignment.status='failed';assignment.error=e.message;atomicJson(this.assignmentFile(assignmentId),assignment);throw e;}
    });
  }
  async verifyAssignment(assignmentId) {
    const a=json(this.assignmentFile(assignmentId));if(!a)throw new Error('Unknown assignment');
    if(a.status!=='prepared')throw new Error(`Assignment ${a.status}; inspect retained state before recovery`);
    const repo=await this.identity(a.worktreePath);
    if(!repo||!same(repo.sourceRoot,a.worktreePath)||!same(repo.commonGitDir,a.commonGitDir))throw new Error('Worktree identity mismatch');
    const branch=(await this.git(a.worktreePath,['symbolic-ref','--short','HEAD'])).trim();
    if(branch!==a.branch)throw new Error('Worktree branch mismatch');
    await this.git(a.worktreePath,['merge-base','--is-ancestor',a.snapshotCommit,repo.baseCommit]);
    return {...a,currentCommit:repo.baseCommit};
  }
  bindThread(assignment,threadId) {
    if(!assignment?.assignmentId)return;
    const file=this.threadFile(assignment.owner,threadId),existing=json(file);
    if(existing&&existing.assignmentId!==assignment.assignmentId)throw new Error('Thread already belongs to another assignment');
    atomicJson(file,{owner:assignment.owner,threadId,assignmentId:assignment.assignmentId,at:stamp()});
  }
  async verifyNative(assignment,metadata) {
    const uris=[...(metadata?.workspaceUris||[]),...(metadata?.workspaces||[]).map(w=>w.uri)].filter(Boolean);
    const roots=[...new Set(uris.map(uri=>{try{return fs.realpathSync(fileURLToPath(uri));}catch{throw new Error('Native Workspace URI could not be verified');}}))];
    if(roots.length!==1||!same(roots[0],assignment.worktreePath))throw new Error('Native Workspace does not match the assigned worktree; no task sent');
    if(assignment.assignmentId){const stored=await this.verifyAssignment(assignment.assignmentId);stored.workspaceVerified=true;atomicJson(this.assignmentFile(stored.assignmentId),stored);}
    return {...assignment,workspaceVerified:true};
  }
  async markVerified(assignment) {
    if(!assignment?.assignmentId)return assignment;
    const actual=await this.verifyAssignment(assignment.assignmentId);
    actual.workspaceVerified=true;atomicJson(this.assignmentFile(actual.assignmentId),actual);return {...actual,taskMode:assignment.taskMode};
  }
  contract(assignment,message) {
    if(!assignment)return message;
    return `EXECUTION CONTRACT\nExecution root: ${JSON.stringify(assignment.worktreePath)}\n${assignment.snapshotCommit?`Frozen baseline: ${assignment.snapshotCommit}\nOwned branch: ${assignment.branch}\n`:''}Mode: ${assignment.taskMode}\nBefore editing, verify pwd, git top-level, branch and baseline ancestry. Historical absolute project paths are reference context only; write only in the execution root. ${assignment.taskMode==='read-only'?'Do not edit files or commit.':'Keep checkpoints on your owned branch only.'} Do not reset/clean/rebase another checkout, merge to the primary checkout, push, deploy, or delete worktrees. Report changed files relative to the frozen baseline, actual checks and blockers. Preserve the parent task budget. Missing ignored credentials/configuration are blockers, not permission to copy private files.\n\nUSER TASK:\n${message}`;
  }
  async report(assignmentId) {
    const a=await this.verifyAssignment(assignmentId);
    const changes=await this.git(a.worktreePath,['diff','--name-status',a.snapshotCommit]);
    const untracked=split(await this.git(a.worktreePath,['ls-files','-z','--others','--exclude-standard'])).filter(n=>!privatePath(n));
    return {assignmentId,runId:a.runId,worktreePath:a.worktreePath,branch:a.branch,snapshotCommit:a.snapshotCommit,currentCommit:a.currentCommit,workspaceVerified:a.workspaceVerified,changes:changes.trim(),untracked,successVerified:false};
  }
  async checkpoint(assignmentId,message='Agent worktree checkpoint') {
    const a=await this.verifyAssignment(assignmentId),capture=await this.capture(a.worktreePath);
    const allowed=capture.entries.filter(e=>!e.excluded&&!e.deleted).map(e=>e.name);
    const removed=capture.entries.filter(e=>!e.excluded&&e.deleted).map(e=>e.name);
    for(let i=0;i<removed.length;i+=60)await this.git(a.worktreePath,['update-index','--force-remove','--',...removed.slice(i,i+60)]);
    for(let i=0;i<allowed.length;i+=60)await this.git(a.worktreePath,['add','-A','--',...allowed.slice(i,i+60)]);
    await this.git(a.worktreePath,['commit','-m',message],{env:{GIT_AUTHOR_NAME:'10X Agent',GIT_AUTHOR_EMAIL:'agent@localhost',GIT_COMMITTER_NAME:'10X Agent',GIT_COMMITTER_EMAIL:'agent@localhost'}});
    return this.report(assignmentId);
  }
  async integration({runId,assignmentIds}) {
    const run=json(this.runFile(runId));if(!run)throw new Error('Unknown run');
    const workers=[];
    for(const assignmentId of assignmentIds){const a=await this.verifyAssignment(assignmentId);if(a.runId!==runId)throw new Error('Different baselines cannot be combined');if((await this.git(a.worktreePath,['status','--porcelain'])).trim())throw new Error('Commit/checkpoint worker changes before integration');workers.push(a);}
    const assignment=await this.prepareAssignment({projectPath:run.sourceRoot,runId,assignmentId:`integration-${randomUUID()}`,owner:'coordinator'});
    for(const worker of workers){try{await this.git(assignment.worktreePath,['merge','--no-edit',worker.branch],{env:{GIT_AUTHOR_NAME:'10X Integration',GIT_AUTHOR_EMAIL:'integration@localhost',GIT_COMMITTER_NAME:'10X Integration',GIT_COMMITTER_EMAIL:'integration@localhost'}});}catch(e){return {...await this.report(assignment.assignmentId),conflict:true,error:e.message};}}
    return {...await this.report(assignment.assignmentId),conflict:false,needsAcceptanceChecks:true};
  }
}

export function verifyHandoffManifest(manifest, baseDir) {
  if (!manifest || !Array.isArray(manifest.files) || !manifest.files.length) {
    return { ok: false, verifiedCount: 0, issues: [{ type: 'invalid_manifest', message: 'Manifest must include a non-empty files array.' }] };
  }
  const realBase = fs.realpathSync(path.resolve(baseDir));
  const prefix = realBase.toLowerCase().endsWith(path.sep) ? realBase.toLowerCase() : realBase.toLowerCase() + path.sep;
  const issues = [];
  let verifiedCount = 0;
  for (const entry of manifest.files) {
    const rel = String(entry?.path || '').replaceAll('\\', '/');
    if (!rel || path.isAbsolute(rel) || rel.split('/').some(seg => !seg || seg === '.' || seg === '..')) {
      issues.push({ type: 'invalid_path', path: rel, message: 'Manifest entry path escaped base directory or is invalid.' });
      continue;
    }
    const target = path.resolve(realBase, rel);
    if (!target.toLowerCase().startsWith(prefix)) {
      issues.push({ type: 'path_escape', path: rel, message: 'Resolved path escapes base directory.' });
      continue;
    }
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      issues.push({ type: 'missing_file', path: rel, message: 'Manifest file is missing.' });
      continue;
    }
    const realTarget = fs.realpathSync(target);
    if (!realTarget.toLowerCase().startsWith(prefix)) {
      issues.push({ type: 'symlink_escape', path: rel, message: 'Symlink escapes base directory.' });
      continue;
    }
    const bytes = fs.readFileSync(realTarget);
    if (Number.isInteger(entry.bytes) && bytes.length !== entry.bytes) {
      issues.push({ type: 'size_mismatch', path: rel, expected: entry.bytes, actual: bytes.length });
      continue;
    }
    const actualSha = digest(bytes);
    if (typeof entry.sha256 === 'string' && actualSha !== entry.sha256.toLowerCase()) {
      issues.push({ type: 'hash_mismatch', path: rel, expected: entry.sha256.toLowerCase(), actual: actualSha });
      continue;
    }
    verifiedCount++;
  }
  return { ok: issues.length === 0, verifiedCount, issues };
}

async function cli() {
  const [command,...args]=process.argv.slice(2),get=key=>{const i=args.indexOf(`--${key}`);return i<0?undefined:args[i+1];};
  const manager=new WorktreeManager({root:get('root')||process.env.TENX_AGENT_WORKTREES_ROOT||'C:\\Codex\\agent-worktrees'});
  let result;
  if(command==='prepare-run')result=await manager.prepareRun({projectPath:get('project'),runId:get('run')});
  else if(command==='prepare-agent')result=await manager.prepareAssignment({projectPath:get('project'),runId:get('run'),assignmentId:get('assignment'),owner:get('owner'),taskMode:'isolated-write'});
  else if(command==='verify')result=await manager.verifyAssignment(get('assignment'));
  else if(command==='report')result=await manager.report(get('assignment'));
  else if(command==='checkpoint')result=await manager.checkpoint(get('assignment'),get('message'));
  else if(command==='integration')result=await manager.integration({runId:get('run'),assignmentIds:(get('assignments')||'').split(',').filter(Boolean)});
  else throw new Error('Commands: prepare-run, prepare-agent, verify, report, checkpoint, integration');
  process.stdout.write(JSON.stringify(result,null,2)+'\n');
}
// The module is also bundled into server.mjs; import.meta then names that bundle.
if(process.argv[1]&&path.basename(process.argv[1])==='worktrees.mjs'&&same(fileURLToPath(import.meta.url),process.argv[1]))cli().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1;});
