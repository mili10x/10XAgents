import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {DatabaseSync,backup} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {ActionError} from './orchestrator.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex'),stamp=()=>new Date().toISOString();
const demand=(v,m)=>{if(!v)throw new ActionError(m,409);};
const idValid=id=>typeof id==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id);
const kinds=new Set(['codex','antigravity','antigravity-ide']);
function atomic(file,value){fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=file+'.'+randomUUID()+'.tmp';fs.writeFileSync(tmp,JSON.stringify(value,null,2));fs.renameSync(tmp,file);}
function registry(file){const value=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));demand(Array.isArray(value)&&value.length<=100,'فهرست حساب‌ها معتبر نیست.');const seen=new Set();for(const p of value){demand(idValid(p.id)&&kinds.has(p.appKind)&&typeof p.name==='string'&&!seen.has(p.id),'شناسه یا نوع حساب معتبر نیست.');seen.add(p.id);}return value;}
function under(file,root){const left=path.resolve(file).toLowerCase(),right=path.resolve(root).toLowerCase();return left===right||left.startsWith(right+path.sep);}
function rebaseManagedConfig(value,source,owned){
  const runtimeScript=path.join(path.dirname(fileURLToPath(import.meta.url)),'multispace-unify.mjs');
  const oldScript=path.join(source,'codebase','unify','multispace-unify.mjs');
  let updated=value;
  for(const [from,to] of [[oldScript,runtimeScript],[oldScript.replaceAll('\\','/'),runtimeScript.replaceAll('\\','/')],[source,owned],[source.replaceAll('\\','/'),owned.replaceAll('\\','/')]])updated=updated.replaceAll(from,to);
  demand(!updated.includes(source)&&!updated.includes(source.replaceAll('\\','/')),'مسیر وابسته به مبدأ در تنظیمات Codex باقی ماند.');
  return updated;
}

export class AccountsStore {
  constructor({core,nativeBridge,conversations,dataRoot}){this.core=core;this.native=nativeBridge;this.conversations=conversations;this.dataRoot=path.resolve(core.dataRoot||dataRoot);this.root=path.resolve(core.storageRoot||path.join(this.dataRoot,'accounts'));this.jobsRoot=path.join(this.dataRoot,'account-migrations');fs.mkdirSync(this.root,{recursive:true});fs.mkdirSync(this.jobsRoot,{recursive:true});this.registryFile=path.join(this.root,'profiles.json');if(!fs.existsSync(this.registryFile))atomic(this.registryFile,[]);this.probesFile=path.join(this.dataRoot,'account-probes.json');this.probes=fs.existsSync(this.probesFile)?JSON.parse(fs.readFileSync(this.probesFile,'utf8')):[];demand(Array.isArray(this.probes),'سوابق بررسی اتصال حساب‌ها معتبر نیست.');this.pending=null;this.closed=false;this.statusFile=path.join(this.jobsRoot,'current.json');this.status=fs.existsSync(this.statusFile)?JSON.parse(fs.readFileSync(this.statusFile,'utf8')):null;if(this.status&&['copying','verifying','committing'].includes(this.status.status)){this.status.status='interrupted';this.status.error='انتقال متوقف شده؛ دادهٔ اولیه و staging حفظ شده‌اند. بررسی یا شروع مجدد لازم است.';this.save();}}
  save(){if(this.status)atomic(this.statusFile,this.status);}
  snapshot(){return {independent:true,root:this.root,count:registry(this.registryFile).length,nativeAvailable:!!this.native,probes:this.probes,migration:this.status?{id:this.status.id,status:this.status.status,files:this.status.files,bytes:this.status.bytes,profiles:this.status.profiles,error:this.status.error||null,startedAt:this.status.startedAt,completedAt:this.status.completedAt}:null};}
  recordProbe(value){this.probes=[...this.probes.filter(p=>p.profileId!==value.profileId),value].slice(-100);atomic(this.probesFile,this.probes);return value;}
  active(profileId){return this.core.state.tasks.some(t=>!t.readOnly&&t.profileId===profileId&&['preparing','running','unknown_delivery'].includes(t.status));}
  async action(input){
    demand(!this.closed,'مدیریت حساب‌ها بسته شده است.');
    if(input.action==='account_import')return this.import(input);
    if(input.action==='account_overview'){demand(this.native,'کنترلر حساب ویندوز در دسترس نیست.');return this.native.call('get_overview',{});}
    if(input.action==='account_probe'){
      demand(idValid(input.profileId)&&registry(this.registryFile).some(p=>p.id===input.profileId),'حساب یافت نشد.');
      const profile=this.core.engine.getProfile(input.profileId),at=stamp();
      if(profile.appKind==='codex'){
        const result=await this.conversations.models(profile.id);
        const count=Array.isArray(result.models)?result.models.length:0;
        return this.recordProbe({profileId:profile.id,at,available:result.available===true&&count>0,source:'Codex model/list',models:count,error:result.error||(count?'':'فهرست مدل خالی برگشت.')});
      }
      try{
        await this.core.engine.agyRpc(profile,'GetUserStatus',{metadata:{ideName:'antigravity',extensionName:'antigravity',ideVersion:'unknown',locale:'en'}});
        const config=await this.core.engine.agyRpc(profile,'GetCascadeModelConfigData',{});
        const model=config.defaultOverrideModelConfig?.modelOrAlias;
        demand(!!model,'پیکربندی مدل از حساب برنگشت.');
        return this.recordProbe({profileId:profile.id,at,available:true,source:'Antigravity GetUserStatus + GetCascadeModelConfigData',model});
      }catch(error){return this.recordProbe({profileId:profile.id,at,available:false,source:'Antigravity live RPC',error:String(error.message).replace(/https?:\/\/\S+/g,'[url]').slice(0,300)});}
    }
    demand(!this.pending,'انتقال حساب‌ها هنوز در حال انجام است.');demand(this.native,'کنترلر حساب ویندوز در دسترس نیست.');
    const allowed={account_save:'save_profile',account_login:'isolated_oauth_login',account_launch:'launch_profile',account_focus:'focus_profile',account_stop:'stop_profile',account_folder:'open_folder'};
    const action=allowed[input.action];demand(action,'عملیات حساب پشتیبانی نمی‌شود.');
    if(action==='save_profile'){
      const p=input.profile;demand(p&&typeof p.name==='string'&&p.name.trim().length>0&&p.name.length<=100&&kinds.has(p.appKind),'نام و نوع حساب معتبر لازم است.');demand(!p.id||idValid(p.id),'شناسهٔ حساب معتبر نیست.');const existing=registry(this.registryFile).find(a=>a.id===p.id);demand(!existing||existing.appKind===p.appKind,'نوع حساب موجود را تغییر ندهید.');demand(!p.id||!this.active(p.id),'حساب در یک تسک فعال است.');
      return this.native.call(action,{profile:{...existing,id:p.id||'',name:p.name.trim(),appKind:p.appKind,colorHex:existing?.colorHex||'#dea278',accountHint:existing?.accountHint||'',notes:typeof p.notes==='string'?p.notes.slice(0,2000):existing?.notes||'',defaultWorkspace:existing?.defaultWorkspace||path.join(this.dataRoot,'workspaces'),shareSkillsAndMcp:existing?.shareSkillsAndMcp??false}});
    }
    demand(idValid(input.profileId)&&registry(this.registryFile).some(p=>p.id===input.profileId),'حساب یافت نشد.');demand(!['stop_profile','isolated_oauth_login'].includes(action)||!this.active(input.profileId),'ابتدا کار فعال این حساب را تمام کنید.');const result=await this.native.call(action,{profileId:input.profileId});if(action==='isolated_oauth_login'){this.probes=this.probes.filter(p=>p.profileId!==input.profileId);atomic(this.probesFile,this.probes);}return result;
  }
  import(input){
    demand(!this.pending,'یک انتقال در حال انجام است.');demand(typeof input.sourceRoot==='string'&&path.isAbsolute(input.sourceRoot),'مسیر کامل داده‌های قبلی را انتخاب کنید.');
    const source=fs.realpathSync(input.sourceRoot);demand(source.toLowerCase()!==this.root.toLowerCase()&&!under(this.root,source)&&!under(source,this.root),'مسیر مبدأ و مقصد باید مستقل باشند.');
    const file=path.join(source,'profiles.json'),profiles=registry(file),signature=hash(fs.readFileSync(file));
    if(this.status?.status==='completed'&&this.status.sourceRoot===source&&this.status.signature===signature)return this.snapshot();
    const existing=registry(this.registryFile);demand(!profiles.some(p=>existing.some(e=>e.id===p.id)),'شناسهٔ حساب تکراری است؛ هیچ حساب موجودی بازنویسی نشد.');
    demand(!this.status||!['failed','interrupted'].includes(this.status.status)||!this.status.activatedFolders?.length,'انتقال قبلی پس از شروع فعال‌سازی قطع شده است؛ پوشه‌های ثبت‌شده باید بررسی شوند.');
    const id=randomUUID(),stage=path.join(this.jobsRoot,id,'staging');fs.mkdirSync(stage,{recursive:true});this.status={id,status:'copying',sourceRoot:source,signature,profiles:profiles.length,files:0,bytes:0,startedAt:stamp(),stage};this.save();
    this.pending=this.copy(source,stage,profiles,existing).catch(error=>{this.status.status='failed';this.status.error='انتقال کامل نشد؛ مبدأ و staging حفظ شده‌اند. '+String(error.message).slice(0,500);this.save();}).finally(()=>this.pending=null);return this.snapshot();
  }
  async copy(source,stage,profiles,existing){
    const records=[],links=[],activated=[],activatedFiles=[],displacedFiles=[],createdLinks=[],registrySignature=hash(fs.readFileSync(this.registryFile));let lastSave=Date.now();
    const copyFile=async(src,dst,relative)=>{
      fs.mkdirSync(path.dirname(dst),{recursive:true});let first;try{const fd=fs.openSync(src,'r');try{first=Buffer.alloc(16);fs.readSync(fd,first,0,16,0);}finally{fs.closeSync(fd);}}catch(error){throw new Error('فایل قابل خواندن نیست: '+relative+' ('+error.code+')');}
      if(first.toString('utf8')==='SQLite format 3\u0000'){
        let db,dest;try{db=new DatabaseSync(src,{readOnly:true});db.exec('PRAGMA busy_timeout=5000; BEGIN');const schema=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();await backup(db,dst);dest=new DatabaseSync(dst,{readOnly:true});demand(dest.prepare('PRAGMA quick_check').get().quick_check==='ok','پایگاه دادهٔ منتقل‌شده سالم نیست: '+relative);for(const {name} of schema){const q='SELECT count(*) AS n FROM "'+name.replaceAll('"','""')+'"';demand(db.prepare(q).get().n===dest.prepare(q).get().n,'شمار رکوردهای انتقال‌یافته متفاوت است: '+relative);}records.push({path:relative,kind:'sqlite-snapshot',sha256:hash(fs.readFileSync(dst)),tables:schema.length});}finally{dest?.close();try{db?.exec('ROLLBACK');}catch{}db?.close();}
      }else{const bytes=fs.readFileSync(src);if(/(?:auth|token|creds).*\.json$/i.test(path.basename(src))&&bytes.length){try{JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));}catch{throw new Error('فایل ورود در حال تغییر یا نامعتبر است: '+relative);}}fs.writeFileSync(dst,bytes);const digest=hash(bytes);demand(hash(fs.readFileSync(dst))===digest,'هش فایل منتقل‌شده متفاوت است: '+relative);records.push({path:relative,kind:'file',sha256:digest});}
      this.status.files++;this.status.bytes+=fs.statSync(dst).size;if(Date.now()-lastSave>750){this.save();lastSave=Date.now();await new Promise(r=>setTimeout(r,0));}
    };
    const walk=async(src,dst,relative)=>{for(const entry of fs.readdirSync(src,{withFileTypes:true})){const from=path.join(src,entry.name),to=path.join(dst,entry.name),rel=path.join(relative,entry.name);
      if(/^(?:running\.pid|ls-endpoint.*\.json|Singleton.*|language_server\.log)$/i.test(entry.name)){
        if(entry.isFile())await copyFile(from,path.join(stage,'retained-runtime-state',rel),path.join('retained-runtime-state',rel));
        else links.push({path:path.join('retained-runtime-state',rel),target:'runtime-marker',retained:true});
        continue;
      }
      if(entry.isSymbolicLink()){
        const target=fs.realpathSync(from),mapped=under(target,source)?path.join(this.root,path.relative(source,target)):target;
        demand(!under(mapped,source),'پیوند قدیمی قابل انتقال نیست.');
        if(!under(target,source)){
          const safe=target.toLowerCase().includes(path.join('Users',process.env.USERNAME||'milad').toLowerCase())&&[path.sep+'.codex'+path.sep,path.sep+'.gemini'+path.sep].some(fragment=>target.toLowerCase().includes(fragment.toLowerCase()));
          demand(safe,'پیوند خارجیِ ناشناخته نیازمند بررسی است: '+rel);
        }
        demand(fs.statSync(from).isDirectory(),'پیوند فایل باید جداگانه بررسی شود: '+rel);
        links.push({path:rel,target:mapped});continue;
      }
      if(entry.isDirectory()){fs.mkdirSync(to,{recursive:true});await walk(from,to,rel);}
      else if(entry.isFile()){if(/-(?:wal|shm)$/i.test(entry.name)&&fs.existsSync(from.replace(/-(?:wal|shm)$/i,'')))continue;await copyFile(from,to,rel);}
    }};
    try{
      // Preserve orphan profile folders too; they can contain history outside the active registry.
      const sourceProfiles=path.join(source,'profiles');fs.mkdirSync(path.join(stage,'profiles'),{recursive:true});await walk(sourceProfiles,path.join(stage,'profiles'),'profiles');
      for(const name of ['quota_cache.json','unify-state.db'])if(fs.existsSync(path.join(source,name)))await copyFile(path.join(source,name),path.join(stage,name),name);
      for(const profile of profiles.filter(p=>p.appKind==='codex')){
        const relative=path.join('profiles',profile.id,'home','.codex','config.toml'),file=path.join(stage,relative);
        if(!fs.existsSync(file))continue;
        const previous=fs.readFileSync(file,'utf8'),updated=rebaseManagedConfig(previous,source,this.root);
        if(updated!==previous){fs.writeFileSync(file,updated,'utf8');const record=records.find(r=>r.path===relative);demand(record,'تنظیمات Codex در فهرست انتقال نیست.');record.sourceSha256=record.sha256;record.sha256=hash(fs.readFileSync(file));record.kind='rebased-config';}
      }
      demand(hash(fs.readFileSync(path.join(source,'profiles.json')))===this.status.signature,'فهرست حساب‌ها هنگام انتقال تغییر کرد.');this.status.status='verifying';this.save();
      for(const r of records)demand(hash(fs.readFileSync(path.join(stage,r.path)))===r.sha256,'بازخوانی فایل منتقل‌شده ناموفق بود: '+r.path);
      this.status.status='committing';this.save();fs.mkdirSync(path.join(this.root,'profiles'),{recursive:true});
      const stagedEntries=fs.readdirSync(path.join(stage,'profiles'));
      for(const entry of stagedEntries)demand(!fs.existsSync(path.join(this.root,'profiles',entry)),'پوشهٔ حساب در مقصد از قبل موجود است؛ بازنویسی نشد.');
      for(const name of ['quota_cache.json','unify-state.db'])if(fs.existsSync(path.join(stage,name))&&fs.existsSync(path.join(this.root,name)))demand(name==='quota_cache.json'&&existing.length===0,'سابقهٔ مقصد از قبل موجود است؛ بازنویسی نشد.');
      demand(hash(fs.readFileSync(this.registryFile))===registrySignature,'فهرست حساب‌های مقصد تغییر کرده است.');
      if(fs.existsSync(path.join(stage,'quota_cache.json'))&&fs.existsSync(path.join(this.root,'quota_cache.json'))){
        const from=path.join(this.root,'quota_cache.json'),to=path.join(stage,'retained-existing-files','quota_cache.json');
        fs.mkdirSync(path.dirname(to),{recursive:true});fs.renameSync(from,to);displacedFiles.push({from,to});
      }
      for(const entry of stagedEntries){const dest=path.join(this.root,'profiles',entry);fs.renameSync(path.join(stage,'profiles',entry),dest);activated.push(dest);}
      for(const link of links.filter(l=>!l.retained)){const destination=path.join(this.root,link.path);fs.mkdirSync(path.dirname(destination),{recursive:true});demand(!fs.existsSync(destination),'پیوند مقصد از قبل موجود است: '+link.path);fs.symlinkSync(link.target,destination,process.platform==='win32'?'junction':'dir');createdLinks.push(destination);}
      for(const name of ['quota_cache.json','unify-state.db'])if(fs.existsSync(path.join(stage,name))){const dest=path.join(this.root,name);fs.renameSync(path.join(stage,name),dest);activatedFiles.push(dest);}
      atomic(path.join(this.jobsRoot,this.status.id,'manifest.json'),{profiles:profiles.map(p=>({id:p.id,appKind:p.appKind})),files:records,links,sourceRetained:true,retainedExistingCache:displacedFiles.length>0});
      // Registry activation is the last step. No account is visible before all data is verified.
      atomic(this.registryFile,[...existing,...profiles]);this.status.status='completed';this.status.completedAt=stamp();this.status.links=links.length;this.save();
    }catch(error){
      // Reverse only paths this migration just created. Never remove source or pre-existing data.
      try{for(const link of createdLinks.reverse())fs.unlinkSync(link);
        for(const file of activatedFiles.reverse())fs.renameSync(file,path.join(stage,path.basename(file)));
        for(const folder of activated.reverse())fs.renameSync(folder,path.join(stage,'profiles',path.basename(folder)));
        for(const file of displacedFiles.reverse())fs.renameSync(file.to,file.from);
      }catch(rollbackError){this.status.activatedFolders=activated;this.status.rollbackError=rollbackError.message;}
      throw error;
    }
  }
  async close(){this.closed=true;await this.pending;}
}
