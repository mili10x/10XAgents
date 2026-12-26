import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {sourceEngineRoot} from './mind-changes.mjs';
import {AccessError} from './access-client.mjs';

function field(value, maximum, required = false) {
  const result = typeof value === 'string' ? value.trim() : '';
  if ((required && !result) || result.length > maximum || result.includes('\0')) {
    throw new AccessError('اطلاعات پروژه معتبر نیست.', 400);
  }
  return result;
}

function repository(value) {
  if (!value) return '';
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) return url.href;
  } catch {}
  return '';
}

const readJson = file => JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const key = p => process.platform==='win32' ? path.resolve(p).toLowerCase() : path.resolve(p);
function physical(dir) {
  if (!dir || !path.isAbsolute(dir)) return null;
  try { return fs.statSync(dir).isDirectory() ? key(fs.realpathSync.native(dir)) : null; }
  catch { return null; }
}

export class ProjectRegistry {
  static async open(dataRoot,projection) {
    // Isolated data roots never discover the operator's projects. Tests may
    // inject a separate, explicitly rooted resolver at server startup.
    if (projection===undefined && process.platform==='win32' && process.env.LOCALAPPDATA &&
        key(dataRoot)===key(path.join(process.env.LOCALAPPDATA,'10XAgents'))) {
      const engine=path.resolve(sourceEngineRoot());
      const tracking=await import(pathToFileURL(path.join(engine,'engine/project-tracking.mjs')).href);
      const registry=path.join(engine,'core','runtime');
      const ledgers=path.join(engine,'core','projects');
      if (key(tracking.registryRoot())!==key(registry) || physical(registry)!==key(registry) ||
          key(tracking.resolveAgentsRoot(registry))!==key(ledgers) || physical(ledgers)!==key(ledgers)) {
        throw new AccessError('10xMind registry or project ledger root does not match the active installation.',503);
      }
      projection={registry,resolve:tracking.resolveTrackingRoute};
    }
    return new ProjectRegistry(dataRoot,projection);
  }

  constructor(dataRoot,projection) {
    this.projection=projection;
    this.file = path.join(dataRoot, 'access', 'projects.json');
    if (fs.existsSync(this.file)) {
      const state = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (state.version !== 1 || !Array.isArray(state.projects)) throw new Error('Invalid project registry');
      this.projects = state.projects;
      return;
    }
    const oldFile = path.join(dataRoot, 'state.json');
    const old = fs.existsSync(oldFile) ? JSON.parse(fs.readFileSync(oldFile, 'utf8')) : {};
    const removed = new Set((old.projectRemovals || []).map(item => item.id));
    this.persist((old.projects || []).filter(p => !removed.has(p.id)).map(p => ({
      id:p.id, name:p.name, path:p.path, goal:p.goal || '', criteria:p.criteria || '',
      repository:repository(p.repo?.url), branch:p.repo?.branch || '', siteId:''
    })));
  }

  persist(projects) {
    fs.mkdirSync(path.dirname(this.file), {recursive:true});
    const temp = this.file + '.' + randomUUID() + '.tmp';
    try {
      fs.writeFileSync(temp, JSON.stringify({version:1, projects}, null, 2), {flag:'wx', mode:0o600});
      fs.renameSync(temp, this.file);
    } catch (error) {
      fs.rmSync(temp, {force:true});
      throw error;
    }
    this.projects = projects;
  }

  combined() {
    if (!this.projection) return this.projects;
    const {registry,resolve}=this.projection;
    const directory=path.join(registry,'projects');
    const ledgers=path.resolve(registry,'..','projects');
    const projected=[];
    const counts=new Map();
    for (const entry of fs.readdirSync(directory,{withFileTypes:true})) {
      const id=entry.name;
      if (!entry.isDirectory() || !/^[A-Z0-9][A-Z0-9-]{1,19}$/.test(id)) continue;
      try {
        const folder=path.join(directory,id);
        const route=resolve({projectId:id,requireCodeRoot:true});
        const source=physical(route.projectRoot);
        const tracking=path.join(ledgers,id,'.agentos');
        const tasks=path.join(tracking,'tasks');
        if (route.projectId!==id || !source || physical(route.containerRoot)!==key(path.dirname(tracking)) ||
            physical(route.trackingRoot)!==key(tracking) || physical(tasks)!==key(tasks)) continue;
        const owner=readJson(path.join(tracking,'project.json'));
        if ((owner.projectId??owner.project_id)!==id || physical(owner.codeRoot)!==source ||
            physical(owner.containerRoot)!==key(path.dirname(tracking)) || physical(owner.trackingRoot)!==key(tracking)) continue;
        const identity=readJson(path.join(folder,'project.json'));
        const name=[identity.name,identity.project_name,owner.name,id].find(s=>typeof s==='string' && s.trim());
        projected.push({id,name,path:route.projectRoot,trackingRoot:route.trackingRoot,managed:true,source});
        counts.set(source,(counts.get(source)||0)+1);
      } catch { /* A missing or inconsistent ledger cannot authorize its project. */ }
    }
    const locals=this.projects.map(p=>({item:p,source:physical(p.path)}));
    const seenIds=new Set(), seenPaths=new Set();
    const result=[];
    for (const {source,...project} of projected) {
      seenPaths.add(source);
      seenIds.add(project.id);
      if (counts.get(source)!==1) continue;
      const matches=locals.filter(p=>p.source===source);
      const metadata=matches.length===1 ? matches[0].item : null;
      result.push({...metadata,...project,name:metadata?.name||project.name,siteId:metadata?.siteId||''});
    }
    for (const {item,source} of locals) {
      if (seenIds.has(item.id) || (source && seenPaths.has(source))) continue;
      result.push(item);
      seenIds.add(item.id);
      if (source) seenPaths.add(source);
    }
    return result;
  }

  list() {
    return this.combined().map(({id,name,path,siteId,managed,trackingRoot})=>({
      id,name,path,siteId,...(managed ? {trackingRoot,managed:true} : {})
    }));
  }

  get(id) {
    const project = this.combined().find(p => p.id === id);
    if (!project) throw new AccessError('پروژه پیدا نشد.', 404);
    return project;
  }

  save(input) {
    const old = input.id ? this.get(input.id) : null;
    if (old?.managed) throw new AccessError('پروژه‌های 10xMind در این پنل فقط خواندنی هستند.',403);
    const name = field(input.name,120,true), location = field(input.path,2048,true);
    if (!path.isAbsolute(location)) throw new AccessError('مسیر پروژه باید کامل باشد.',400);
    if (old?.path !== location) {
      try { if (!fs.statSync(location).isDirectory()) throw Error(); }
      catch { throw new AccessError('پوشهٔ پروژه پیدا نشد.',400); }
    }
    const target=physical(location);
    if (this.combined().some(p=>p.id!==old?.id && target && physical(p.path)===target))
      throw new AccessError('این مسیر قبلاً ثبت شده است.',409);
    const url = field(input.repository,2048);
    if (url && !repository(url)) throw new AccessError('نشانی HTTPS مخزن باید فاقد اطلاعات ورود و پارامتر باشد.',400);
    const project = {id:old?.id || randomUUID(),name,path:location,goal:field(input.goal,6000),
      criteria:field(input.criteria,6000),repository:repository(url),branch:field(input.branch,200),siteId:field(input.siteId,80)};
    this.persist(old ? this.projects.map(p => p.id === old.id ? project : p) : [...this.projects,project]);
    return project;
  }
}
