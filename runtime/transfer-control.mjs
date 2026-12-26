import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AccessError } from './access-client.mjs';
import { changeEngine, hostAuthority, hostMutation, reconcileHostIntent } from './mind-changes.mjs';

const mutations = new Set(['access_ftp_write','access_ftp_upload','access_ftp_delete','access_ftp_mkdir','access_ftp_copy','access_ftp_move']);
const pendingStates = "('pending','uncertain','conflict')";
const active = new Map();
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9._:-]{6,128}$/.test(id);
const validSite = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id);
const validHash = hash => typeof hash === 'string' && /^[a-f0-9]{64}$/i.test(hash);
const observed = hash => hash === 'absent' || hash === 'directory' || validHash(hash);
const check = (condition, message, status=409) => { if (!condition) throw new AccessError(message,status); };
const endpoint = site => (site.ftp?.host || '').trim().toLowerCase().replace(/\.+$/, '') + ':' + Number(site.ftp?.port);
function remote(value) {
  check(typeof value === 'string' && value.trim() && value.length <= 512 && !/[\x00-\x1f\\:]/.test(value) &&
    !value.split('/').some(p=>p==='.' || p==='..') && !/^\/+$/.test(value), 'Invalid remote path',400);
  return value;
}
async function authorizeMutation(input) {
  const { action, siteId } = input;
  check(validSite(siteId),'Invalid site ID',400);
  const { assertHostWrite } = await hostAuthority();
  const copying = action === 'access_ftp_copy' || action === 'access_ftp_move';
  await assertHostWrite(siteId, remote(copying ? input.destinationPath : input.remotePath));
  if (action === 'access_ftp_move') await assertHostWrite(siteId, remote(input.sourcePath));
}
function ownerAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid<=0 || pid===process.pid) return false;
  try { process.kill(pid,0); return true; } catch(e) { return e.code !== 'ESRCH'; }
}

// One durable journal for all aliases. The stream is the physical endpoint,
// while each intent also records a fingerprint of the exact account and source.
export class TransferControl {
  constructor(root, access, projects) {
    this.root=path.resolve(root);
    this.access=access;
    this.projects=projects;
    this.journalRoot=path.join(this.root,'host-journals','.destinations');
  }

  async target(siteId, engine, requireProject) {
    check(validSite(siteId),'Invalid site ID',400);
    const {site,backend}=await this.access.getSite(siteId);
    check(site?.id===siteId && site.ftp?.host?.trim() && Number.isInteger(site.ftp.port) && site.ftp.port>0 && site.ftp.port<=65535,
      'FTP destination unavailable');
    const destination=engine.digest(endpoint(site));
    const network=backend.networkId ?? '';
    const revision=site.revision ?? '';
    const account=engine.digest(JSON.stringify([destination,site.ftp.user,site.ftp.protocol,site.ftp.hostKeySha256,site.remotePath]));
    const projects=this.projects.list().filter(p=>p.siteId===siteId);
    if (!requireProject) return {siteId,destination,account,network,revision};
    check(projects.length===1 && projects[0].path && path.isAbsolute(projects[0].path) &&
      fs.statSync(projects[0].path,{throwIfNoEntry:false})?.isDirectory(), 'Exactly one valid project must be bound to this site.');
    const project=projects[0];
    const source=engine.physical(project.path);
    const fingerprint=engine.digest(JSON.stringify([siteId,account,revision,network,project.id,source]));
    return {siteId,destination,account,network,revision,project,fingerprint};
  }

  async inspect(siteId,remotePath) {
    const reply=await this.access.action({action:'access_ftp_verify',siteId,remotePath:remote(remotePath)});
    check(reply.success===true && observed(reply.observedSha256),'Remote state could not be verified.');
    return reply.observedSha256.toLowerCase();
  }

  async action(input,trace) {
    const {action,siteId}=input;
    const mutation=mutations.has(action);
    if (!mutation && action!=='access_ftp_pending' && action!=='access_ftp_resolve') {
      check(action!=='access_ftp_verify','Internal verification is unavailable as a standalone action.',403);
      return this.access.action(input);
    }
    const operationId=input.operationId ?? input.eventId;
    if (mutation) check(validId(operationId) && (!input.eventId || input.eventId===operationId) &&
      (input.batchId===undefined || validId(input.batchId)),'A stable operationId is required.',400);
    if (mutation) await authorizeMutation(input);
    const engine=await changeEngine();
    const target=await this.target(siteId,engine,mutation);
    const key=this.root.toLowerCase()+'\0'+target.destination;
    const busy=active.get(key);
    if (busy && action==='access_ftp_pending') return {success:true,pending:{...busy,active:true}};
    check(!busy,'Destination operation already in flight.');
    const token={siteId,operationId,kind:action.slice(11),remotePath:input.destinationPath || input.remotePath};
    active.set(key,token);
    try {
      fs.mkdirSync(this.journalRoot,{recursive:true});
      const db=engine.openStore(this.journalRoot);
      const route={target,engine,db};
      const state=await this.pending(route);
      const p=state.pending;
      if (p?.secondaryPath && !p.active) {
        check(observed(p.secondaryObservedSha256),'Missing secondary readback.');
        state.nativeLockId=p.lockId;
        p.lockId=engine.digest(JSON.stringify([p.lockId,p.secondaryPath,p.secondaryObservedSha256]));
      }
      if (action==='access_ftp_pending') return {success:true,pending:state.pending};
      if (action==='access_ftp_resolve') return await this.resolve(input,route,state);
      check(!state.pending,'Destination locked pending user confirmation. Receipt '+(state.pending?.operationId ?? ''));
      const result=await this.mutate({...input,operationId},route,trace);
      return {...result,operationId};
    } finally {
      if (active.get(key)===token) active.delete(key);
    }
  }

  async pending({target,engine,db}) {
    const {siteId,destination}=target;
    const native=await this.access.action({action:'access_ftp_pending',siteId});
    check(native.success===true && Object.hasOwn(native,'pending'),'Native transfer state unavailable.',503);
    const marker=native.pending;
    if (marker!==null) check(marker && typeof marker.active==='boolean' && (marker.active ||
      (validId(marker.operationId) && validId(marker.lockId) && observed(marker.observedSha256))), 'Incomplete native lock state.');
    const held=db.prepare('SELECT body,state FROM intents WHERE stream=? AND state IN '+pendingStates).all('host:'+destination)
      .map(row=>({...row,journalRoot:this.journalRoot,destination}));
    // A previous release stored per-site journals. Keep those readable and
    // block aliases until the original unresolved action has been audited.
    const legacyDir=path.join(this.root,'host-journals');
    if (fs.readdirSync(legacyDir).some(validSite)) {
      const {sites}=await this.access.listSites();
      for (const site of sites) {
        if (!validSite(site.id) || engine.digest(endpoint(site))!==destination) continue;
        const dir=path.join(legacyDir,site.id);
        if (!fs.existsSync(path.join(dir,'.10xmind','source-index-v2.sqlite'))) continue;
        const old=engine.openStore(dir);
        const rows=old.prepare('SELECT body,state FROM intents WHERE stream=? AND state IN '+pendingStates).all('host:'+site.id);
        for (const row of rows) held.push({...row,journalRoot:dir,destination:site.id});
      }
    }
    check(held.length<=1,'Multiple unresolved transfers require separate review.');
    const lock=held[0];
    if (!lock) return {pending:marker===null ? null : {...marker,siteId:marker.siteId || siteId},marker};
    const event=JSON.parse(lock.body);
    const origin=event.binding?.siteId || lock.destination;
    const originTarget=origin===siteId ? target : await this.target(origin,engine,false);
    check(originTarget.destination===destination && (!event.binding || originTarget.account===event.binding.account),
      'The account or destination no longer matches the held operation.');
    if (marker && !marker.active) {
      check(marker.operationId===event.eventId && (!marker.siteId || marker.siteId===origin) &&
        (marker.remotePath===event.path || (event.kind==='move' && marker.remotePath===event.oldPath)),
        'Native and adapter locks do not identify the same operation.');
    }
    const active=marker?.active===true || (lock.state==='pending' && ownerAlive(event.producerPid));
    const remotePath=marker?.remotePath || event.path;
    const pending={
      siteId:origin, operationId:event.eventId, kind:event.kind, remotePath, active,
      lockId:marker?.lockId || engine.digest(lock.body),
      observedSha256:active ? null : marker?.observedSha256 ?? await this.inspect(origin,remotePath)
    };
    if (event.kind==='move' && !active) {
      const secondaryPath=event.oldPath===remotePath ? event.path : event.oldPath;
      check(!marker || marker.secondaryPath===secondaryPath,'Move marker does not identify both paths.');
      pending.secondaryPath=secondaryPath;
      pending.secondaryObservedSha256=marker?.secondaryObservedSha256 ?? await this.inspect(origin,secondaryPath);
    }
    return {pending,marker,lock};
  }

  async resolve(input,{target,engine},state) {
    const {pending,marker,lock}=state;
    check(pending && !pending.active,'No inactive lock to release.');
    const {siteId,operationId,remotePath,lockId,observedSha256}=pending;
    check(input.siteId===siteId && input.operationId===operationId && input.lockId===lockId &&
      input.remotePath===remotePath && input.expectedObservedSha256===observedSha256 && observed(observedSha256),
      'The lock, destination or observed state changed. Review it again.');
    const reason=typeof input.reason==='string' ? input.reason.trim() : '';
    check(reason.length>0 && reason.length<=300 && !/[\x00-\x1f]/.test(reason),'A short review reason is required.',400);
    const current=await this.target(siteId,engine,false);
    check(current.account===target.account && current.revision===target.revision && current.network===target.network,
      'Destination changed before user confirmation.');
    // Never forward a caller-provided approval, actor, or adapterOnly flag.
    // Only the Windows controller can issue a positive user receipt.
    const {secondaryPath,secondaryObservedSha256}=pending;
    const nativeLockId=state.nativeLockId || lockId;
    const receipt=await this.access.action({action:'access_ftp_resolve',siteId,remotePath,operationId,
      lockId:nativeLockId,expectedObservedSha256:observedSha256,reason,adapterOnly:!marker,
      ...(secondaryPath ? {secondaryPath,expectedSecondaryObservedSha256:secondaryObservedSha256} : {})});
    check(receipt.success===true && receipt.released===true && receipt.verified===true &&
      receipt.operationId===operationId && receipt.remotePath===remotePath && receipt.lockId===nativeLockId &&
      (!secondaryPath || (receipt.secondaryPath===secondaryPath && receipt.secondaryObservedSha256===secondaryObservedSha256)) &&
      receipt.observedSha256===observedSha256, 'No matching Windows user confirmation was received.',403);
    let reconciled;
    if (lock) {
      const client={root:this.root,journalRoot:lock.journalRoot,destination:lock.destination,approvedPath:remotePath,lockId,secondaryPath,secondaryObservedSha256,
        inspect:this.inspect.bind(this)};
      reconciled=await reconcileHostIntent(client,null,{site_id:siteId,event_id:operationId,observed_sha256:observedSha256,
        resolution:'cleared-by-audit',actor:'Windows user',reason});
    }
    return {...reconciled,success:true,released:true,operationId,lockId,transferConfirmed:false,
      message:'قفل با تأیید کاربر برداشته شد. انتقال قبلی تأیید یا تکرار نشده است.'};
  }

  async mutate(input,{target,engine,db},trace) {
    const {action,operationId,siteId,batchId}=input;
    const copying=action==='access_ftp_copy' || action==='access_ftp_move';
    const remotePath=remote(copying ? input.destinationPath : input.remotePath);
    const sourcePath=copying ? remote(input.sourcePath) : null;
    check(sourcePath!==remotePath,'Source and destination are identical.',400);
    if (action==='access_ftp_delete') check(input.confirmPath===remotePath && typeof input.isDirectory==='boolean',
      'Confirm the exact deletion target and type.',400);
    if (action==='access_ftp_write') check(typeof input.content==='string' && Buffer.byteLength(input.content)<=4194304 &&
      (validHash(input.expectedSha256)||input.expectedSha256==='absent'), 'Text, prior hash or expected absence required.',400);
    if (action==='access_ftp_upload') check(typeof input.localPath==='string' && path.isAbsolute(input.localPath) &&
      fs.statSync(input.localPath,{throwIfNoEntry:false})?.isFile(),'Expected an absolute local file.',400);
    const binding={siteId,account:target.account,fingerprint:target.fingerprint,batchId:batchId??null,
      expected:input.expectedSha256??null,directory:input.isDirectory===true};
    const legacy=path.join(this.root,'host-journals',siteId);
    if (fs.existsSync(path.join(legacy,'.10xmind','source-index-v2.sqlite'))) {
      const old=engine.openStore(legacy).prepare('SELECT state FROM intents WHERE id=?').get(operationId);
      check(!old,'Existing legacy receipt found. The operation was not dispatched again.');
    }
    const prior=db.prepare('SELECT body FROM intents WHERE id=?').get(operationId);
    const previous=prior && JSON.parse(prior.body);
    if (previous) check(JSON.stringify(previous.binding)===JSON.stringify(binding),
      'Operation ID already bound to another user request or destination.');
    const before=previous ? previous.before ?? 'absent' : await this.inspect(siteId,remotePath);
    if (input.expectedSha256!==undefined) check(typeof input.expectedSha256==='string' &&
      input.expectedSha256.toLowerCase()===before,'The destination no longer matches the expected hash.');
    if (action==='access_ftp_delete') check(input.isDirectory ? before==='directory' : validHash(before),
      'The deletion target is absent or its type changed.');
    else if (action==='access_ftp_mkdir') check(before==='absent','Directory destination already exists.');
    else check(before!=='directory','Not a file destination.');
    const payload={action,siteId,operationId,remotePath,expectedNetworkId:target.network,expectedSiteRevision:target.revision};
    if (before!=='directory') payload.expectedSha256=before;
    if (action==='access_ftp_write') payload.content=input.content;
    if (action==='access_ftp_upload') payload.localPath=input.localPath;
    if (action==='access_ftp_delete') Object.assign(payload,{confirmPath:remotePath,isDirectory:input.isDirectory});
    if (copying) {
      const sha=previous ? previous.after : await this.inspect(siteId,sourcePath);
      check(validHash(sha),'Copy source is not a verified file.');
      Object.assign(payload,{sourcePath,destinationPath:remotePath,expectedSourceSha256:sha});
    }
    const client={
      root:this.root, journalRoot:this.journalRoot, destination:target.destination,binding,
      inspect:this.inspect.bind(this),
      validateBinding(store,event) {
        if (batchId) {
          const first=store.prepare("SELECT body FROM intents WHERE json_extract(body,'$.binding.batchId')=? LIMIT 1").get(batchId);
          if (first) check(JSON.parse(first.body).binding.fingerprint===target.fingerprint,
            'Project, account, network or destination changed during this batch.');
        }
        const existing=store.prepare('SELECT body FROM intents WHERE id=?').get(event.eventId);
        check(!existing || JSON.stringify(JSON.parse(existing.body).binding)===JSON.stringify(binding),
          'Operation ID already bound to another destination.');
      },
      request:async (_session,url,body)=>{
        if (url==='/api/projects') return [target.project];
        check(url==='/api/action' && body===payload,'Unexpected transfer request.');
        const current=await this.target(siteId,engine,true);
        if (current.fingerprint!==target.fingerprint) {
          return {success:false,message:'Destination changed before dispatch.',result:{dispatched:false}};
        }
        // A source hold may have changed while the remote state was checked.
        try { await authorizeMutation(body); }
        catch (error) {
          return {success:false,message:error.message,result:{dispatched:false}};
        }
        return this.access.action(body);
      }
    };
    const args={event_id:operationId,site_id:siteId,remote_path:remotePath,expected_sha256:before,
      content:payload.content,local_path:payload.localPath};
    return hostMutation(client,null,action,args,payload,trace || {id:randomUUID()});
  }
}
