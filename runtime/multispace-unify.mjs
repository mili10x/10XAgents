#!/usr/bin/env node
import fs from 'node:fs';
import { WorktreeManager } from './worktrees.mjs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID, createHash } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';
import readline from 'node:readline';

const execFileAsync = promisify(execFile);
let resolvedCodexCliBinary;

const PRIVATE_DATA_ROOT = process.env.TENX_AGENTS_DATA_ROOT || path.join(process.env.LOCALAPPDATA || os.homedir(), '10XAgents');
const STORAGE_ROOT = path.join(PRIVATE_DATA_ROOT, 'accounts');
const PROFILES_JSON = path.join(STORAGE_ROOT, 'profiles.json');
const PROFILES_DIR = path.join(STORAGE_ROOT, 'profiles');
const STATE_DB_PATH = path.join(process.env.TENX_AGENTS_DATA_ROOT || path.join(process.env.LOCALAPPDATA || os.homedir(), '10XAgents'), 'dispatch.db');
const DEFAULT_PROJECT = path.join(PRIVATE_DATA_ROOT, 'workspaces');
// Actual ACC 2 boot was 34.0719117s; the former 30s startup budget cut it off.
export const AGY_READINESS_TIMEOUT_MS = 60_000;
const LEGACY_COLD_SOURCE_SHA256 = 'f47eccf3163a90402165544e59e7f4ca462e4bcb9eb283454862bf2762fda6ae';
const decodeJson = (value, fallback = null) => { try { return JSON.parse(value) ?? fallback; } catch { return fallback; } };

function ensureDb(dbPath = STATE_DB_PATH) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS worktree_requests(task_id TEXT PRIMARY KEY, signature TEXT NOT NULL, isolation TEXT);
    CREATE TABLE IF NOT EXISTS unify_events(event_id TEXT PRIMARY KEY, task_id TEXT NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL, message TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS unify_tasks (
      task_id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL,
      app_kind TEXT NOT NULL,
      thread_id TEXT,
      project_path TEXT NOT NULL,
      title TEXT,
      prompt TEXT NOT NULL,
      status TEXT NOT NULL,
      response_text TEXT,
      error_text TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  if (!db.prepare('PRAGMA table_info(unify_tasks)').all().some(c=>c.name==='final_response_text')) db.exec('ALTER TABLE unify_tasks ADD COLUMN final_response_text TEXT');
  for(const [name,type] of [['request_observed','INTEGER NOT NULL DEFAULT 0'],['native_turn_id','TEXT'],['native_marker_step','INTEGER']])if(!db.prepare('PRAGMA table_info(unify_tasks)').all().some(c=>c.name===name))db.exec(`ALTER TABLE unify_tasks ADD COLUMN ${name} ${type}`);
  for(const name of ['dispatch_stage','message_send_started_at','failure_kind','recovery_json','terminal_json'])if(!db.prepare('PRAGMA table_info(unify_tasks)').all().some(c=>c.name===name))db.exec(`ALTER TABLE unify_tasks ADD COLUMN ${name} TEXT`);
  return db;
}

function loadProfiles(root = STORAGE_ROOT) {
  const file = path.join(root, 'profiles.json');
  if (!fs.existsSync(file)) return [];
  const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  return JSON.parse(raw);
}

function resolveAntigravityLsBinary() {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const candidates = [
    path.join(localAppData, 'Programs', 'Antigravity', 'resources', 'bin', 'language_server.exe'),
    path.join(localAppData, 'Programs', 'Antigravity', 'resources', 'app', 'extensions', 'antigravity', 'bin', 'language_server_windows_x64.exe'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error('فایل اجرایی موتور Antigravity (language_server) یافت نشد.');
}

export function resolveCodexCliBinary() {
  const exists=file=>{try{return fs.statSync(file).isFile();}catch{return false;}};
  if(process.env.TENX_CODEX_BINARY){if(exists(process.env.TENX_CODEX_BINARY))return process.env.TENX_CODEX_BINARY;throw new Error('TENX_CODEX_BINARY is unavailable');}
  if(resolvedCodexCliBinary&&exists(resolvedCodexCliBinary))return resolvedCodexCliBinary;
  const candidates=[];
  const add=file=>{if(file&&!candidates.some(item=>path.resolve(item).toLowerCase()===path.resolve(file).toLowerCase()))candidates.push(file);};
  const localAppData=process.env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local');
  const desktopBin=path.join(localAppData,'OpenAI','Codex','bin');
  add(path.join(desktopBin,'codex.exe'));
  try{for(const entry of fs.readdirSync(desktopBin,{withFileTypes:true}))if(entry.isDirectory())add(path.join(desktopBin,entry.name,'codex.exe'));}catch{}
  add(path.join(localAppData,'Programs','OpenAI','Codex','bin','codex.exe'));
  for(const dir of (process.env.PATH||'').split(path.delimiter)){
    const candidate=path.join(dir,process.platform==='win32'?'codex.exe':'codex');
    add(candidate);
  }
  const npmRoot=path.join(process.env.APPDATA||path.join(os.homedir(),'AppData','Roaming'),'npm','node_modules','@openai');
  for(const candidate of [path.join(npmRoot,'codex-win32-x64','vendor','x86_64-pc-windows-msvc','codex','codex.exe'),path.join(npmRoot,'codex','node_modules','@openai','codex-win32-x64','vendor','x86_64-pc-windows-msvc','codex','codex.exe'),path.join(npmRoot,'codex','vendor','x86_64-pc-windows-msvc','codex','codex.exe')])add(candidate);
  const winApps = 'C:\\Program Files\\WindowsApps';
  try {
    if (fs.existsSync(winApps)) {
      const dirs = fs.readdirSync(winApps).filter(d => d.startsWith('OpenAI.Codex_')).sort().reverse();
      for (const d of dirs) {
        const candidate = path.join(winApps, d, 'app', 'resources', 'codex.exe');
        add(candidate);
      }
    }
  } catch {}
  const known = 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1007.2314.0_x64__2p2nqsd0c76g0\\app\\resources\\codex.exe';
  add(known);
  const installed=candidates.filter(exists).map((file,index)=>{
    try {
      const output=execFileSync(file,['--version'],{windowsHide:true,encoding:'utf8',timeout:5000,stdio:['ignore','pipe','ignore']});
      const match=/codex-cli\s+(\d+)\.(\d+)\.(\d+)(?:-([^\s]+))?/i.exec(output);
      return {file,index,version:match?[Number(match[1]),Number(match[2]),Number(match[3]),match[4]||'']:null};
    } catch { return {file,index,version:null}; }
  });
  const compare=(left,right)=>{
    for(let i=0;i<3;i++)if(left[i]!==right[i])return left[i]-right[i];
    if(left[3]===right[3])return 0;
    if(!left[3])return 1;
    if(!right[3])return -1;
    return left[3].localeCompare(right[3],undefined,{numeric:true,sensitivity:'base'});
  };
  installed.sort((a,b)=>a.version&&b.version?compare(b.version,a.version):a.version?-1:b.version?1:a.index-b.index);
  resolvedCodexCliBinary=installed[0]?.file||'codex.exe';
  return resolvedCodexCliBinary;
}

function checkHttpHealth(port, timeoutMs = 800) {
  return new Promise(resolve => {
    const req = http.get({ hostname: '127.0.0.1', port: Number(port), path: '/healthz', timeout: timeoutMs }, res => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

function decodeJwtEmail(idToken) {
  try {
    const parts = idToken.split('.');
    if (parts.length < 2) return '';
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return payload.email || payload.name || '';
  } catch {
    return '';
  }
}

export class MultiSpaceUnifyEngine {
  constructor({stateDbPath = STATE_DB_PATH, storageRoot = STORAGE_ROOT, worktrees = new WorktreeManager(), spawnProcess = spawn, stopProcess, readinessTimeoutMs = AGY_READINESS_TIMEOUT_MS } = {}) {
    this.worktrees = worktrees;
    this.storageRoot = storageRoot;
    this.runtimeRoot = path.dirname(stateDbPath);
    this.spawnProcess = spawnProcess;
    this.readinessTimeoutMs=readinessTimeoutMs;
    this.children = new Map();
    this.daemons = new Set();
    this.pendingDaemons = new Map();
    this.endpointPromises = new Map();
    this.appServerConnections = new Set();
    this.cancelled = new Set();
    this.stopProcess = stopProcess || (async child => {
      if (process.platform === 'win32') await execFileAsync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {windowsHide:true, timeout:5000});
      else child.kill('SIGTERM');
    });
    this.db = ensureDb(stateDbPath);
  }

  getProfile(profileId) {
    const profiles = loadProfiles(this.storageRoot);
    const found = profiles.find(p => p.id === profileId);
    if (!found) {
      throw new Error(`پروفایل «${profileId}» در 10XAgents یافت نشد. بخش حساب‌ها را بررسی کنید.`);
    }
    return found;
  }

  getProfilePaths(profile) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(profile.id)) throw new Error('Invalid profile ID');
    const root = path.join(this.storageRoot, 'profiles', profile.id);
    const home = path.join(root, 'home');
    const appdata = path.join(root, 'appdata');
    return {
      root,
      home,
      appdata,
      codexHome: path.join(home, '.codex'),
      geminiDir: path.join(home, '.gemini'),
      agyDir: path.join(home, '.gemini', profile.appKind === 'antigravity-ide' ? 'antigravity-ide' : 'antigravity'),
      agyAppData: path.join(appdata, profile.appKind === 'antigravity-ide' ? 'Antigravity IDE' : 'Antigravity'),
      endpointFile: path.join(this.runtimeRoot, 'endpoints', profile.id + '.json')
    };
  }

  inspectProfileAuth(profile) {
    const paths = this.getProfilePaths(profile);
    if (profile.appKind === 'codex') {
      const authPath = path.join(paths.codexHome, 'auth.json');
      if (!fs.existsSync(authPath)) return { loggedIn: false, email: '' };
      try {
        const obj = JSON.parse(fs.readFileSync(authPath, 'utf8').replace(/^\uFEFF/, ''));
        const email = obj?.tokens?.id_token ? decodeJwtEmail(obj.tokens.id_token) : (obj.OPENAI_API_KEY ? 'API_KEY' : 'ChatGPT Account');
        return { loggedIn: true, email };
      } catch {
        return { loggedIn: false, email: '' };
      }
    } else {
      let email = '';
      let loggedIn = false;
      const storagePath = path.join(paths.agyAppData, 'app_storage.json');
      if (fs.existsSync(storagePath)) {
        try {
          const obj = JSON.parse(fs.readFileSync(storagePath, 'utf8').replace(/^\uFEFF/, ''));
          if (obj['jetski.onboarding.lastLoginUsername']) {
            email = obj['jetski.onboarding.lastLoginUsername'];
            loggedIn = true;
          }
        } catch {}
      }
      const tokenPath = path.join(paths.geminiDir, 'jetski-standalone-oauth-token');
      if (fs.existsSync(tokenPath) && fs.statSync(tokenPath).size > 20) {
        loggedIn = true;
        if (!email) email = 'حساب گوگل متصل (توکن ایزوله)';
      }
      return { loggedIn, email };
    }
  }

  listAccounts() {
    const profiles = loadProfiles(this.storageRoot);
    return profiles.map(p => {
      const auth = this.inspectProfileAuth(p);
      return {
        profileId: p.id,
        name: p.name,
        appKind: p.appKind,
        loggedIn: auth.loggedIn,
        email: auth.email || 'بدون لاگین',
        defaultWorkspace: p.defaultWorkspace || DEFAULT_PROJECT,
        notes: p.notes || ''
      };
    });
  }

  /**
   * Discover or spawn an isolated Antigravity Language Server for the target profile
   */
  async ensureAntigravityEndpoint(profile) {
    if(this.endpointPromises.has(profile.id))return this.endpointPromises.get(profile.id);
    const pending=this._ensureAntigravityEndpoint(profile);
    this.endpointPromises.set(profile.id,pending);
    try{return await pending;}finally{this.endpointPromises.delete(profile.id);}
  }

  async _ensureAntigravityEndpoint(profile) {
    const paths = this.getProfilePaths(profile);
    fs.mkdirSync(path.dirname(paths.endpointFile), {recursive:true});

    // 1. Check cached endpoint file if still healthy
    if (fs.existsSync(paths.endpointFile)) {
      try {
        const cached = JSON.parse(fs.readFileSync(paths.endpointFile, 'utf8'));
        if (cached.accountRoot===paths.root && cached.httpPort && cached.csrfToken && await checkHttpHealth(cached.httpPort)) {
          return cached;
        }
      } catch {}
    }

    // 2. Check if GUI Antigravity is running for this profile by inspecting its language_server.log + WMI
    const guiLog = path.join(paths.agyAppData, 'logs', 'language_server.log');
    if (fs.existsSync(guiLog)) {
      try {
        const logText = fs.readFileSync(guiLog, 'utf8');
        const pidMatch = logText.match(/Starting language server process with pid (\d+)/);
        const httpMatch = logText.match(/listening on random port at (\d+) for HTTP\b/);
        if (pidMatch && httpMatch && await checkHttpHealth(httpMatch[1])) {
          const lsPid = pidMatch[1];
          const httpPort = Number(httpMatch[1]);
          const { stdout } = await execFileAsync('powershell.exe', [
            '-NoProfile', '-Command',
            `(Get-CimInstance Win32_Process -Filter "ProcessId = ${lsPid}").CommandLine`
          ], { windowsHide: true, timeout: 6000 });
          const tokenMatch = stdout.match(/--csrf_token\s+(\S+)/);
          // A copied log can name a still-running MultiSpace process. Bind the live command to this account root.
          if (tokenMatch && stdout.toLowerCase().includes(paths.home.toLowerCase())) {
            const ep = { pid: Number(lsPid), httpPort, csrfToken: tokenMatch[1], mode: 'gui_attached', accountRoot: paths.root };
            fs.writeFileSync(paths.endpointFile, JSON.stringify(ep, null, 2), 'utf8');
            return ep;
          }
        }
      } catch {}
    }

    // 3. Spawn a dedicated background standalone language_server daemon for this isolated profile
    let owned=this.pendingDaemons.get(profile.id);
    if(owned&&!this.daemons.has(owned.child)){this.pendingDaemons.delete(profile.id);owned=null;}
    if(!owned){
    const lsBinary = resolveAntigravityLsBinary();
    const csrfToken = `10x-ms-${profile.id}-${randomUUID()}`;
    const daemonLogDir = path.join(this.runtimeRoot, 'daemon-logs', profile.id);
    fs.mkdirSync(daemonLogDir, { recursive: true });
    const daemonLogFile = path.join(daemonLogDir, 'unify-daemon.log');
    const outFd = fs.openSync(daemonLogFile, 'w');

    const child = this.spawnProcess(lsBinary, [
      '--standalone',
      '--override_ide_name', 'antigravity',
      '--subclient_type', 'hub',
      '--override_ide_version', '2.22.0',
      '--override_user_agent_name', 'antigravity',
      '--https_server_port', '0',
      '--csrf_token', csrfToken,
      '--app_data_dir', 'antigravity',
      '--api_server_url', 'https://generativelanguage.googleapis.com',
      '--cloud_code_endpoint', 'https://daily-cloudcode-pa.googleapis.com'
    ], {
      detached: false,
      windowsHide: true,
      stdio: ['ignore', outFd, outFd],
      env: {
        ...process.env,
        USERPROFILE: paths.home,
        HOME: paths.home,
        SSH_CONNECTION: '127.0.0.1 12345 127.0.0.1 22'
      }
    });
    child.unref();
    this.daemons.add(child);
    child.once('close', () => this.daemons.delete(child));
    child.once('error', () => this.daemons.delete(child));
    try { fs.closeSync(outFd); } catch {}
    owned={child,csrfToken,daemonLogFile};
    this.pendingDaemons.set(profile.id,owned);
    }
    const {child,csrfToken,daemonLogFile}=owned;

    // Reuse our still-starting daemon; never launch another one after a timeout.
    const deadline = Date.now() + this.readinessTimeoutMs;
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 250));
      if(!this.daemons.has(child))throw new Error('Owned Antigravity daemon exited before readiness');
      if (fs.existsSync(daemonLogFile)) {
        const text = fs.readFileSync(daemonLogFile, 'utf8');
        const m = text.match(/listening on random port at (\d+) for HTTP\b/);
        if (m && await checkHttpHealth(m[1])) {
          const ep = { pid: child.pid, httpPort: Number(m[1]), csrfToken, mode: 'headless_daemon', accountRoot: paths.root };
          fs.writeFileSync(paths.endpointFile, JSON.stringify(ep, null, 2), 'utf8');
          // Wait briefly for auth/cache initialization
          await new Promise(r => setTimeout(r, 700));
          return ep;
        }
      }
    }

    const error=new Error(`موتور Antigravity برای پروفایل «${profile.name}» راه‌اندازی نشد.`);
    error.code='AGY_COLD_READINESS_TIMEOUT';
    throw error;
  }

  _stage(taskId,stage,{sendStarted=false}={}) {
    const at=new Date().toISOString();
    this.db.prepare('UPDATE unify_tasks SET dispatch_stage=?,message_send_started_at=CASE WHEN ? THEN ? ELSE message_send_started_at END,updated_at=? WHERE task_id=?').run(stage,sendStarted?1:0,at,at,taskId);
  }

  async getAgyConversationMetadata(profile,chatId) {
    const ep=await this.ensureAntigravityEndpoint(profile);
    const {stdout}=await execFileAsync(resolveAntigravityLsBinary(),['agentapi','get-conversation-metadata',chatId],{windowsHide:true,timeout:35000,maxBuffer:1024*1024,env:{...process.env,ANTIGRAVITY_LS_ADDRESS:'127.0.0.1:'+ep.httpPort,ANTIGRAVITY_CSRF_TOKEN:ep.csrfToken}});
    const metadata=JSON.parse(stdout.trim())?.response?.conversationMetadata?.metadata;
    if(!metadata)throw new Error('Native Antigravity workspace metadata unavailable');
    return metadata;
  }

  _nativeWorkspaceMatches(metadata,workDir) {
    const uris=[...(metadata?.workspaceUris||[]),...(metadata?.workspaces||[]).map(w=>w.workspaceFolderAbsoluteUri||w.uri)].filter(Boolean);
    try {
      const roots=[...new Set(uris.map(uri=>fs.realpathSync(fileURLToPath(uri)).toLowerCase()))];
      return roots.length===1&&roots[0]===fs.realpathSync(workDir).toLowerCase();
    } catch{return false;}
  }

  async recoverBeforeSend(taskId) {
    const row=this.db.prepare('SELECT * FROM unify_tasks WHERE task_id=?').get(taskId);
    if(!row)throw new Error(`Task ${taskId} not found`);
    const prior=decodeJson(row.recovery_json);
    if(prior)return {...this._formatTaskRow(row),recovery:prior};
    let reason='No positive cold-before-send proof',proof=null;
    const profile=this.getProfile(row.profile_id);
    const noSend=!row.thread_id&&!row.request_observed&&!row.message_send_started_at&&row.status==='blocked_before_send'&&['antigravity','antigravity-ide'].includes(row.app_kind);
    if(noSend&&row.dispatch_stage==='model-readiness-started'&&row.failure_kind==='AGY_COLD_READINESS_TIMEOUT'){
      proof={proofType:'durable pre-send cold-model-readiness failure',stage:row.dispatch_stage};
    } else if(noSend&&!row.dispatch_stage&&!row.failure_kind&&row.error_text===`موتور Antigravity برای پروفایل «${profile.name}» راه‌اندازی نشد.`){
      // This literal comes only from ensureEndpoint in the verified preceding code.
      // Its dispatch catch stored blocked_before_send only while messageStarted=false.
      // Marker absence by itself, and all legacy unknown rows, remain insufficient.
      proof={proofType:'source-derived legacy no-send inference',sourceSha256:LEGACY_COLD_SOURCE_SHA256,invariant:'exact ensureEndpoint cold literal; old catch blocked_before_send iff messageStarted=false'};
    }
    if(!proof)return {...this._formatTaskRow(row),recovery:{eligible:false,reason,attempts:0,corrected:false,diagnostics:[]}};
    const recovery={eligible:true,reason:'Proven cold model-readiness failure before thread/message creation',attempts:1,corrected:false,retryState:'reserved',diagnostics:[{at:new Date().toISOString(),...proof}],previousFailure:{status:row.status,error:row.error_text,stage:row.dispatch_stage,threadId:row.thread_id,at:row.updated_at}};
    // Reserve before the correction probe; a crash consumes the bounded attempt.
    const reserved=this.db.prepare('UPDATE unify_tasks SET recovery_json=? WHERE task_id=? AND recovery_json IS NULL').run(JSON.stringify(recovery),taskId);
    if(!reserved.changes)return this._formatTaskRow(this.db.prepare('SELECT * FROM unify_tasks WHERE task_id=?').get(taskId));
    this.db.prepare('INSERT INTO unify_events VALUES (?,?,?,?,?)').run(randomUUID(),taskId,new Date().toISOString(),'transport_recovery','Reserved one diagnosed cold-before-send recovery on the same request UUID');
    try {
      const data=await this.agyRpc(profile,'GetCascadeModelConfigData',{});
      if(!data.defaultOverrideModelConfig?.modelOrAlias)throw new Error('Actual model probe returned no default model; correction unproven');
      recovery.corrected=true;recovery.retryState='ready';
      recovery.diagnostics.push({at:new Date().toISOString(),method:'GetCascadeModelConfigData',success:true,proofType:'new actual model/readiness probe'});
    } catch(error){
      recovery.retryState='failed';recovery.reason='Cold readiness correction probe failed; retry consumed';
      recovery.diagnostics.push({at:new Date().toISOString(),method:'GetCascadeModelConfigData',success:false,error:error.message});
    }
    this.db.prepare('UPDATE unify_tasks SET recovery_json=? WHERE task_id=?').run(JSON.stringify(recovery),taskId);
    return this._formatTaskRow(this.db.prepare('SELECT * FROM unify_tasks WHERE task_id=?').get(taskId));
  }

  async agyRpc(profile, method, body) {
    const ep = await this.ensureAntigravityEndpoint(profile);
    const res = await fetch(`http://127.0.0.1:${ep.httpPort}/exa.language_server_pb.LanguageServerService/${method}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-codeium-csrf-token': ep.csrfToken,
        'connect-protocol-version': '1'
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000)
    });
    const data = await res.json();
    if (!res.ok || data.error || data.code) {
      throw new Error(data.message || data.error || `Antigravity RPC ${method} HTTP ${res.status}`);
    }
    return data;
  }

  async ensureAgyProject(profile, projectPath) {
    const paths = this.getProfilePaths(profile);
    const projectsDir = path.join(paths.geminiDir, 'config', 'projects');
    const resolved = path.resolve(projectPath);
    if (fs.existsSync(projectsDir)) {
      for (const name of fs.readdirSync(projectsDir).filter(n => n.endsWith('.json'))) {
        try {
          const proj = JSON.parse(fs.readFileSync(path.join(projectsDir, name), 'utf8'));
          const hit = proj.projectResources?.resources?.some(r => {
            const uri = r.gitFolder?.folderUri || r.folderUri || r.folder?.folderUri;
            return uri && path.resolve(fileURLToPath(uri)).toLowerCase() === resolved.toLowerCase();
          });
          if (hit && proj.id) return proj.id;
        } catch {}
      }
    }
    const projectId = randomUUID();
    const suffix = createHash('sha256').update(resolved.toLowerCase()).digest('hex').slice(0, 8);
    try {
      await this.agyRpc(profile, 'CreateProject', {
        project: {
          id: projectId,
          name: `${path.basename(resolved)} · ${suffix}`,
          projectResources: {
            resources: [{ gitFolder: { folderUri: pathToFileURL(resolved).href, allowWrite: true } }]
          }
        }
      });
    } catch(error) { throw new Error(`Exact Antigravity project registration failed: ${error.message}`); }
    return projectId;
  }

  /**
   * Send a task/message to an isolated profile (Codex or Antigravity)
   */
  async sendTask({ profileId, projectPath, message, threadId = null, title = null, waitForResponse = true, timeoutMs = 90_000, requestId, runId, taskMode = 'isolated-write' }) {
    if(typeof message!=='string'||!message.trim()||message.length>24000)throw new Error('A scoped task message is required (maximum 24000 characters)');
    const profile = this.getProfile(profileId);
    if (!this.inspectProfileAuth(profile).loggedIn) throw new Error('Selected profile is not authenticated');
    const sourceProjectPath = fs.realpathSync(projectPath || profile.defaultWorkspace || DEFAULT_PROJECT);
    const taskId = requestId || randomUUID();
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(taskId))throw new Error('requestId must be a UUID');
    const signature = JSON.stringify({profileId,projectPath:sourceProjectPath,message,threadId,title,runId:runId||null,taskMode:taskMode||null});
    const previous=this.db.prepare('SELECT * FROM worktree_requests WHERE task_id=?').get(taskId);
    if(previous){
      if(previous.signature!==signature)throw new Error('requestId already belongs to another task');
      const row=this.db.prepare('SELECT * FROM unify_tasks WHERE task_id=?').get(taskId),recovery=decodeJson(row.recovery_json);
      if(recovery?.corrected&&recovery.retryState==='ready'&&row.status==='blocked_before_send'&&!row.thread_id&&!row.request_observed&&!row.message_send_started_at){
        recovery.retryState='consumed';recovery.dispatchedAt=new Date().toISOString();
        const consumed=this.db.prepare("UPDATE unify_tasks SET recovery_json=?,status='running',dispatch_stage='recovery-dispatch-started',updated_at=? WHERE task_id=? AND recovery_json=?").run(JSON.stringify(recovery),recovery.dispatchedAt,taskId,row.recovery_json);
        if(consumed.changes){
          try {
            let isolation=decodeJson(previous.isolation);
            if(taskMode!=='read-only')isolation=await this.worktrees.verifyAssignment(taskId);
            if(!isolation||path.resolve(isolation.worktreePath).toLowerCase()!==path.resolve(row.project_path).toLowerCase())throw new Error('Recovery requires the same existing owned execution workspace');
            return await this._dispatchAntigravityTask({taskId,profile,workDir:row.project_path,message:this.worktrees.contract(isolation,message),threadId:null,title,waitForResponse,timeoutMs,isolation});
          } catch(error){
            const sent=this.db.prepare('SELECT message_send_started_at FROM unify_tasks WHERE task_id=?').get(taskId)?.message_send_started_at;
            this.db.prepare('UPDATE unify_tasks SET status=?,error_text=?,updated_at=? WHERE task_id=?').run(sent?'unknown_delivery':'blocked_before_send',error.message,new Date().toISOString(),taskId);
          }
        }
      }
      return {...await this.getTaskStatus(taskId),duplicate:true,canRetryAutomatically:false};
    }
    if(threadId){const active=this.db.prepare("SELECT task_id FROM unify_tasks WHERE thread_id=? AND status IN ('preparing','running','unknown_delivery')").get(threadId);if(active)throw new Error('Thread still has an unresolved task; inspect its exact receipt');}
    const now = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('INSERT INTO worktree_requests VALUES (?,?,NULL)').run(taskId,signature);
      this.db.prepare("INSERT INTO unify_tasks (task_id,profile_id,app_kind,thread_id,project_path,title,prompt,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,'preparing',?,?)").run(taskId,profile.id,profile.appKind,threadId,sourceProjectPath,title||message.slice(0,60),message,now,now);
      this.db.exec('COMMIT');
    } catch(error){this.db.exec('ROLLBACK');if(this.db.prepare('SELECT task_id FROM worktree_requests WHERE task_id=?').get(taskId))return this.sendTask({profileId,projectPath,message,threadId,title,waitForResponse,timeoutMs,requestId:taskId,runId,taskMode});throw error;}
    let isolation;
    try {
      this._stage(taskId,'assignment-started');
      isolation=await this.worktrees.prepareAssignment({projectPath:sourceProjectPath,runId,assignmentId:taskId,owner:profileId,taskMode,threadId});
      if (taskMode !== 'read-only' && (!isolation?.assignmentId || path.resolve(isolation.worktreePath).toLowerCase() === path.resolve(sourceProjectPath).toLowerCase())) throw new Error('Isolated write assignment required; source dispatch denied');
      const workDir=isolation?.worktreePath||sourceProjectPath;
      this.db.prepare('UPDATE worktree_requests SET isolation=? WHERE task_id=?').run(isolation?JSON.stringify(isolation):null,taskId);
      this.db.prepare("UPDATE unify_tasks SET project_path=?,status='running' WHERE task_id=?").run(workDir,taskId);
      const prompt=this.worktrees.contract(isolation,message);
      if(profile.appKind==='codex')return await this._dispatchCodexTask({taskId,profile,workDir,message:prompt,threadId,waitForResponse,timeoutMs,isolation,taskMode});
      return await this._dispatchAntigravityTask({taskId,profile,workDir,message:prompt,threadId,title,waitForResponse,timeoutMs,isolation});
    } catch(error) {
      const sent=this.db.prepare('SELECT message_send_started_at FROM unify_tasks WHERE task_id=?').get(taskId)?.message_send_started_at;
      this.db.prepare('UPDATE unify_tasks SET status=?,error_text=?,updated_at=? WHERE task_id=?').run(sent?'unknown_delivery':'blocked_before_send',error.message,new Date().toISOString(),taskId);
      return this.getTaskStatus(taskId);
    }
  }

  async _dispatchCodexTask({ taskId, profile, workDir, message, threadId, waitForResponse, timeoutMs, isolation, taskMode }) {
    const paths = this.getProfilePaths(profile);
    const codexExe = resolveCodexCliBinary();
    const mode=taskMode==='read-only'?'read-only':'workspace-write';
    // Managed permissions take precedence over the legacy sandbox flag in this CLI.
    // Put exec options on exec itself, including the matching restricted profile.
    const permissionProfile=mode==='read-only'?':read-only':':workspace';
    const args = ['exec','-C',workDir,'-c',`default_permissions="${permissionProfile}"`,...(mode==='workspace-write'?['--approve-for-me']:[]),'--json','--skip-git-repo-check','--ignore-user-config',...(threadId?['resume',threadId]:[]),`[10X-WORKTREE-REQUEST:${taskId}]\n${message}`];
    if(isolation?.assignmentId){isolation=await this.worktrees.markVerified(isolation);this.db.prepare('UPDATE worktree_requests SET isolation=? WHERE task_id=?').run(JSON.stringify(isolation),taskId);}

    const runPromise = new Promise((resolve) => {
      let resolvedThreadId = threadId || null;
      const assistantMessages = [];
      let errorText = null;

      const gitScopeCount=Number(process.env.GIT_CONFIG_COUNT||0);
      const gitScopeEnv={GIT_CONFIG_COUNT:String(gitScopeCount+2),[`GIT_CONFIG_KEY_${gitScopeCount}`]:"safe.directory",[`GIT_CONFIG_VALUE_${gitScopeCount}`]:path.resolve(workDir).replaceAll("\\","/"),[`GIT_CONFIG_KEY_${gitScopeCount+1}`]:"core.autocrlf",[`GIT_CONFIG_VALUE_${gitScopeCount+1}`]:"false"};
      this._stage(taskId,'message-send-started',{sendStarted:true});
      const child = this.spawnProcess(codexExe, args, {
        cwd: workDir,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          CODEX_HOME: paths.codexHome,
          ...gitScopeEnv
        }
      });
      this.children.set(taskId, child);

      const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
      rl.on('line', (line) => {
        if (!line.trim().startsWith('{')) return;
        try {
          const evt = JSON.parse(line);
          if (['item.started','item.completed'].includes(evt.type) && ['command_execution','file_change','mcp_tool_call','web_search','reasoning'].includes(evt.item?.type)) {
            const kind=evt.item.type;
            const summary=kind==='command_execution'?`Command ${evt.type==='item.started'?'started':'completed'}${Number.isInteger(evt.item.exit_code)?'; exit '+evt.item.exit_code:''}`:kind==='file_change'?`File changes reported (${Array.isArray(evt.item.changes)?evt.item.changes.length:'unspecified'} files)`:`${kind} ${evt.type==='item.started'?'started':'completed'}`;
            this.db.prepare('INSERT OR IGNORE INTO unify_events VALUES (?,?,?,?,?)').run(`${taskId}:${evt.item.id||randomUUID()}:${evt.type}`,taskId,new Date().toISOString(),kind,summary);
          }
          if (evt.type === 'thread.started' && evt.thread_id) {
            this.worktrees.bindThread(isolation,evt.thread_id);
            resolvedThreadId = evt.thread_id;
            this.db.prepare(`UPDATE unify_tasks SET thread_id = ?, updated_at = ? WHERE task_id = ?`)
              .run(resolvedThreadId, new Date().toISOString(), taskId);
          } else if (evt.type === 'item.completed' && evt.item?.type === 'agent_message' && evt.item?.text) {
            assistantMessages.push(evt.item.text);
            const combined = assistantMessages.join('\n\n');
            this.db.prepare(`UPDATE unify_tasks SET response_text = ?, final_response_text = ?, updated_at = ? WHERE task_id = ?`)
              .run(combined, evt.item.text, new Date().toISOString(), taskId);
          }
        } catch {}
      });

      let stderrBuf = '';
      child.stderr.on('data', d => { stderrBuf += d.toString(); });

      child.once('error', error => {
        this.children.delete(taskId);
        if(!this.db.isOpen){resolve({taskId,status:'unknown_delivery',error:error.message});return;}
        this.db.prepare("UPDATE unify_tasks SET status='failed',error_text=?,updated_at=? WHERE task_id=?").run(error.message,new Date().toISOString(),taskId);
        resolve(this.getTaskStatus(taskId));
      });
      child.on('close', (code) => {
        this.children.delete(taskId);
        // Closing a caller's connection must not crash a still-running worker.
        // Its native, correlated completion can be recovered by a new connection.
        if(!this.db.isOpen){resolve({taskId,status:'unknown_delivery'});return;}
        const finalResponse = assistantMessages.join('\n\n').trim();
        const status = this.cancelled.has(taskId) ? 'cancelled' : (code === 0 && finalResponse ? 'response_ready' : 'failed');
        if (status === 'failed') {
          errorText = stderrBuf.slice(-800) || `Codex exited with code ${code}`;
        }
        this.db.prepare(`
          UPDATE unify_tasks
          SET thread_id = COALESCE(?, thread_id), status = ?, response_text = ?, error_text = ?, updated_at = ?
          WHERE task_id = ?
        `).run(resolvedThreadId, status, finalResponse || null, errorText, new Date().toISOString(), taskId);

        resolve(this.getTaskStatus(taskId));
      });
    });

    if (!waitForResponse) {
      // Wait up to 1.5s just to capture thread.started if possible
      await Promise.race([runPromise, new Promise(r => setTimeout(r, 1500).unref())]);
      return this.getTaskStatus(taskId);
    }

    return await Promise.race([
      runPromise,
      new Promise(r => setTimeout(() => r(this.getTaskStatus(taskId)), timeoutMs).unref())
    ]);
  }

  async _dispatchAntigravityTask({ taskId, profile, workDir, message, threadId, title, waitForResponse, timeoutMs, isolation }) {
    let messageStarted=false;
    try {
      this._stage(taskId,'model-readiness-started');
      const modelData = await this.agyRpc(profile, 'GetCascadeModelConfigData', {});
      const defaultModel = modelData.defaultOverrideModelConfig?.modelOrAlias;
      if(!defaultModel)throw new Error('Actual Antigravity model configuration has no default model');
      this._stage(taskId,'model-readiness-confirmed');
      let activeChatId = threadId;

      const taggedPrompt = `[ANTIGRAVITY-CHATS:${taskId}]\nProject directory (use this exact folder): ${JSON.stringify(workDir)}\n\nUSER REQUEST:\n${message}`;

      if (!activeChatId) {
        this._stage(taskId,'project-registration-started');
        const projectId = await this.ensureAgyProject(profile, workDir);
        const folderUri = pathToFileURL(workDir).href;
        this._stage(taskId,'thread-creation-started');
        const created = await this.agyRpc(profile, 'StartCascade', {
          projectId,
          workspaceUris: [folderUri],
          source: 'CORTEX_TRAJECTORY_SOURCE_CASCADE_CLIENT'
        });
        activeChatId = created.cascadeId;
        if(!activeChatId)throw new Error('Native Antigravity thread creation returned no thread ID');
        this.db.prepare('UPDATE unify_tasks SET thread_id=? WHERE task_id=?').run(activeChatId,taskId);
        this._stage(taskId,'thread-created');
        await this.agyRpc(profile, 'UpdateConversationAnnotations', {
          cascadeId: activeChatId,
          annotations: {
            title: title || message.slice(0, 60),
            lastUserViewTime: new Date().toISOString()
          },
          mergeAnnotations: true
        });
      }

      this.db.prepare(`UPDATE unify_tasks SET thread_id = ?, updated_at = ? WHERE task_id = ?`)
        .run(activeChatId, new Date().toISOString(), taskId);

      if(isolation){
        this._stage(taskId,'workspace-verification-started');
        const metadata=await this.getAgyConversationMetadata(profile,activeChatId);
        isolation=await this.worktrees.verifyNative(isolation,{workspaceUris:metadata.workspaceUris||[],workspaces:(metadata.workspaces||[]).map(w=>({uri:w.workspaceFolderAbsoluteUri}))});
        this.worktrees.bindThread(isolation,activeChatId);
        this.db.prepare('UPDATE worktree_requests SET isolation=? WHERE task_id=?').run(JSON.stringify(isolation),taskId);
      }
      this._stage(taskId,'message-send-started',{sendStarted:true});
      messageStarted=true;
      await this.agyRpc(profile, 'SendUserCascadeMessage', {
        cascadeId: activeChatId,
        items: [{ text: taggedPrompt }],
        cascadeConfig: {
          plannerConfig: {
            conversational: { agenticMode: true },
            ...(defaultModel ? { requestedModel: defaultModel } : {})
          }
        }
      });
      this._stage(taskId,'message-send-returned');

      if (!waitForResponse) {
        return this.getTaskStatus(taskId);
      }

      // Poll Antigravity trajectory steps until response is ready or timeout
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 1500));
        const st = await this.refreshAntigravityTask(taskId, profile, activeChatId);
        if (st.status === 'response_ready' || st.status === 'failed') {
          return st;
        }
      }
      return await this.refreshAntigravityTask(taskId, profile, activeChatId);
    } catch (err) {
      const boundary=this.db.prepare('SELECT message_send_started_at FROM unify_tasks WHERE task_id=?').get(taskId);
      this.db.prepare(`UPDATE unify_tasks SET status = ?, error_text = ?, failure_kind=?, updated_at = ? WHERE task_id = ?`)
        .run(messageStarted||boundary?.message_send_started_at?'unknown_delivery':'blocked_before_send',err.message,err.code==='AGY_COLD_READINESS_TIMEOUT'?err.code:null,new Date().toISOString(),taskId);
      return this.getTaskStatus(taskId);
    }
  }

  async refreshAntigravityTask(taskId, profile, chatId) {
    try {
      const summaries = await this.agyRpc(profile, 'GetAllCascadeTrajectories', {});
      const summary = summaries?.trajectorySummaries?.[chatId];
      const stepsRes = await this.agyRpc(profile, 'GetCascadeTrajectorySteps', { cascadeId: chatId });
      const steps = stepsRes.steps || [];

      let inOurRequest = false;
      const assistantTexts = [];
      let errorMsg = null;

      let markerStep=null,markerCount=0,laterUserTurn=false;
      for (const [stepIndex,step] of steps.entries()) {
        if (step.userInput) {
          const txt = (step.userInput.items || []).map(i => i.text || '').join('\n');
          if(markerStep!==null)laterUserTurn=true;
          inOurRequest=false;
          if (txt.includes(`[ANTIGRAVITY-CHATS:${taskId}]`)) {
            inOurRequest = true;
            markerStep=stepIndex;
            markerCount++;
          }
        } else if (inOurRequest && step.plannerResponse) {
          const resp = step.plannerResponse.response || step.plannerResponse.responseText;
          if (resp) assistantTexts.push(resp);
        } else if (inOurRequest && step.errorMessage?.error) {
          const nativeError=step.errorMessage.error;
          errorMsg = typeof nativeError==='string'?nativeError:nativeError.shortError || nativeError.modelErrorMessage || nativeError.userErrorMessage;
        }
      }

      const nativeStatus=summary?.status||null;
      const isIdle = ['IDLE','CASCADE_STATUS_IDLE','CASCADE_RUN_STATUS_IDLE','CORTEX_TRAJECTORY_STATUS_IDLE'].includes(nativeStatus);
      this.db.prepare('UPDATE unify_tasks SET request_observed=?,native_marker_step=? WHERE task_id=?').run(markerCount===1?1:0,markerStep,taskId);
      const combined = assistantTexts.join('\n\n').trim();
      let newStatus = summary ? 'running' : 'unknown_delivery';
      if (!summary) errorMsg = 'Antigravity trajectory summary unavailable; completion is unproven';
      if (errorMsg && isIdle) {
        newStatus = 'failed';
      } else if (combined && isIdle) {
        newStatus = 'response_ready';
      }
      if(laterUserTurn||markerCount>1){newStatus='unknown_delivery';errorMsg='Additional native user turn prevents terminal completion proof for this exact request; no resend';}

      const row=this.db.prepare('SELECT * FROM unify_tasks WHERE task_id=?').get(taskId);
      let workspaceMatches=this._nativeWorkspaceMatches(summary,row.project_path),workspaceError=null;
      const isolation=decodeJson(this.db.prepare('SELECT isolation FROM worktree_requests WHERE task_id=?').get(taskId)?.isolation);
      if(isIdle&&markerCount===1&&!laterUserTurn&&!workspaceMatches&&isolation){
        try{workspaceMatches=this._nativeWorkspaceMatches(await this.getAgyConversationMetadata(profile,chatId),row.project_path);}
        catch(error){workspaceError=error.message;}
      }
      const confirmed=isIdle&&markerCount===1&&!laterUserTurn&&workspaceMatches;
      const terminal={confirmed,nativeStatus,reason:confirmed?(errorMsg?'native_idle_error':'native_idle'):!summary?'native_summary_unavailable':markerCount!==1?'exact_native_marker_unproven':laterUserTurn?'later_native_user_boundary':!isIdle?'native_not_idle':'exact_native_workspace_unproven',error:errorMsg||workspaceError,at:new Date().toISOString()};
      this.db.prepare('UPDATE unify_tasks SET terminal_json=? WHERE task_id=?').run(JSON.stringify(terminal),taskId);

      const previous=this.db.prepare('SELECT status,response_text,error_text FROM unify_tasks WHERE task_id=?').get(taskId);
      if(previous.status!==newStatus||(previous.response_text||null)!==(combined||null)||(previous.error_text||null)!==(errorMsg||null))this.db.prepare('UPDATE unify_tasks SET status=?,response_text=?,error_text=?,updated_at=? WHERE task_id=?').run(newStatus,combined||null,errorMsg||null,new Date().toISOString(),taskId);
    } catch (error) {
      this.db.prepare("UPDATE unify_tasks SET status='unknown_delivery',error_text=?,updated_at=? WHERE task_id=?").run(error.message,new Date().toISOString(),taskId);
      this.db.prepare('UPDATE unify_tasks SET terminal_json=? WHERE task_id=?').run(JSON.stringify({confirmed:false,nativeStatus:null,reason:'native_probe_failed',error:error.message,at:new Date().toISOString()}),taskId);
    }
    return this._formatTaskRow(this.db.prepare('SELECT * FROM unify_tasks WHERE task_id=?').get(taskId));
  }

  refreshCodexTask(row) {
    if(!row.thread_id || !/^[a-f0-9-]{36}$/i.test(row.thread_id))return;
    const sessionRoot=path.join(this.getProfilePaths(this.getProfile(row.profile_id)).codexHome,'sessions');
    const candidates=[];
    const walk=dir=>{if(!fs.existsSync(dir))return;for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);if(entry.isDirectory())walk(file);else if(entry.isFile()&&entry.name.endsWith(`-${row.thread_id}.jsonl`))candidates.push(file);}};
    const created=Date.parse(row.created_at);
    // Session files use a local calendar date; bound lookup to adjacent dates.
    for(const delta of [-1,0,1]){const date=new Date(created+delta*86400000).toISOString().slice(0,10).split('-');walk(path.join(sessionRoot,...date));}
    if(candidates.length!==1)return;
    const file=candidates[0],size=fs.statSync(file).size,length=Math.min(size,8*1024*1024),buffer=Buffer.alloc(length),fd=fs.openSync(file,'r');
    try{fs.readSync(fd,buffer,0,length,size-length);}finally{fs.closeSync(fd);}
    let turnId=null,completion=null,completionAt=null,currentRoot=null,currentTurnId=null,laterUserTurn=false,markerCount=0;const matchingTurns=new Set();
    for(const line of buffer.toString('utf8').split('\n')){
      let entry;try{entry=JSON.parse(line);}catch{continue;}
      if(Date.parse(entry.timestamp)<created)continue;
      const p=entry.payload;
      if(entry.type==='turn_context'){currentRoot=p.cwd;currentTurnId=p.turn_id||null;}
      if(entry.type==='response_item'&&p.role==='user'){
        if(turnId)laterUserTurn=true;
        const text=(p.content||[]).map(item=>item.text||'').join('\n');
        const matches=text.includes(`[10X-WORKTREE-REQUEST:${row.task_id}]`);
        if(matches&&currentRoot&&path.resolve(currentRoot).toLowerCase()===path.resolve(row.project_path).toLowerCase()){markerCount++;turnId=p.internal_chat_message_metadata_passthrough?.turn_id||currentTurnId;if(turnId)matchingTurns.add(turnId);}
      }
      if(turnId&&!laterUserTurn&&entry.type==='response_item'&&['custom_tool_call_output','function_call_output'].includes(p.type)&&/blocked by policy|rejected.*policy/i.test(JSON.stringify(p.output))){
        this.db.prepare('INSERT OR IGNORE INTO unify_events VALUES (?,?,?,?,?)').run(`${row.task_id}:policy:${p.call_id||createHash('sha256').update(JSON.stringify(p.output)).digest('hex')}`,row.task_id,entry.timestamp,'policy_denied','Native environment policy denied a requested command; project inspection is not proven by that command');
      }
      if(entry.type==='event_msg'&&p.type==='task_complete'&&turnId&&p.turn_id===turnId){completion=p;completionAt=entry.timestamp;}
    }
    if(matchingTurns.size!==1||markerCount!==1)return;
    this.db.prepare('UPDATE unify_tasks SET request_observed=1,native_turn_id=? WHERE task_id=?').run([...matchingTurns][0],row.task_id);
    if(laterUserTurn){this.db.prepare('UPDATE unify_tasks SET terminal_json=? WHERE task_id=?').run(JSON.stringify({confirmed:false,nativeStatus:null,reason:'later_native_user_boundary',error:'Additional native user turn prevents exact terminal proof',at:new Date().toISOString()}),row.task_id);return;}
    if(!completion)return;
    this.db.prepare('UPDATE unify_tasks SET terminal_json=? WHERE task_id=?').run(JSON.stringify({confirmed:true,nativeStatus:'COMPLETED',reason:'native_task_complete_for_exact_marker_turn_and_workspace',error:null,at:completionAt}),row.task_id);
    this.db.prepare("UPDATE unify_tasks SET status='response_ready',response_text=?,final_response_text=?,error_text=NULL,updated_at=? WHERE task_id=?").run(completion.last_agent_message||'',completion.last_agent_message||'',completionAt||row.updated_at,row.task_id);
  }

  async getTaskStatus(taskId) {
    const row = this.db.prepare(`SELECT * FROM unify_tasks WHERE task_id = ?`).get(taskId);
    if (!row) throw new Error(`تسک «${taskId}» یافت نشد.`);

    const terminal=decodeJson(row.terminal_json,{confirmed:false});
    if(row.app_kind==='codex'&&(['running','unknown_delivery','failed','response_ready'].includes(row.status)&&!terminal.confirmed)){
      this.refreshCodexTask(row);
      return this._formatTaskRow(this.db.prepare('SELECT * FROM unify_tasks WHERE task_id=?').get(taskId));
    }

    if (['running','unknown_delivery','failed','response_ready'].includes(row.status) && row.app_kind !== 'codex' && row.thread_id && !terminal.confirmed) {
      const profile = this.getProfile(row.profile_id);
      return await this._readRowAfterRefresh(row, profile);
    }

    return this._formatTaskRow(row);
  }

  async _readRowAfterRefresh(row, profile) {
    await this.refreshAntigravityTask(row.task_id, profile, row.thread_id);
    const updated = this.db.prepare(`SELECT * FROM unify_tasks WHERE task_id = ?`).get(row.task_id);
    return this._formatTaskRow(updated);
  }

  _formatTaskRow(row) {
    return {
      taskId: row.task_id,
      profileId: row.profile_id,
      appKind: row.app_kind,
      threadId: row.thread_id,
      projectPath: row.project_path,
      isolation: JSON.parse(this.db.prepare('SELECT isolation FROM worktree_requests WHERE task_id=?').get(row.task_id)?.isolation||'null'),
      successVerified: false,
      receipt:{requestId:row.task_id,threadId:row.thread_id,turnId:row.native_turn_id||null,markerStep:row.native_marker_step??null,observed:row.request_observed===1,source:row.app_kind==='codex'?'native-session-request-marker':'native-trajectory-request-marker'},
      recovery:decodeJson(row.recovery_json,{eligible:false,reason:'No diagnosed recovery reserved',attempts:0,corrected:false,diagnostics:[]}),
      terminal:decodeJson(row.terminal_json,{confirmed:false,nativeStatus:null,reason:'native_terminal_unproven',error:null,at:null}),
      dispatch:{stage:row.dispatch_stage||null,messageSendStartedAt:row.message_send_started_at||null},
      title: row.title,
      prompt: row.prompt,
      status: row.status,
      response: row.response_text || '',
      finalResponse: row.final_response_text || null,
      error: row.error_text || null,
      createdAt: row.created_at,
      updatedAt: row.updated_at
      ,events: this.db.prepare('SELECT event_id AS id,at,kind,message FROM unify_events WHERE task_id=? ORDER BY at DESC LIMIT 60').all(row.task_id).reverse()
    };
  }

  listTasks(profileId = null, limit = 40) {
    const rows = profileId
      ? this.db.prepare(`SELECT * FROM unify_tasks WHERE profile_id = ? ORDER BY created_at DESC LIMIT ?`).all(profileId, limit)
      : this.db.prepare(`SELECT * FROM unify_tasks ORDER BY created_at DESC LIMIT ?`).all(limit);
    return rows.map(r => this._formatTaskRow(r));
  }

  async cancelTask(taskId) {
    const child = this.children.get(taskId);
    if (!child) return {supported:false,stopped:false,error:'No owned subprocess for this task; remote or recovered execution cannot be claimed stopped'};
    this.cancelled.add(taskId);
    const exited = new Promise(resolve => {
      if (child.exitCode !== null && child.exitCode !== undefined) return resolve(true);
      child.once('close', () => resolve(true));
      setTimeout(() => resolve(false), 5500).unref();
    });
    try { await this.stopProcess(child); } catch(error) { this.cancelled.delete(taskId); return {supported:true,stopped:false,error:error.message}; }
    const stopped = await exited;
    if (!stopped) this.cancelled.delete(taskId);
    return {supported:true,stopped,error:stopped?null:'Owned subprocess termination was not confirmed'};
  }

  async close() {
    await Promise.allSettled([...this.appServerConnections].map(connection=>connection.close()));
    await Promise.allSettled([...this.children.keys()].map(id => this.cancelTask(id)));
    await Promise.allSettled([...this.daemons].map(child => this.stopProcess(child)));
    if (this.db.isOpen) this.db.close();
  }

  async listThreads(profileId, limit = 30) {
    const profile = this.getProfile(profileId);
    const paths = this.getProfilePaths(profile);

    if (profile.appKind === 'codex') {
      const sessionsDir = path.join(paths.codexHome, 'sessions');
      const results = [];
      const walk = (dir) => {
        if (!fs.existsSync(dir)) return;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (entry.isFile() && entry.name.endsWith('.jsonl') && entry.name.startsWith('rollout-')) {
            const stat = fs.statSync(full);
            const m = entry.name.match(/rollout-[\d-T]+-([a-f0-9-]+)\.jsonl$/i);
            results.push({
              threadId: m ? m[1] : path.basename(entry.name, '.jsonl'),
              title: entry.name,
              lastModifiedTime: stat.mtime.toISOString(),
              status: 'IDLE'
            });
          }
        }
      };
      walk(sessionsDir);
      results.sort((a, b) => Date.parse(b.lastModifiedTime) - Date.parse(a.lastModifiedTime));
      return results.slice(0, limit);
    } else {
      const dbFile = path.join(paths.agyDir, 'conversation_summaries.db');
      if (!fs.existsSync(dbFile)) return [];
      const db = new DatabaseSync(dbFile, { readOnly: true });
      try {
        return db.prepare(`SELECT conversation_id, title, preview, status, last_modified_time FROM conversation_summaries ORDER BY last_modified_time DESC LIMIT ?`)
          .all(limit)
          .map(r => ({
            threadId: r.conversation_id,
            title: r.title || 'بدون عنوان',
            preview: r.preview || '',
            status: r.status || 'IDLE',
            lastModifiedTime: r.last_modified_time || ''
          }));
      } finally {
        db.close();
      }
    }
  }
}

// ============================================================================
// MCP Server Mode (--mcp) using JSON-RPC 2.0 over stdio (Zero external deps!)
// ============================================================================
function startMcpServer() {
  const engine = new MultiSpaceUnifyEngine();

  const tools = [
    {
      name: 'multispace_list_accounts',
      description: 'List all isolated ChatGPT Codex and Google Antigravity accounts/profiles in 10X MultiSpace with their profileId, appKind, login status, and email.',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false
      }
    },
    {
      name: 'multispace_send_task',
      description: 'Send a message or delegate a coding/research task to any specific isolated ChatGPT Codex or Google Antigravity account (by profileId) and receive its response.',
      inputSchema: {
        type: 'object',
        properties: {
          profileId: { type: 'string', description: 'Target profile ID (e.g., codex-acc-1, codex-acc-2, agy-acc-1, agy-acc-2, agy-418279)' },
          message: { type: 'string', description: 'The prompt, question, or task instructions to send to that account' },
          projectPath: { type: 'string', description: 'Optional project folder path (defaults to the selected account workspace)' },
          requestId: {type:'string',description:'Stable UUID: uncertain retries reuse this exact ID; never resend a changed task under it'},
          runId: {type:'string',description:'Shared frozen Git snapshot run ID'},
          taskMode: {type:'string',enum:['isolated-write','read-only'],description:'Git coding tasks use owned worktrees by default'},
          threadId: { type: 'string', description: 'Optional existing threadId to continue a conversation on that account' },
          title: { type: 'string', description: 'Optional conversation title' },
          waitForResponse: { type: 'boolean', description: 'Whether to wait for the account to finish and return the response immediately (default: true)' },
          timeoutMs: { type: 'number', description: 'Max wait time in ms (default: 90000)' }
        },
        required: ['profileId', 'message'],
        additionalProperties: false
      }
    },
    {
      name: 'multispace_task_status',
      description: 'Check the status and read the response of a delegated task by taskId.',
      inputSchema: {
        type: 'object',
        properties: {
          taskId: { type: 'string', description: 'The taskId returned by multispace_send_task' }
        },
        required: ['taskId'],
        additionalProperties: false
      }
    },
    {
      name: 'multispace_list_tasks',
      description: 'List recent delegated tasks and responses across all or a specific isolated account.',
      inputSchema: {
        type: 'object',
        properties: {
          profileId: { type: 'string', description: 'Optional profileId filter' },
          limit: { type: 'number', description: 'Maximum tasks to return (default: 20)' }
        },
        additionalProperties: false
      }
    },
    {
      name: 'multispace_list_threads',
      description: 'List conversations/threads belonging to a specific isolated Codex or Antigravity account.',
      inputSchema: {
        type: 'object',
        properties: {
          profileId: { type: 'string', description: 'Target profileId' }
        },
        required: ['profileId'],
        additionalProperties: false
      }
    }
  ];

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }

    if (msg.method === 'initialize') {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: '10x-multispace-unify', version: '1.0.0' }
        }
      }) + '\n');
    } else if (msg.method === 'notifications/initialized') {
      // No response required
    } else if (msg.method === 'tools/list') {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        result: { tools }
      }) + '\n');
    } else if (msg.method === 'tools/call') {
      const name = msg.params?.name;
      const args = msg.params?.arguments || {};
      try {
        let data;
        if (name === 'multispace_list_accounts') {
          data = engine.listAccounts();
        } else if (name === 'multispace_send_task') {
          data = await engine.sendTask(args);
        } else if (name === 'multispace_task_status') {
          data = await engine.getTaskStatus(args.taskId);
        } else if (name === 'multispace_list_tasks') {
          data = engine.listTasks(args.profileId || null, args.limit || 20);
        } else if (name === 'multispace_list_threads') {
          data = await engine.listThreads(args.profileId);
        } else {
          throw new Error(`Unknown tool: ${name}`);
        }
        process.stdout.write(JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
            structuredContent: { result: data }
          }
        }) + '\n');
      } catch (err) {
        process.stdout.write(JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            isError: true,
            content: [{ type: 'text', text: err.message }]
          }
        }) + '\n');
      }
    } else if (msg.id !== undefined) {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        result: {}
      }) + '\n');
    }
  });
}

// ============================================================================
// CLI Entrypoint
// ============================================================================
async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--mcp')) {
    startMcpServer();
    return;
  }

  const engine = new MultiSpaceUnifyEngine();
  const cmd = argv[0] || 'accounts';
  const getArg = (flag) => {
    const idx = argv.indexOf(flag);
    return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : null;
  };

  if (cmd === 'accounts') {
    console.log(JSON.stringify(engine.listAccounts(), null, 2));
  } else if (cmd === 'send') {
    const profileId = getArg('--profile');
    const messageFile=getArg('--message-file');
    const message = messageFile?fs.readFileSync(messageFile,'utf8'):getArg('--message');
    const projectPath = getArg('--project');
    const threadId = getArg('--thread');
    const title = getArg('--title');
    const noWait = argv.includes('--no-wait');
    const res = await engine.sendTask({
      profileId,
      message,
      projectPath,
      threadId,
      title,
      requestId:getArg('--request-id')||undefined,runId:getArg('--run')||undefined,taskMode:getArg('--task-mode')||undefined,
      waitForResponse: !noWait
    });
    console.log(JSON.stringify(res, null, 2));
  } else if (cmd === 'status') {
    const taskId = getArg('--task');
    console.log(JSON.stringify(await engine.getTaskStatus(taskId), null, 2));
  } else if (cmd === 'tasks') {
    const profileId = getArg('--profile');
    console.log(JSON.stringify(engine.listTasks(profileId), null, 2));
  } else if (cmd === 'threads') {
    const profileId = getArg('--profile');
    console.log(JSON.stringify(await engine.listThreads(profileId), null, 2));
  }
}

if (process.argv[1] && path.resolve(fileURLToPath(import.meta.url)).toLowerCase() === path.resolve(process.argv[1]).toLowerCase()) main().catch(err => {
  console.error(JSON.stringify({ ok: false, error: err.message }));
  process.exit(1);
});
