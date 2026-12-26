import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

// The engine is resolved from operator configuration, never from a project under analysis.
const gitHome = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
export const gitExecutable = process.platform === 'win32'
  ? path.join(gitHome, 'Programs', '10xMind', 'runtime', 'git', 'cmd', 'git.exe').replaceAll('\\', '/')
  : 'git';
let modules;
export function sourceEngineRoot() {
  const bundled = fileURLToPath(new URL('../../../', import.meta.url));
  return process.env.TENX_SOURCE_ENGINE_ROOT ||
    (path.basename(bundled).toLowerCase()==='10xmind' ? bundled : 'E:/10xMind');
}
// Host policy is never selected by a project, request or journal override.
// Keep the bundled MCP tied to its enclosing Mind installation.
export function hostAuthority() {
  const bundled = fileURLToPath(new URL('../../../', import.meta.url));
  return path.basename(bundled).toLowerCase() === '10xmind'
    ? import('../../../engine/source-authority.mjs')
    : import('file:///E:/10xMind/engine/source-authority.mjs');
}
export function changeEngine() {
  const root = sourceEngineRoot();
  modules ||= import(pathToFileURL(path.resolve(root, 'engine/change-journal.mjs')).href);
  return modules;
}

export async function ownedEdit(root, relative, content, expectedHash, context = {}) {
  const engine = await changeEngine();
  return engine.writeSource({ root, path: relative, content, expectedHash, actor: '10XAgents', ...context });
}

export async function reconcileArtifact(directory, task, assignment, entries) {
  const engine = await changeEngine();
  const identity = engine.sourceIdentity(directory);
  const db = engine.openStore(identity.root);
  const receipts = engine.transaction(db, () => entries.map(entry => {
    const target = engine.relativeSource(identity.root, entry.name);
    const after = engine.fileHash(target);
    if (after !== (entry.hash ?? null)) throw Error('Artifact changed while capturing source receipt');
    const row = db.prepare("SELECT seq,body FROM changes WHERE stream='local' AND json_extract(body,'$.path')=? ORDER BY seq DESC LIMIT 1").get(entry.name);
    const last = row && JSON.parse(row.body);
    if (last?.after === after) {
      db.prepare('INSERT OR IGNORE INTO event_links VALUES(?,?)').run(task.id, row.seq);
      return { eventId: last.eventId, seq: row.seq };
    }
    let before = last?.after;
    if (!row) {
      const tracked = execFileSync(gitExecutable, ['-C', directory, 'ls-tree', '-z', '--name-only', task.baseCommit, '--', entry.name], { windowsHide: true });
      before = tracked.length ? engine.digest(execFileSync(gitExecutable, ['-C', directory, 'show', task.baseCommit + ':' + entry.name], { windowsHide: true, maxBuffer: 256e6 })) : null;
    }
    const event = engine.eventBody(identity, { actor: '10XAgents.artifact', taskId: task.id, requestId: assignment.assignmentId, path: entry.name, kind: after === null ? 'delete' : before === null ? 'create' : 'edit', before, after, revision: assignment.currentCommit });
    const receipt = engine.recordObservation(db, event);
    return { eventId: receipt.eventId, seq: receipt.seq };
  }));
  return { projectId: identity.projectId, worktreeId: identity.worktreeId, receipts };
}

function safeSiteKey(siteId) {
  return String(siteId || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
}

function destinationJournalRoot(clientRoot, siteId) {
  const dir = path.join(path.resolve(clientRoot), 'host-journals', safeSiteKey(siteId));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function isValidRevision(v) {
  return (typeof v === 'string' && v.trim() !== '') || (typeof v === 'number' && Number.isFinite(v));
}

function isValidSha256(v) {
  return typeof v === 'string' && /^[a-f0-9]{64}$/i.test(v);
}

function findReceiptContradictions(result, rr) {
  const flags = [];
  const heldLocks = ['HELD_UNCERTAIN', 'HELD_UNKNOWN'];
  const nonSuccessStates = ['pending-readback', 'rolled-back', 'uncertain', 'conflict'];
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    if (result.accepted !== undefined && result.accepted !== true) flags.push('result.accepted=' + String(result.accepted));
    if (result.uncertainState === true || result.uncertain === true) flags.push('result.uncertainState=true');
    if (result.rolledBack === true) flags.push('result.rolledBack=true');
    if (result.rolledBackToAbsent === true) flags.push('result.rolledBackToAbsent=true');
    if (result.writeConfirmed !== undefined && result.writeConfirmed !== true) flags.push('result.writeConfirmed=' + String(result.writeConfirmed));
    if (result.verified !== undefined && result.verified !== true) flags.push('result.verified=' + String(result.verified));
    if (result.contentMatched !== undefined && result.contentMatched !== true) flags.push('result.contentMatched=' + String(result.contentMatched));
    if (heldLocks.includes(result.lockState)) flags.push('result.lockState=' + result.lockState);
    if (nonSuccessStates.includes(result.changeState)) flags.push('result.changeState=' + result.changeState);
  }
  if (rr && typeof rr === 'object' && !Array.isArray(rr)) {
    if (rr.accepted !== undefined && rr.accepted !== true) flags.push('accepted=' + String(rr.accepted));
    if (rr.uncertainState === true || rr.uncertain === true) flags.push('uncertainState=true');
    if (rr.rolledBack === true) flags.push('rolledBack=true');
    if (rr.rolledBackToAbsent === true) flags.push('rolledBackToAbsent=true');
    if (rr.writeConfirmed !== undefined && rr.writeConfirmed !== true) flags.push('writeConfirmed=' + String(rr.writeConfirmed));
    if (rr.verified !== undefined && rr.verified !== true) flags.push('verified=' + String(rr.verified));
    if (rr.contentMatched !== undefined && rr.contentMatched !== true) flags.push('contentMatched=' + String(rr.contentMatched));
    if (heldLocks.includes(rr.lockState)) flags.push('lockState=' + rr.lockState);
    if (nonSuccessStates.includes(rr.changeState)) flags.push('changeState=' + rr.changeState);
  }
  return flags;
}

const activeHostMutations = new Map();

function hostInFlightKey(journalPath, siteId) {
  const normRoot = process.platform === 'win32' ? journalPath.toLowerCase() : journalPath;
  return `${normRoot}\0host:${String(siteId || '').toLowerCase()}`;
}

function markIntentUncertain(engine, db, eventId, provenance) {
  return engine.transaction(db, () => {
    const row = db.prepare('SELECT body, state FROM intents WHERE id=?').get(eventId);
    if (!row) return null;
    if (['confirmed', 'rolled-back', 'reconciled'].includes(row.state)) {
      return { state: row.state, event: JSON.parse(row.body) };
    }
    const existing = JSON.parse(row.body);
    const history = Array.isArray(existing.conflictHistory) ? existing.conflictHistory : [];
    const entry = { ...provenance, recordedAt: new Date().toISOString() };
    const updated = {
      ...existing,
      hostOutcome: existing.hostOutcome?.kind ? existing.hostOutcome : entry,
      lastHostOutcome: entry,
      conflictHistory: [...history, entry]
    };
    db.prepare("UPDATE intents SET body=?, state='uncertain' WHERE id=? AND state IN ('pending','uncertain','conflict')")
      .run(JSON.stringify(updated), eventId);
    return { state: 'uncertain', event: updated };
  });
}

function markIntentAckedPendingReadback(engine, db, eventId, revision) {
  return engine.transaction(db, () => {
    const row = db.prepare('SELECT body, state FROM intents WHERE id=?').get(eventId);
    if (!row || row.state !== 'pending') {
      throw new Error('Stale remote response rejected; intent ' + eventId + ' is already ' + (row?.state || 'missing'));
    }
    const existing = JSON.parse(row.body);
    const updated = {
      ...existing,
      dispatchPhase: 'acked-pending-readback',
      acknowledgedRevision: revision,
      ackedAt: new Date().toISOString()
    };
    db.prepare("UPDATE intents SET body=? WHERE id=? AND state='pending'")
      .run(JSON.stringify(updated), eventId);
    return { state: 'pending', event: updated };
  });
}

function formatUnresolvedError(eventId, intentEvent, state) {
  const outcome = intentEvent?.hostOutcome || intentEvent?.lastHostOutcome;
  const detail = outcome?.kind
    ? `${outcome.kind}: ${outcome.reason || state}`
    : `state=${state}`;
  return `Prior host mutation outcome is unresolved (${detail}); destination remains locked until audited reconciliation. Receipt ${eventId}`;
}

async function verifyRemoteRawHash(engine, client, session, siteId, remotePath) {
  if (client.inspect) {
    const hash = await client.inspect(siteId, remotePath);
    return { exists: hash !== 'absent', sha256: hash, hasRevision: false, revisionValid: true };
  }
  const tempFile = path.join(os.tmpdir(), `10x-verify-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.bin`);
  try {
    const dl = await client.request(session, '/api/action', {
      action: 'access_ftp_download',
      siteId,
      remotePath,
      localPath: tempFile
    });
    const hasRevision = Boolean(dl?.download && typeof dl.download === 'object' && Object.prototype.hasOwnProperty.call(dl.download, 'revision') && dl.download.revision !== undefined);
    const revision = hasRevision ? dl.download.revision : undefined;
    const revisionValid = !hasRevision || isValidRevision(dl.download.revision);
    if (dl?.success && dl?.download?.sha256 !== undefined) {
      if (!isValidSha256(dl.download.sha256)) {
        return { exists: null, sha256: null, bytes: null, hasRevision, revision, revisionValid, error: 'invalid remote sha256' };
      }
      return { exists: true, sha256: String(dl.download.sha256).toLowerCase(), bytes: dl.download.bytes ?? null, hasRevision, revision, revisionValid };
    }
    if (dl?.success && fs.existsSync(tempFile)) {
      const buf = fs.readFileSync(tempFile);
      return { exists: true, sha256: engine.digest(buf), bytes: buf.length, hasRevision, revision, revisionValid };
    }
    if (dl?.notFound === true || /not found|یافت نشد|absent|ENOENT/i.test(String(dl?.message || ''))) {
      return { exists: false, sha256: null, bytes: 0, hasRevision: false, revision: undefined, revisionValid: true };
    }
    return { exists: null, sha256: null, bytes: null, hasRevision: false, revision: undefined, revisionValid: true, error: dl?.message || 'raw verification unavailable' };
  } catch (err) {
    if (/not found|یافت نشد|absent|ENOENT/i.test(String(err?.message || ''))) {
      return { exists: false, sha256: null, bytes: 0, hasRevision: false, revision: undefined, revisionValid: true };
    }
    return { exists: null, sha256: null, bytes: null, hasRevision: false, revision: undefined, revisionValid: true, error: err?.message || String(err) };
  } finally {
    try { if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile); } catch {}
  }
}

export async function hostMutation(client, session, operation, args, body, trace) {
  if (typeof args.event_id !== 'string' || !/^[A-Za-z0-9._:-]{6,128}$/.test(args.event_id)) {
    throw new Error('A stable event_id (6-128 chars) is required for host mutations; implicit per-request UUID fallback is disabled.');
  }
  const journalPath = client.journalRoot || path.join(path.resolve(client.root), 'host-journals', safeSiteKey(args.site_id));
  const inFlightKey = hostInFlightKey(journalPath, client.destination || args.site_id);
  if (activeHostMutations.has(inFlightKey)) {
    throw new Error('Destination operation already in flight: ' + activeHostMutations.get(inFlightKey));
  }
  activeHostMutations.set(inFlightKey, args.event_id);
  try {
    const engine = await changeEngine();
    const list = await client.request(session, '/api/projects');
    const projects = (Array.isArray(list) ? list : list.projects || list.data || []).filter(p => p.siteId === args.site_id && p.path && fs.existsSync(p.path));
    if (projects.length > 1) {
      throw new Error(`Ambiguous site-to-project mapping (${projects.length} projects bound to site '${args.site_id}'); mutation blocked.`);
    }
    const located = projects.length === 1 ? engine.sourceIdentity(projects[0].path) : null;
    const identity = located || { projectId: 'site:' + args.site_id, worktreeId: 'host:' + args.site_id };

    // Destination-canonical receipt store: independent of project-path remapping and code index rebuilds.
    const journalRoot = client.journalRoot || destinationJournalRoot(client.root, args.site_id);
    const db = engine.openStore(journalRoot);

    const isText = operation === 'access_ftp_write';
    const isUpload = operation === 'access_ftp_upload';
    const isCopy = operation === 'access_ftp_copy' || operation === 'access_ftp_move';
    const after = isText ? engine.digest(Buffer.from(args.content, 'utf8')) : isUpload ? engine.digest(fs.readFileSync(args.local_path)) : isCopy ? body.expectedSourceSha256 : null;
    if (isUpload && client.destination) body.expectedContentSha256 = after;
    const before = args.expected_sha256 === 'absent' ? null : (args.expected_sha256 ?? null);
    // Scope intent identity to the canonical destination (site + stream), not a remappable project path.
    const destination = client.destination || args.site_id;
    const intentIdentity = { projectId: 'site:' + destination, worktreeId: 'host:' + destination };
    const event = {
      ...engine.eventBody(intentIdentity, {
        eventId: args.event_id,
        stream: 'host:' + destination,
        environment: 'host',
        actor: '10XAgents',
        requestId: trace?.id || args.event_id,
        kind: isText ? 'edit' : isUpload ? 'upload' : isCopy ? operation.slice(11) : operation === 'access_ftp_delete' ? 'delete' : 'mkdir',
        oldPath: isCopy ? body.sourcePath : null,
        path: args.remote_path,
        before,
        after
      }),
      ...(client.binding ? { binding: client.binding } : {}),
      hostProtocolVersion: 2,
      dispatchPhase: 'dispatched-before-receipt'
    };
    const intent = engine.transaction(db, () => {
      const outstanding = db.prepare("SELECT id FROM intents WHERE stream=? AND id<>? AND state IN ('pending','uncertain','conflict') LIMIT 1").get(event.stream, event.eventId);
      if (outstanding) throw new Error('Destination locked pending readback: ' + outstanding.id);
      client.validateBinding?.(db, event);
      return engine.beginIntent(db, event);
    });

    async function directoryVerified() {
      if (client.inspect) return (await client.inspect(args.site_id, args.remote_path)) === (operation === 'access_ftp_delete' ? 'absent' : 'directory');
      const remote = path.posix.normalize(args.remote_path);
      const parent = path.posix.dirname(remote);
      const listed = await client.request(session, '/api/action', { action: 'access_ftp_list', siteId: args.site_id, remotePath: parent === '.' ? '' : parent });
      if (!Array.isArray(listed?.items)) return false;
      const entries = listed.items;
      const entry = entries.find(item => item.name === path.posix.basename(remote));
      return listed?.success === true && !listed.truncated && !(listed.count > entries.length) && (operation === 'access_ftp_delete' ? !entry : entry?.directory === true);
    }

    async function fileAbsentVerified() {
      if (client.inspect) return (await client.inspect(args.site_id, args.remote_path)) === 'absent';
      const remote = path.posix.normalize(args.remote_path);
      const parent = path.posix.dirname(remote);
      const listed = await client.request(session, '/api/action', { action: 'access_ftp_list', siteId: args.site_id, remotePath: parent === '.' ? '' : parent });
      if (!Array.isArray(listed?.items)) return false;
      const entries = listed.items;
      const entry = entries.find(item => item.name === path.posix.basename(remote));
      return listed?.success === true && !listed.truncated && !(listed.count > entries.length) && !entry;
    }

    if (intent.state === 'rejected') return {success:false,replayed:true,dispatched:false,eventId:event.eventId};
    if (intent.state === 'rolled-back') {
      return { success: false, replayed: true, rolledBack: true, eventId: event.eventId };
    }
    if (intent.state === 'reconciled') {
      return { success: false, replayed: true, reconciled: true, resolution: intent.event?.reconciliation?.resolution || null, eventId: event.eventId };
    }
    if (intent.state === 'confirmed') {
      const receipt = engine.transaction(db, () => engine.finishIntent(db, intent.event));
      return { success: true, replayed: true, changeReceipt: receipt };
    }
    if (intent.state === 'uncertain' || intent.state === 'conflict' || !['new', 'pending'].includes(intent.state)) {
      throw new Error(formatUnresolvedError(event.eventId, intent.event, intent.state));
    }
    if (intent.state === 'pending') {
      if (intent.event?.hostOutcome?.kind) {
        const locked = markIntentUncertain(engine, db, event.eventId, intent.event.hostOutcome);
        throw new Error(formatUnresolvedError(event.eventId, locked?.event || intent.event, 'uncertain'));
      }
      const hasAckedOwnership =
        intent.event?.dispatchPhase === 'acked-pending-readback' &&
        intent.event?.acknowledgedRevision !== undefined &&
        isValidRevision(intent.event.acknowledgedRevision);
      const isLegacyPending = intent.event?.hostProtocolVersion !== 2 && !hasAckedOwnership;
      const isCrashBeforeReceipt = intent.event?.hostProtocolVersion === 2 && !hasAckedOwnership;

      if (isLegacyPending || isCrashBeforeReceipt) {
        const check = after !== null ? await verifyRemoteRawHash(engine, client, session, args.site_id, args.remote_path) : null;
        const locked = markIntentUncertain(engine, db, event.eventId, isLegacyPending ? {
          kind: 'legacy-pending-ambiguous',
          reason: 'Prior pending intent predates durable receipt/ownership tracking; hash equality cannot prove ownership',
          priorPid: intent.event?.producerPid ?? null,
          observedSha256: check?.sha256 ?? null,
          observedRevision: check?.revision ?? null
        } : {
          kind: 'crash-before-receipt-ambiguous',
          reason: 'Writer terminated or disconnected before receipt persistence; hash equality alone cannot prove ownership',
          priorPid: intent.event?.producerPid ?? null,
          observedSha256: check?.sha256 ?? null,
          observedRevision: check?.revision ?? null
        });
        throw new Error(formatUnresolvedError(event.eventId, locked?.event || intent.event, 'uncertain'));
      }

      const ackRev = intent.event.acknowledgedRevision;
      if (after !== null) {
        const check = await verifyRemoteRawHash(engine, client, session, args.site_id, args.remote_path);
        if (check.exists === null) {
          throw new Error('Prior remote outcome is pending readback; operation was not replayed. Receipt ' + event.eventId);
        }
        if (check.exists === true && check.sha256 === after && check.hasRevision && check.revisionValid && check.revision === ackRev) {
          const changeReceipt = engine.transaction(db, () => {
            const cur = db.prepare('SELECT state FROM intents WHERE id=?').get(event.eventId);
            if (!cur || cur.state !== 'pending') {
              throw new Error('Stale remote recovery rejected; intent ' + event.eventId + ' is already ' + (cur?.state || 'missing'));
            }
            return engine.finishIntent(db, {
              ...intent.event,
              readback: {
                verified: true,
                method: 'raw-download-revision',
                sha256: after,
                revision: check.revision
              }
            });
          });
          return { success: true, recovered: true, ownershipProven: true, changeReceipt };
        }
        if (check.exists === true && check.sha256 !== after && (!intent.event.before || check.sha256 !== intent.event.before.toLowerCase())) {
          const locked = markIntentUncertain(engine, db, event.eventId, {
            kind: 'third-party-content',
            reason: 'Remote file bytes match neither intended nor prior hash',
            expectedRevision: ackRev,
            observedRevision: check.revision ?? null,
            observedSha256: check.sha256 ?? null
          });
          throw new Error(formatUnresolvedError(event.eventId, locked?.event || intent.event, 'uncertain'));
        }
        const locked = markIntentUncertain(engine, db, event.eventId, {
          kind: 'revision-ownership-unproven',
          reason: 'Live remote state did not prove ownership matching acknowledged write revision',
          expectedRevision: ackRev,
          observedRevision: check.revision ?? null,
          observedSha256: check.sha256 ?? null,
          observedExists: check.exists
        });
        throw new Error(formatUnresolvedError(event.eventId, locked?.event || intent.event, 'uncertain'));
      }
      const locked = markIntentUncertain(engine, db, event.eventId, {
        kind: 'revision-ownership-unproven',
        reason: 'Directory mutation lacks versioned ownership proof for automatic recovery',
        expectedRevision: ackRev
      });
      throw new Error(formatUnresolvedError(event.eventId, locked?.event || intent.event, 'uncertain'));
    }

    let result;
    try {
      result = await client.request(session, '/api/action', body);
    } catch (err) {
      markIntentUncertain(engine, db, event.eventId, {
        kind: 'transport-error',
        reason: err?.message || String(err)
      });
      throw err;
    }
    if (!result || typeof result !== 'object' || Array.isArray(result) || typeof result.success !== 'boolean') {
      markIntentUncertain(engine, db, event.eventId, {
        kind: 'invalid-ack',
        reason: 'Missing or non-boolean success field in remote write acknowledgement'
      });
      return {
        ...(result && typeof result === 'object' && !Array.isArray(result) ? result : {}),
        success: false,
        changeState: 'pending-readback',
        uncertainState: true,
        lockState: 'HELD_UNCERTAIN',
        eventId: event.eventId
      };
    }

    if (result.success === false) {
      if (result.result?.dispatched === false && !result.result?.accepted && !result.result?.uncertainState &&
          !result.uncertainState && !result.result?.rolledBack && !result.result?.writeConfirmed) {
        engine.transaction(db, () => {
          db.prepare("UPDATE intents SET state='rejected' WHERE id=? AND state='pending'").run(event.eventId);
        });
        return { ...result, dispatched: false, eventId: event.eventId };
      }
      if (result?.result?.uncertainState === true) {
        markIntentUncertain(engine, db, event.eventId, {
          kind: 'backend-uncertain',
          reason: String(result.message || 'Remote backend reported uncertain state'),
          observedSha256: typeof result.result?.observedSha256 === 'string' ? result.result.observedSha256.toLowerCase() : null
        });
        return {
          ...result,
          success: false,
          changeState: 'pending-readback',
          uncertainState: true,
          lockState: 'HELD_UNCERTAIN',
          eventId: event.eventId
        };
      }
      if (result?.result?.rolledBack) {
        if (event.before) {
          const check = await verifyRemoteRawHash(engine, client, session, args.site_id, args.remote_path);
          if (check.exists === true && check.sha256 === event.before.toLowerCase() && !check.hasRevision) {
            const rollback = engine.transaction(db, () => {
              const cur = db.prepare('SELECT state FROM intents WHERE id=?').get(event.eventId);
              if (!cur || cur.state !== 'pending') {
                throw new Error('Stale rollback rejected; intent ' + event.eventId + ' is already ' + (cur?.state || 'missing'));
              }
              const rb = engine.eventBody(identity, { ...event, eventId: event.eventId + '.rollback', kind: 'rollback', after: event.before, before: event.after });
              const receipt = engine.recordObservation(db, rb);
              db.prepare("UPDATE intents SET state='rolled-back' WHERE id=? AND state='pending'").run(event.eventId);
              return receipt;
            });
            return { ...result, changeState: 'rolled-back', changeReceipt: rollback };
          }
        } else if (args.expected_sha256 === 'absent' && await fileAbsentVerified()) {
          const rollback = engine.transaction(db, () => {
            const cur = db.prepare('SELECT state FROM intents WHERE id=?').get(event.eventId);
            if (!cur || cur.state !== 'pending') {
              throw new Error('Stale rollback rejected; intent ' + event.eventId + ' is already ' + (cur?.state || 'missing'));
            }
            const rb = engine.eventBody(identity, { ...event, eventId: event.eventId + '.rollback', kind: 'rollback', after: null, before: event.after });
            const receipt = engine.recordObservation(db, rb);
            db.prepare("UPDATE intents SET state='rolled-back' WHERE id=? AND state='pending'").run(event.eventId);
            return receipt;
          });
          return { ...result, changeState: 'rolled-back', rolledBackToAbsent: true, changeReceipt: rollback };
        }
        markIntentUncertain(engine, db, event.eventId, {
          kind: 'unverified-rollback',
          reason: 'Backend reported rollback but live readback did not confirm prior state'
        });
        return {
          ...result,
          success: false,
          changeState: 'pending-readback',
          uncertainState: true,
          lockState: 'HELD_UNCERTAIN',
          eventId: event.eventId
        };
      }
      if (result?.result?.accepted === true && result?.result && Object.prototype.hasOwnProperty.call(result.result, 'revision') && result.result.revision !== undefined) {
        const rr = result.result;
        if (!isValidRevision(rr.revision)) {
          markIntentUncertain(engine, db, event.eventId, {
            kind: 'invalid-revision',
            reason: 'Malformed writer revision in accepted remote response',
            receiptRevision: rr.revision ?? null
          });
          return {
            ...result,
            success: false,
            changeState: 'pending-readback',
            uncertainState: true,
            lockState: 'HELD_UNCERTAIN',
            eventId: event.eventId
          };
        }
        if (Object.prototype.hasOwnProperty.call(rr, 'readbackRevision') && rr.readbackRevision !== undefined) {
          if (!isValidRevision(rr.readbackRevision) || rr.readbackRevision !== rr.revision) {
            markIntentUncertain(engine, db, event.eventId, {
              kind: 'revision-conflict',
              reason: 'Conflicting writer revision in accepted remote response',
              receiptRevision: rr.revision,
              readbackRevision: rr.readbackRevision
            });
            return {
              ...result,
              success: false,
              changeState: 'pending-readback',
              uncertainState: true,
              lockState: 'HELD_UNCERTAIN',
              eventId: event.eventId
            };
          }
        }
        markIntentAckedPendingReadback(engine, db, event.eventId, rr.revision);
        return {
          ...result,
          success: false,
          changeState: 'pending-readback',
          acknowledgedRevision: rr.revision,
          eventId: event.eventId
        };
      }
      if (event.before !== null && after !== null && event.before.toLowerCase() === after) {
        markIntentUncertain(engine, db, event.eventId, {
          kind: 'ambiguous-unchanged-bytes',
          reason: 'Remote write returned success=false where target hash equals before hash without writer revision proof'
        });
      } else {
        markIntentUncertain(engine, db, event.eventId, {
          kind: 'unacknowledged-transport-failure',
          reason: 'Remote write returned success=false without verified rollback or writer revision; hash equality alone cannot prove ownership'
        });
      }
      return {
        ...result,
        success: false,
        changeState: 'pending-readback',
        uncertainState: true,
        lockState: 'HELD_UNCERTAIN',
        eventId: event.eventId
      };
    }

    const contradictions = findReceiptContradictions(result, result.result);
    if (contradictions.length > 0) {
      markIntentUncertain(engine, db, event.eventId, {
        kind: 'contradictory-receipt',
        reason: 'Remote success receipt contained contradictory flag(s): ' + contradictions.join(', '),
        contradictoryFlags: contradictions,
        observedSha256: typeof result.result?.sha256 === 'string' && isValidSha256(result.result.sha256)
          ? result.result.sha256.toLowerCase()
          : null
      });
      throw new Error('Contradictory remote receipt (' + contradictions.join(', ') + '); destination locked pending audited reconciliation. Receipt ' + event.eventId);
    }

    let acknowledgedRevision;
    if (isText || isUpload || isCopy) {
      const rr = result.result;
      if (!rr || typeof rr !== 'object' || Array.isArray(rr) || rr.verified !== true || !isValidSha256(rr.sha256) || rr.sha256.toLowerCase() !== after) {
        markIntentUncertain(engine, db, event.eventId, {
          kind: 'unconfirmed-receipt',
          reason: 'Remote receipt missing verified flag or intended sha256',
          observedSha256: typeof rr?.sha256 === 'string' ? rr.sha256.toLowerCase() : null
        });
        throw new Error('Remote receipt does not match intended bytes; pending ' + event.eventId);
      }
      const hasReceiptRev = Object.prototype.hasOwnProperty.call(rr, 'revision') && rr.revision !== undefined;
      const hasReadbackRev = Object.prototype.hasOwnProperty.call(rr, 'readbackRevision') && rr.readbackRevision !== undefined;
      if ((hasReceiptRev && !isValidRevision(rr.revision)) || (hasReadbackRev && !isValidRevision(rr.readbackRevision))) {
        markIntentUncertain(engine, db, event.eventId, {
          kind: 'invalid-revision',
          reason: 'Malformed writer revision in remote receipt',
          receiptRevision: rr.revision ?? null,
          readbackRevision: rr.readbackRevision ?? null
        });
        throw new Error('Malformed writer revision in remote receipt; pending ' + event.eventId);
      }
      if (hasReceiptRev && hasReadbackRev && rr.revision !== rr.readbackRevision) {
        markIntentUncertain(engine, db, event.eventId, {
          kind: 'revision-conflict',
          reason: 'Conflicting writer revision in remote receipt',
          receiptRevision: rr.revision,
          readbackRevision: rr.readbackRevision,
          observedSha256: rr.sha256.toLowerCase()
        });
        throw new Error('Conflicting writer revision in remote receipt; pending ' + event.eventId);
      }
      if (hasReceiptRev !== hasReadbackRev) {
        markIntentUncertain(engine, db, event.eventId, {
          kind: 'incomplete-revision-proof',
          reason: 'Remote receipt omitted matching revision or readbackRevision',
          receiptRevision: rr.revision ?? null,
          readbackRevision: rr.readbackRevision ?? null,
          observedSha256: rr.sha256.toLowerCase()
        });
        throw new Error('Incomplete writer revision proof in remote receipt; pending ' + event.eventId);
      }
      if (hasReceiptRev) acknowledgedRevision = rr.revision;
    } else {
      if (!await directoryVerified()) {
        markIntentUncertain(engine, db, event.eventId, {
          kind: 'unconfirmed-directory',
          reason: 'Remote directory listing did not confirm operation'
        });
        throw new Error('Remote directory state is unconfirmed; pending ' + event.eventId);
      }
    }
    const observed = {
      ...intent.event,
      ...(acknowledgedRevision !== undefined ? { acknowledgedRevision } : {}),
      readback: {
        verified: true,
        sha256: after,
        previousSha256: result.result?.previousSha256 || null,
        ...(acknowledgedRevision !== undefined ? { revision: acknowledgedRevision } : {})
      }
    };
    const changeReceipt = engine.transaction(db, () => {
      const cur = db.prepare('SELECT state FROM intents WHERE id=?').get(event.eventId);
      if (!cur || cur.state !== 'pending') {
        throw new Error('Stale remote response rejected; intent ' + event.eventId + ' is already ' + (cur?.state || 'missing'));
      }
      return engine.finishIntent(db, observed);
    });
    return { ...result, changeReceipt };
  } finally {
    if (activeHostMutations.get(inFlightKey) === args.event_id) {
      activeHostMutations.delete(inFlightKey);
    }
  }
}

export async function reconcileHostIntent(client, session, args) {
  if (!args || typeof args !== 'object') throw new Error('Reconciliation arguments are required');
  if (typeof args.site_id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(args.site_id)) {
    throw new Error('Invalid site_id for reconciliation');
  }
  if (typeof args.event_id !== 'string' || !/^[A-Za-z0-9._:-]{6,128}$/.test(args.event_id)) {
    throw new Error('Invalid event_id for reconciliation');
  }
  if (!['confirm-verified', 'rolled-back', 'cleared-by-audit'].includes(args.resolution)) {
    throw new Error('Invalid reconciliation resolution');
  }
  const actor = typeof args.actor === 'string' ? args.actor.trim() : '';
  const reason = typeof args.reason === 'string' ? args.reason.trim() : '';
  if (!actor || !reason) {
    throw new Error('Audited reconciliation requires non-empty actor and reason');
  }
  const journalPath = client.journalRoot || path.join(path.resolve(client.root), 'host-journals', safeSiteKey(args.site_id));
  const inFlightKey = hostInFlightKey(journalPath, client.destination || args.site_id);
  if (activeHostMutations.has(inFlightKey)) {
    throw new Error('Destination operation already in flight: ' + activeHostMutations.get(inFlightKey));
  }
  activeHostMutations.set(inFlightKey, `reconcile:${args.event_id}`);
  try {
    const engine = await changeEngine();
    const journalRoot = client.journalRoot || destinationJournalRoot(client.root, args.site_id);
    const db = engine.openStore(journalRoot);
    const stream = 'host:' + (client.destination || args.site_id);
    const row = db.prepare('SELECT body, state FROM intents WHERE id=? AND stream=?').get(args.event_id, stream);
    if (!row) throw new Error('Intent not found for reconciliation: ' + args.event_id);
    if (!['pending', 'uncertain', 'conflict'].includes(row.state)) {
      throw new Error(`Intent ${args.event_id} is not unresolved (state=${row.state})`);
    }
    const intentEvent = JSON.parse(row.body);
    const priorOutcome = intentEvent.hostOutcome || intentEvent.lastHostOutcome || null;
    const hasConflictProvenance = Boolean(
      intentEvent.hostOutcome?.kind ||
      intentEvent.lastHostOutcome?.kind ||
      (Array.isArray(intentEvent.conflictHistory) && intentEvent.conflictHistory.length > 0)
    );
    const intentIdentity = { projectId: intentEvent.projectId, worktreeId: intentEvent.worktreeId };

    async function directoryVerified() {
      const remote = path.posix.normalize(intentEvent.path);
      const parent = path.posix.dirname(remote);
      const listed = await client.request(session, '/api/action', { action: 'access_ftp_list', siteId: args.site_id, remotePath: parent === '.' ? '' : parent });
      if (!Array.isArray(listed?.items)) return false;
      const entries = listed.items;
      const entry = entries.find(item => item.name === path.posix.basename(remote));
      return listed?.success === true && !listed.truncated && !(listed.count > entries.length) && (intentEvent.kind === 'delete' ? !entry : entry?.directory === true);
    }

    async function fileAbsentVerified() {
      const remote = path.posix.normalize(intentEvent.path);
      const parent = path.posix.dirname(remote);
      const listed = await client.request(session, '/api/action', { action: 'access_ftp_list', siteId: args.site_id, remotePath: parent === '.' ? '' : parent });
      if (!Array.isArray(listed?.items)) return false;
      const entries = listed.items;
      const entry = entries.find(item => item.name === path.posix.basename(remote));
      return listed?.success === true && !listed.truncated && !(listed.count > entries.length) && !entry;
    }

    if (args.resolution === 'confirm-verified') {
      const hasAckedOwnership =
        intentEvent.dispatchPhase === 'acked-pending-readback' &&
        intentEvent.acknowledgedRevision !== undefined &&
        isValidRevision(intentEvent.acknowledgedRevision);
      const ackRev = hasAckedOwnership ? intentEvent.acknowledgedRevision : undefined;
      let check = null;
      let liveMatchesAckedRevision = false;
      if (intentEvent.after !== null) {
        check = await verifyRemoteRawHash(engine, client, session, args.site_id, intentEvent.path);
        if (check.exists !== true || check.sha256 !== intentEvent.after.toLowerCase()) {
          throw new Error('Live remote readback does not match intended bytes');
        }
        liveMatchesAckedRevision = Boolean(hasAckedOwnership && check.hasRevision && check.revisionValid && check.revision === ackRev);
        const requiresOverride = hasConflictProvenance || row.state !== 'pending' || !liveMatchesAckedRevision;
        if (hasAckedOwnership && !liveMatchesAckedRevision && args.acknowledge_ownership_override !== true) {
          markIntentUncertain(engine, db, args.event_id, {
            kind: 'revision-ownership-unproven',
            reason: 'Live remote readback did not match persisted acknowledged write revision during reconciliation',
            expectedRevision: ackRev,
            observedRevision: check.revision ?? null,
            observedSha256: check.sha256 ?? null
          });
          throw new Error('Ownership override acknowledgement is required: live remote readback did not prove persisted acknowledged revision ' + ackRev);
        }
        if (requiresOverride) {
          if (args.acknowledge_ownership_override !== true) {
            throw new Error('Ownership override acknowledgement is required to confirm a conflicted, uncertain, ambiguous, or unverified intent');
          }
          if (check.hasRevision) {
            if (!isValidRevision(args.expected_revision) || !check.revisionValid || check.revision !== args.expected_revision) {
              throw new Error('Matching expected_revision is required for audited confirmation');
            }
          } else {
            if (args.expected_revision !== undefined) {
              throw new Error('Remote did not report a writer revision matching expected_revision');
            }
            if (!isValidSha256(args.expected_sha256) || args.expected_sha256.toLowerCase() !== intentEvent.after.toLowerCase()) {
              throw new Error('Matching expected_sha256 attestation is required for audited confirmation without remote revision');
            }
          }
        } else if (args.expected_revision !== undefined && args.expected_revision !== check.revision) {
          throw new Error('Matching expected_revision is required for audited confirmation');
        }
      } else {
        const requiresOverride = hasConflictProvenance || row.state !== 'pending' || !hasAckedOwnership;
        if (!await directoryVerified()) {
          throw new Error('Live remote directory listing does not confirm operation');
        }
        if (requiresOverride && args.acknowledge_ownership_override !== true) {
          throw new Error('Ownership override acknowledgement is required to confirm a conflicted or ambiguous intent');
        }
      }
      const changeReceipt = engine.transaction(db, () => {
        const cur = db.prepare('SELECT body, state FROM intents WHERE id=? AND stream=?').get(args.event_id, stream);
        if (!cur || !['pending', 'uncertain', 'conflict'].includes(cur.state)) {
          throw new Error('Intent state changed concurrently during reconciliation');
        }
        const curEvent = JSON.parse(cur.body);
        const reconciliation = {
          resolution: args.resolution,
          actor,
          reason,
          at: new Date().toISOString(),
          priorState: cur.state,
          acknowledgedOwnershipOverride: args.acknowledge_ownership_override === true,
          downgradedFromAckedRevision: hasAckedOwnership && !liveMatchesAckedRevision ? ackRev : null,
          unversionedOwnershipOverride: Boolean(check && !check.hasRevision),
          expectedRevision: args.expected_revision ?? null,
          expectedSha256: args.expected_sha256 ?? null,
          observedSha256: check ? check.sha256 : null,
          observedRevision: check?.hasRevision ? check.revision : null
        };
        const reconciledEvent = {
          ...curEvent,
          reconciliation,
          readback: {
            verified: true,
            method: 'audited-reconciliation',
            ...(check ? { sha256: check.sha256, ...(check.hasRevision ? { revision: check.revision } : {}) } : {})
          }
        };
        const receipt = engine.finishIntent(db, reconciledEvent);
        db.prepare('UPDATE intents SET body=? WHERE id=?').run(JSON.stringify(reconciledEvent), args.event_id);
        return receipt;
      });
      return { success: true, reconciled: true, resolution: args.resolution, eventId: args.event_id, state: 'confirmed', changeReceipt, priorOutcome };
    }

    if (args.resolution === 'rolled-back') {
      const check = await verifyRemoteRawHash(engine, client, session, args.site_id, intentEvent.path);
      if (intentEvent.before !== null) {
        if (check.exists !== true || check.sha256 !== intentEvent.before.toLowerCase()) {
          throw new Error('Live remote readback does not match prior bytes for rollback reconciliation');
        }
      } else {
        if (check.exists !== false || !await fileAbsentVerified()) {
          throw new Error('Live remote state does not confirm absence for rollback reconciliation');
        }
      }
      if (args.expected_revision !== undefined || check.hasRevision) {
        if (!isValidRevision(args.expected_revision) || !check.hasRevision || !check.revisionValid || check.revision !== args.expected_revision) {
          throw new Error('Matching expected_revision is required for rollback reconciliation');
        }
      }
      const changeReceipt = engine.transaction(db, () => {
        const cur = db.prepare('SELECT body, state FROM intents WHERE id=? AND stream=?').get(args.event_id, stream);
        if (!cur || !['pending', 'uncertain', 'conflict'].includes(cur.state)) {
          throw new Error('Intent state changed concurrently during reconciliation');
        }
        const curEvent = JSON.parse(cur.body);
        const reconciliation = {
          resolution: args.resolution,
          actor,
          reason,
          at: new Date().toISOString(),
          priorState: cur.state,
          expectedRevision: args.expected_revision ?? null,
          observedSha256: check.exists ? check.sha256 : 'absent',
          observedRevision: check.hasRevision ? check.revision : null
        };
        const updatedEvent = { ...curEvent, reconciliation };
        const rbEvent = {
          ...engine.eventBody(intentIdentity, {
            ...curEvent,
            eventId: curEvent.eventId + '.rollback',
            kind: 'rollback',
            before: curEvent.after,
            after: curEvent.before ?? null
          }),
          reconciliation
        };
        const receipt = engine.recordObservation(db, rbEvent);
        db.prepare("UPDATE intents SET body=?, state='rolled-back' WHERE id=? AND state IN ('pending','uncertain','conflict')")
          .run(JSON.stringify(updatedEvent), args.event_id);
        return receipt;
      });
      return { success: true, reconciled: true, resolution: args.resolution, eventId: args.event_id, state: 'rolled-back', changeReceipt, priorOutcome };
    }

    // cleared-by-audit
    const obsInput = args.observed_sha256;
    if (obsInput !== 'absent' && !(obsInput === 'directory' && client.inspect) && !isValidSha256(obsInput)) {
      throw new Error('cleared-by-audit requires observed_sha256 equal to absent or a 64-char hex sha256');
    }
    const normalizedObserved = obsInput === 'absent' ? 'absent' : obsInput.toLowerCase();
    let check = null;
    if (args.verify_remote !== false) {
      if (client.inspect) {
        const checked = await client.inspect(args.site_id, client.approvedPath || intentEvent.path);
        if (checked !== normalizedObserved || (client.secondaryPath &&
            await client.inspect(args.site_id,client.secondaryPath)!==client.secondaryObservedSha256)) {
          throw Error('Remote state changed during reconciliation');
        }
      } else {
        check = await verifyRemoteRawHash(engine, client, session, args.site_id, intentEvent.path);
        if (normalizedObserved === 'absent') {
          if (check.exists !== false || !await fileAbsentVerified()) {
            throw new Error('Live remote state does not match observed absence');
          }
          if (check.hasRevision && (!isValidRevision(args.expected_revision) || !check.revisionValid || check.revision !== args.expected_revision)) {
            throw new Error('Matching expected_revision is required when remote reports a revision');
          }
        } else {
          if (check.exists !== true || check.sha256 !== normalizedObserved) {
            throw new Error('Live remote readback does not match observed_sha256');
          }
          if (check.hasRevision || args.expected_revision !== undefined) {
            if (!isValidRevision(args.expected_revision) || !check.hasRevision || !check.revisionValid || check.revision !== args.expected_revision) {
              throw new Error('Matching expected_revision is required when remote reports a revision');
            }
          }
        }
      }
    }
    const changeReceipt = engine.transaction(db, () => {
      const cur = db.prepare('SELECT body, state FROM intents WHERE id=? AND stream=?').get(args.event_id, stream);
      if (!cur || cur.body !== row.body || !['pending', 'uncertain', 'conflict'].includes(cur.state)) {
        throw new Error('Intent state changed concurrently during reconciliation');
      }
      const curEvent = JSON.parse(cur.body);
      const reconciliation = {
        resolution: args.resolution,
        ...(client.approvedPath ? {approvedPath:client.approvedPath,lockId:client.lockId} : {}),
        ...(client.secondaryPath ? {secondaryPath:client.secondaryPath,secondaryObservedSha256:client.secondaryObservedSha256} : {}),
        actor,
        reason,
        at: new Date().toISOString(),
        priorState: cur.state,
        verifyRemote: args.verify_remote !== false,
        expectedRevision: args.expected_revision ?? null,
        observedSha256: normalizedObserved,
        observedRevision: check?.hasRevision ? check.revision : null
      };
      const updatedEvent = { ...curEvent, reconciliation };
      const recEvent = {
        ...engine.eventBody(intentIdentity, {
          ...curEvent,
          eventId: curEvent.eventId + '.reconcile',
          kind: 'reconcile',
          before: curEvent.after,
          path: client.approvedPath || curEvent.path,
          after: isValidSha256(normalizedObserved) ? normalizedObserved : null
        }),
        reconciliation
      };
      const receipt = engine.recordObservation(db, recEvent);
      db.prepare("UPDATE intents SET body=?, state='reconciled' WHERE id=? AND state IN ('pending','uncertain','conflict')")
        .run(JSON.stringify(updatedEvent), args.event_id);
      return receipt;
    });
    return { success: true, reconciled: true, resolution: args.resolution, eventId: args.event_id, state: 'reconciled', changeReceipt, priorOutcome };
  } finally {
    if (activeHostMutations.get(inFlightKey) === `reconcile:${args.event_id}`) {
      activeHostMutations.delete(inFlightKey);
    }
  }
}

/**
 * Multi-file transfer coordinator enforcing one canonical lock per destination,
 * per-file manifests, fail-closed stop on ambiguous write (e.g. file 3 timeout),
 * and guarded rollback preserving unrelated third-party edits.
 */
const destinationLocks = new Map();
export class DestinationTransferCoordinator {
  constructor() {
    this.locks = destinationLocks;
    this.batches = new Map();
  }

  static canonicalKey(destination) {
    return String(destination?.canonicalId || `${destination?.host || ''}:${destination?.root || ''}`).trim().toLowerCase();
  }

  acquireLock(canonicalKey, batchId) {
    const held = this.locks.get(canonicalKey);
    if (held) {
      throw new Error(`Destination '${canonicalKey}' is locked (${held.state}) by batch '${held.batchId}'; write refused until reconciliation.`);
    }
    this.locks.set(canonicalKey, { batchId, state: 'HELD_ACTIVE', at: new Date().toISOString() });
  }

  async executeBatch({ destination, batchId, files, transport }) {
    const key = DestinationTransferCoordinator.canonicalKey(destination);
    if (!batchId || this.batches.has(batchId)) throw new Error('Duplicate batch: reconcile existing receipt');
    if (!Array.isArray(files) || !key || key === ':') throw new Error('Invalid batch');
    for (const f of files) {
      if (!f || typeof f.remotePath !== 'string' || !f.remotePath || !isValidSha256(f.expectedSha256) || (f.beforeSha256 !== null && f.beforeSha256 !== undefined && !isValidSha256(f.beforeSha256))) {
        throw new Error('Invalid batch file entry');
      }
    }
    const manifest = files.map(f => ({
      remotePath: f.remotePath,
      beforeSha256: f.beforeSha256 == null ? null : f.beforeSha256.toLowerCase(),
      expectedSha256: f.expectedSha256.toLowerCase(),
      observedSha256: null,
      status: 'NOT_SENT'
    }));
    const batch = { batchId, destinationKey: key, state: 'IN_PROGRESS', manifest, lockState: 'HELD_ACTIVE' };
    this.acquireLock(key, batchId);
    this.batches.set(batchId, batch);
    this.transports ??= new WeakMap();
    this.transports.set(batch, transport);

    const failClosed = (item, error) => {
      item.status = 'UNKNOWN_PENDING_READBACK';
      item.error = error;
      batch.state = 'INCOMPLETE_LOCKED';
      batch.lockState = 'HELD_UNKNOWN';
      this.locks.set(key, { batchId, state: 'HELD_UNKNOWN', at: new Date().toISOString() });
      return structuredClone(batch);
    };

    for (let i = 0; i < manifest.length; i++) {
      const item = manifest[i];
      try {
        const res = await transport.writeFile(item.remotePath, files[i].bytes);
        if (!res || typeof res !== 'object' || Array.isArray(res) || res.ack !== true) {
          return failClosed(item, 'Missing or invalid write acknowledgement');
        }
        const hasRevisionField = Object.prototype.hasOwnProperty.call(res, 'revision') && res.revision !== undefined;
        if (hasRevisionField && !isValidRevision(res.revision)) {
          return failClosed(item, 'Malformed writer revision in acknowledgement');
        }
        const ackRevision = hasRevisionField ? res.revision : undefined;
        const readback = await transport.readRawHash(item.remotePath);
        if (!readback || typeof readback !== 'object' || Array.isArray(readback)) {
          return failClosed(item, 'Malformed readback response');
        }
        const observedSha = typeof readback.sha256 === 'string' ? readback.sha256.toLowerCase() : null;
        item.observedSha256 = observedSha;
        if (readback.exists !== true || observedSha !== item.expectedSha256) {
          return failClosed(item, 'Readback bytes did not match expected SHA-256');
        }
        const hasReadbackRevision = readback.revision !== undefined && readback.revision !== null && readback.revision !== '';
        if (ackRevision !== undefined) {
          if (!isValidRevision(readback.revision) || readback.revision !== ackRevision) {
            return failClosed(item, 'Conflicting or missing writer revision on readback');
          }
          item.revision = ackRevision;
          item.ownershipProven = true;
        } else {
          if (hasReadbackRevision) {
            return failClosed(item, 'Remote reported writer revision absent from acknowledgement');
          }
          item.revision = undefined;
          item.ownershipProven = false;
        }
        item.status = 'VERIFIED_NEW';
      } catch (err) {
        return failClosed(item, err?.message || String(err));
      }
    }

    batch.state = 'COMPLETED';
    batch.lockState = 'RELEASED';
    this.locks.delete(key);
    return structuredClone(batch);
  }

  async reconcileAndRollback({ batchId, transport, restoreBytesByPath }) {
    const batch = this.batches.get(batchId);
    if (!batch) throw new Error(`Unknown batch: ${batchId}`);
    if (this.transports.get(batch) !== transport || batch.state !== 'INCOMPLETE_LOCKED' || this.locks.get(batch.destinationKey)?.batchId !== batchId)
      throw new Error('No exclusive recovery lock');
    batch.state = 'RECONCILING';
    const results = [];
    let blocked = false, thirdPartyConflict = false;
    for (const item of batch.manifest) {
      const p = item.remotePath;
      if (item.status === 'NOT_SENT') continue;
      const previous = r => {
        if (item.status === 'UNKNOWN_PENDING_READBACK' && item.beforeSha256 !== null && item.beforeSha256 === item.expectedSha256) {
          return false;
        }
        return Boolean(r && typeof r === 'object' && !Array.isArray(r)) &&
          (item.beforeSha256 === null
            ? r.exists === false
            : r.exists === true && typeof r.sha256 === 'string' && r.sha256.toLowerCase() === item.beforeSha256);
      };
      try {
        const live = await transport.readRawHash(p);
        if (!live || typeof live !== 'object' || Array.isArray(live)) {
          throw new Error('Malformed live readback');
        }
        if (previous(live)) {
          results.push({ remotePath: p, action: 'ALREADY_PREVIOUS' });
          continue;
        }
        const liveSha = typeof live.sha256 === 'string' ? live.sha256.toLowerCase() : null;
        // Matching bytes alone cannot identify the writer. The adapter must
        // check the acknowledged generation and hash atomically with mutation.
        if (live.exists !== true || liveSha !== item.expectedSha256 ||
            item.status !== 'VERIFIED_NEW' || item.ownershipProven !== true ||
            !isValidRevision(item.revision) || !isValidRevision(live.revision) ||
            live.revision !== item.revision ||
            typeof transport.rollbackIfOwned !== 'function') {
          thirdPartyConflict ||= live.exists === true;
          throw new Error('Ownership unproven');
        }
        const bytes = item.beforeSha256 === null ? null : Buffer.from(restoreBytesByPath[p]);
        if (bytes && createHash('sha256').update(bytes).digest('hex') !== item.beforeSha256)
          throw new Error('Invalid backup');
        const changed = await transport.rollbackIfOwned(p, item.revision, item.expectedSha256, bytes);
        const verified = await transport.readRawHash(p);
        if (changed !== true || !previous(verified)) throw new Error('Recovery not verified');
        results.push({ remotePath: p, action: bytes ? 'RESTORED_PREVIOUS' : 'DELETED_TO_ABSENT' });
      } catch {
        blocked = true;
        results.push({ remotePath: p, action: 'PRESERVED_PENDING_REVIEW' });
      }
    }
    batch.state = blocked ? 'INCOMPLETE_LOCKED' : 'ROLLED_BACK';
    batch.lockState = blocked ? 'HELD_UNKNOWN' : 'RELEASED';
    if (!blocked) this.locks.delete(batch.destinationKey);
    return { batchId, state: batch.state, thirdPartyConflict, results };
  }
}
