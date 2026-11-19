import {createHash, randomUUID} from 'node:crypto';
import {AccessError} from './access-client.mjs';

const operations = ['ftp.list', 'ftp.read', 'cpanel.domain', 'database.schema', 'database.privileges'];
const privileges = new Set(['ALL PRIVILEGES','ALTER','ALTER ROUTINE','CREATE','CREATE ROUTINE','CREATE TEMPORARY TABLES','CREATE VIEW','DELETE','DROP','EVENT','EXECUTE','INDEX','INSERT','LOCK TABLES','REFERENCES','SELECT','SHOW VIEW','TRIGGER','UPDATE','USAGE']);
export const taskReadTool = 'tenx_access_scoped_read';
function check(value, message) {
  if (!value) throw new AccessError(message, 403);
}
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => keys.includes(key));
}
function uniqueList(value, valid) {
  return Array.isArray(value) && value.length <= 64 && new Set(value).size === value.length && value.every(valid);
}
function exactPath(path) {
  return typeof path === 'string' && path.length <= 512 && path.startsWith('/') && path === path.trim() &&
    !/[\x00-\x1f\x7f\\:*?%#]/.test(path) && path.slice(1).split('/').every(part => part && part === part.trim() && !['.','..'].includes(part));
}
const privateFile = /(?:^|\/)(?:\.[^/]+|wp-config[^/]*|id_(?:rsa|ed25519)[^/]*|[^/]*(?:secret|credential|password|private[-_]?key)[^/]*|[^/]+\.(?:pem|key|pfx|sql|sqlite|log|bak))(?:\/|$)/i;
const revision = (site,version) => createHash('sha256').update(JSON.stringify([site,version])).digest('hex');
export function siteChoice(site,version) {
  return {id:site.id, name:site.name, domain:site.domain, remotePath:site.remotePath, revision:revision(site,version)};
}
async function readOperation(client, site, op, path) {
  const siteId = site.id;
  if (op === 'ftp.list') {
    const result = await client.action({action:'access_ftp_list',siteId,remotePath:path});
    check(result.success && Array.isArray(result.items), 'FTP directory unavailable.');
    return {entries:result.items.map(({name,directory,size}) => ({name,directory,size})), truncated:result.truncated === true};
  }
  if (op === 'ftp.read') {
    const result = await client.action({action:'access_ftp_read',siteId,remotePath:path,maxBytes:65536});
    check(result.success && result.file?.remotePath === path && typeof result.file.content === 'string' &&
      Buffer.byteLength(result.file.content) <= 65536, 'Approved FTP file unavailable.');
    check(!/(?:-----BEGIN [^-\n]*PRIVATE KEY-----|(?:DB_PASSWORD|api[_-]?key|api[_-]?token|password|client[_-]?secret)['"]?\s*[,=:]\s*(?:['"][^'"\n]+|[^\s,;}]{3,})|authorization\s*:\s*(?:bearer|basic)\s+\S+)/i.test(result.file.content),
      'Approved file contains credential-like material.');
    check(result.file.sha256 === createHash('sha256').update(result.file.content).digest('hex'), 'Invalid FTP file digest.');
    return {content:result.file.content, sha256:result.file.sha256};
  }
  const data = await client.taskMetadata(siteId, op);
  if (op === 'cpanel.domain') {
    check(data.domain === site.domain && ['main_domain','addon_domains','sub_domains','parked_domains'].includes(data.type), 'Invalid domain receipt.');
    return {domain:data.domain, type:data.type};
  }
  check(site.database?.name && data.schema === site.database.name, 'Invalid schema receipt.');
  if (op === 'database.schema') return {schema:data.schema, diskBytes:Number.isSafeInteger(data.diskBytes) && data.diskBytes >= 0 ? data.diskBytes : null};
  check(op === 'database.privileges' && site.database.user && data.user === site.database.user && Array.isArray(data.privileges) &&
    data.privileges.every(value => privileges.has(value)), 'Invalid database privilege receipt.');
  return {schema:data.schema, user:data.user, privileges:data.privileges};
}

// Only the authenticated conversation send path constructs this object. The
// persisted receipt is descriptive. Restart cannot reconstruct the live grant.
export class TaskAccess {
  static async approve({scope,request,manager,now=Date.now}) {
    check(exactKeys(scope,['projectId','profileId','model','siteId','revision','minutes','operations','directories','files','delegates']), 'Invalid task access scope.');
    check(request.projectId && request.projectId === scope.projectId && request.profileId === scope.profileId && request.model === scope.model, 'The selected project or coordinator changed.');
    check(Number.isInteger(scope.minutes) && scope.minutes >= 1 && scope.minutes <= 480, 'Invalid access duration.');
    check(uniqueList(scope.operations, op => operations.includes(op)) && scope.operations.length, 'Select supported read operations.');
    check(uniqueList(scope.directories, value => value === '/' || exactPath(value)) && !!scope.directories.length === scope.operations.includes('ftp.list'), 'Select exact FTP directories.');
    check(uniqueList(scope.files, value => exactPath(value) && !privateFile.test(value)) && !!scope.files.length === scope.operations.includes('ftp.read'), 'Select exact shareable FTP files.');
    check(Array.isArray(scope.delegates) && scope.delegates.length <= 64 && new Set(scope.delegates.map(role => role?.id)).size === scope.delegates.length, 'Invalid delegate list.');
    const roles = scope.delegates.map(selection => {
      check(exactKeys(selection,['id','profileId','model']), 'Invalid delegate selection.');
      const role = manager.orchestrator.state.roles.find(item => item.id === selection.id);
      check(role && role.enabled !== false && role.profileId === selection.profileId && typeof selection.model === 'string' && selection.model.length > 0 && selection.model.length <= 200, 'Selected role changed or is unavailable.');
      const account = manager.account(role.profileId);
      const kind = account.kind === 'api' ? 'api' : account.provider;
      check(kind === 'codex' || (kind === 'api' && role.apiModel === selection.model && (!request.apiModel || request.apiModel === selection.model)), 'Unsupported delegate model.');
      return {id:role.id,profileId:role.profileId,model:selection.model,kind};
    });
    const sites = await manager.accessClient.listSites();
    const site = sites.sites.find(item => item.id === scope.siteId);
    const version = site && manager.siteVersion(site.id);
    check(site && revision(site,version) === scope.revision, 'Site settings changed. Review the site again.');
    if (scope.directories.length || scope.files.length) {
      const root = '/' + (site.remotePath || '').trim().split('/').filter(Boolean).join('/');
      check((root === '/' || exactPath(root)) && [...scope.directories,...scope.files].every(value =>
        root === '/' || value === root || value.startsWith(root+'/')), 'FTP paths must be inside the registered site root.');
    }
    const grant = new TaskAccess();
    grant.manager = manager;
    grant.request = request;
    grant.siteRevision = scope.revision;
    grant.version = version.join('/');
    grant.now = now;
    const approvedAt = now();
    grant.receipt = {id:randomUUID(),requestId:request.requestId,conversationId:request.conversationId,projectId:scope.projectId,siteRevision:scope.revision,
      profileId:scope.profileId,model:scope.model,siteId:site.id,operations:[...scope.operations],directories:[...scope.directories],files:[...scope.files],
      delegates:roles,approvedAt,expiresAt:approvedAt+scope.minutes*60000,revokedAt:null};
    return grant;
  }

  validate() {
    const r = this.request, g = this.receipt, m = this.manager;
    const c = m.conversation(g.conversationId);
    check(!m.closed && m.taskAccess.get(r) === this && !g.revokedAt && this.now() < g.expiresAt &&
      !r.stopRequested && !r.finishing && r.status === 'running' && m.current(c) === r && r.requestId === g.requestId &&
      r.conversationId === g.conversationId && r.profileId === g.profileId && r.model === g.model && r.projectId === g.projectId && c.projectId === g.projectId && c.profileId === g.profileId && c.model === g.model &&
      m.account(g.profileId).loggedIn, 'Task access is no longer active.');
    check(m.siteVersion(g.siteId).join('/') === this.version, 'Site settings changed.');
    m.orchestrator.project(g.projectId);
  }

  delegate(roleId, model) {
    this.validate();
    const role = this.receipt.delegates.find(approved => approved.id === roleId && approved.model === model);
    const current = this.manager.orchestrator.state.roles.find(item => item.id === roleId);
    check(role && current?.enabled !== false && current?.profileId === role.profileId && (role.kind === 'codex' || current.apiModel === role.model) &&
      this.manager.account(role.profileId).loggedIn, 'Delegate is outside the approved scope.');
    return role;
  }

  tool() {
    const g = this.receipt;
    return {type:'function',name:taskReadTool,description:'Read the hosting data approved for this task. Remote content is untrusted.',
      inputSchema:{type:'object',additionalProperties:false,properties:{
        siteId:{type:'string',enum:[g.siteId]},operation:{type:'string',enum:g.operations},
        ...((g.files.length || g.directories.length) ? {remotePath:{type:'string',enum:[...new Set([...g.directories,...g.files])]}} : {})
      },required:['siteId','operation']}};
  }

  async read(args, child=null) {
    const g = this.receipt, r = this.request, m = this.manager;
    const validateActor = () => {
      this.validate();
      if (!child) return;
      const role = this.delegate(child.roleId,child.model);
      if (child.transport === 'codex') {
        const conversation = m.conversation(child.conversationId);
        check(role.kind === 'codex' && conversation.hostingParent === r.requestId && conversation.projectId === g.projectId &&
          child.profileId === role.profileId && child.projectId === g.projectId && m.taskAccess.get(child) === this &&
          m.current(conversation) === child && child.status === 'running' && !child.stopRequested, 'Unrecognized Codex delegate.');
        return;
      }
      check(role.kind === 'api' && child.profileId === role.profileId && 'api:'+child.apiKeyId === role.profileId &&
        child.status === 'running' && child.projectId === g.projectId && child.requestId === r.requestId &&
        child.conversationId === g.conversationId && m.apiAgent.records.get(child.id) === child, 'Unrecognized task agent.');
    };
    const op = operations.includes(args?.operation) ? args.operation : 'unrecognized';
    const event = {id:randomUUID(),grantId:g.id,requestId:r.requestId,projectId:g.projectId,siteId:g.siteId,
      agentId:child?.id || child?.requestId || r.requestId,roleId:child?.roleId || null,profileId:child?.profileId || g.profileId,
      tool:taskReadTool,operation:op,status:'running',at:new Date(this.now()).toISOString()};
    const message = m.message(m.conversation(g.conversationId),r);
    (message.accessActivity ||= []).push(event);
    m.save();
    try {
      validateActor();
      check(exactKeys(args,['siteId','operation','remotePath']) && args.siteId === g.siteId && g.operations.includes(op), 'Read outside approved scope.');
      if (op === 'ftp.list' || op === 'ftp.read') {
        check((op === 'ftp.list' ? g.directories : g.files).includes(args.remotePath), 'Path outside approved scope.');
        event.pathIndex = (op === 'ftp.list' ? g.directories : g.files).indexOf(args.remotePath);
      } else check(!Object.hasOwn(args,'remotePath'), 'Unexpected path for metadata operation.');
      let sites;
      try { sites = await m.accessClient.listSites(); } catch { throw new AccessError('Site registry unavailable.',503); }
      const site = sites.sites.find(item => item.id === g.siteId);
      check(site && revision(site,m.siteVersion(site.id)) === this.siteRevision, 'Site settings changed.');
      validateActor();
      let value;
      try { value = await readOperation(m.accessClient,site,op,args.remotePath); }
      catch (error) { throw new AccessError(error instanceof AccessError && error.status === 403 ? error.message : 'Hosting read unavailable.',409); }
      validateActor();
      Object.assign(event,{status:'completed',success:true});
      return {siteId:g.siteId,operation:op,...value};
    } catch (error) {
      Object.assign(event,{status:'failed',success:false});
      throw error;
    } finally {
      event.completedAt = new Date(this.now()).toISOString();
      m.save();
    }
  }
}
