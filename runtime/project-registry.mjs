import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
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

export class ProjectRegistry {
  constructor(dataRoot) {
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

  list() { return this.projects.map(({id, name, path, siteId}) => ({id, name, path, siteId})); }

  get(id) {
    const project = this.projects.find(p => p.id === id);
    if (!project) throw new AccessError('پروژه پیدا نشد.', 404);
    return project;
  }

  save(input) {
    const old = input.id ? this.get(input.id) : null;
    const name = field(input.name,120,true), location = field(input.path,2048,true);
    if (!path.isAbsolute(location)) throw new AccessError('مسیر پروژه باید کامل باشد.',400);
    if (old?.path !== location) {
      try { if (!fs.statSync(location).isDirectory()) throw Error(); }
      catch { throw new AccessError('پوشهٔ پروژه پیدا نشد.',400); }
    }
    const url = field(input.repository,2048);
    if (url && !repository(url)) throw new AccessError('نشانی HTTPS مخزن باید فاقد اطلاعات ورود و پارامتر باشد.',400);
    const project = {id:old?.id || randomUUID(),name,path:location,goal:field(input.goal,6000),
      criteria:field(input.criteria,6000),repository:repository(url),branch:field(input.branch,200),siteId:field(input.siteId,80)};
    this.persist(old ? this.projects.map(p => p.id === old.id ? project : p) : [...this.projects,project]);
    return project;
  }
}
