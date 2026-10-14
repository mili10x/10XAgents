import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {AccountsStore} from '../runtime/accounts-store.mjs';

test('account migration keeps IDs, live SQLite WAL records and original bytes; repeated import is idempotent',async t=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'10xaccounts-'));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const source=path.join(base,'source'),dataRoot=path.join(base,'app'),profiles=path.join(source,'profiles');
  fs.mkdirSync(profiles,{recursive:true});
  const original=[{id:'codex-one',name:'First',appKind:'codex',createdAt:'2026-01-01'},{id:'agy-one',name:'Second',appKind:'antigravity'}];
  fs.writeFileSync(path.join(source,'profiles.json'),JSON.stringify(original));
  const codex=path.join(profiles,'codex-one','home','.codex');fs.mkdirSync(codex,{recursive:true});
  const auth=Buffer.from('{"tokens":{"id_token":"fixture"}}');fs.writeFileSync(path.join(codex,'auth.json'),auth);
  const config=`[mcp_servers.10x-multispace-unify]\ncommand = 'node'\nargs = ['${path.join(source,'codebase','unify','multispace-unify.mjs')}']\n[env]\nCODEX_HOME = '${codex}'\n`;
  fs.writeFileSync(path.join(codex,'config.toml'),config);
  const dbPath=path.join(codex,'history.sqlite');const live=new DatabaseSync(dbPath);
  live.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE history (name TEXT); INSERT INTO history VALUES (\'kept\');');
  const agy=path.join(profiles,'agy-one','home','.gemini');fs.mkdirSync(agy,{recursive:true});fs.writeFileSync(path.join(agy,'settings.json'),'{}');
  const orphan=path.join(profiles,'orphan','home');fs.mkdirSync(orphan,{recursive:true});fs.writeFileSync(path.join(orphan,'history.txt'),'keep');
  const internal=path.join(agy,'owned-link');fs.symlinkSync(orphan,internal,process.platform==='win32'?'junction':'dir');
  const store=new AccountsStore({core:{dataRoot,storageRoot:path.join(dataRoot,'accounts'),state:{tasks:[]}},nativeBridge:null});
  const sourceAuth=fs.readFileSync(path.join(codex,'auth.json'));
  assert.equal(store.import({sourceRoot:source}).migration.status,'copying');
  await store.pending;
  assert.equal(store.snapshot().migration.status,'completed',store.snapshot().migration.error);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dataRoot,'accounts','profiles.json'),'utf8')),original);
  assert.deepEqual(fs.readFileSync(path.join(dataRoot,'accounts','profiles','codex-one','home','.codex','auth.json')),auth);
  assert.deepEqual(fs.readFileSync(path.join(codex,'auth.json')),sourceAuth);
  const migratedConfig=fs.readFileSync(path.join(dataRoot,'accounts','profiles','codex-one','home','.codex','config.toml'),'utf8');
  assert.equal(migratedConfig.includes(source),false);
  assert.match(migratedConfig,/runtime[\\/]multispace-unify\.mjs/);
  assert.match(migratedConfig,/10xaccounts-.*accounts[\\/]profiles[\\/]codex-one/);
  assert.equal(fs.readFileSync(path.join(codex,'config.toml'),'utf8'),config);
  const migrated=new DatabaseSync(path.join(dataRoot,'accounts','profiles','codex-one','home','.codex','history.sqlite'),{readOnly:true});
  assert.equal(migrated.prepare('SELECT name FROM history').get().name,'kept');migrated.close();live.close();
  assert.equal(fs.realpathSync(path.join(dataRoot,'accounts','profiles','agy-one','home','.gemini','owned-link')).toLowerCase(),path.join(dataRoot,'accounts','profiles','orphan','home').toLowerCase());
  assert.equal(store.import({sourceRoot:source}).migration.status,'completed');
  assert.equal(store.snapshot().count,2);
  await store.close();
});

test('import rejects overlapping source and existing account conflicts without rewriting account records',async t=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'10xaccounts-conflict-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const root=path.join(base,'data'),source=path.join(base,'source');fs.mkdirSync(source);
  fs.writeFileSync(path.join(source,'profiles.json'),JSON.stringify([{id:'duplicate',name:'Old',appKind:'codex'}]));
  const store=new AccountsStore({core:{dataRoot:root,storageRoot:path.join(root,'accounts'),state:{tasks:[]}},nativeBridge:null});
  fs.writeFileSync(store.registryFile,JSON.stringify([{id:'duplicate',name:'Current',appKind:'codex'}]));
  assert.throws(()=>store.import({sourceRoot:source}),/تکراری/);
  assert.throws(()=>store.import({sourceRoot:root}),/مبدأ و مقصد/);
  assert.equal(JSON.parse(fs.readFileSync(store.registryFile,'utf8'))[0].name,'Current');await store.close();
});

test('a real model-catalog probe receipt survives restart without claiming fresh health',async t=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'10xaccounts-probe-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const root=path.join(base,'accounts');fs.mkdirSync(root);fs.writeFileSync(path.join(root,'profiles.json'),JSON.stringify([{id:'codex-one',name:'First',appKind:'codex'}]));
  const core={dataRoot:base,storageRoot:root,state:{tasks:[]},engine:{getProfile:id=>({id,appKind:'codex'})}};
  const conversations={models:async()=>({available:true,models:[{model:'fixture-model'}]})};
  const first=new AccountsStore({core,conversations,nativeBridge:null});
  const result=await first.action({action:'account_probe',profileId:'codex-one'});
  assert.equal(result.available,true);await first.close();
  const reopened=new AccountsStore({core,conversations,nativeBridge:null});
  assert.deepEqual(reopened.snapshot().probes,[result]);await reopened.close();
});
