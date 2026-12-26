export class AccessError extends Error {
  constructor(message,status=502){super(message);this.status=status;}
}

const siteId=value=>{
  if(typeof value!=='string'||! /^[a-zA-Z0-9_-]{1,80}$/.test(value))throw new AccessError('شناسهٔ سایت معتبر نیست.',400);
  return value;
};
const remotePath=value=>{
  if(value==null||value==='')return '';
  if(typeof value!=='string'||value.length>512||/[\x00-\x1f\\:]/.test(value)||value.split('/').some(part=>part==='..'||part==='.'))throw new AccessError('مسیر FTP معتبر نیست.',400);
  return value;
};
const short=(value,max=500)=>String(value??'').slice(0,max);
const optional=(value,max=250)=>value==null?'':short(value,max).trim();
const protocols=new Set(['auto','ftp','ftps-explicit','ftps-implicit','sftp']);
const localPath=value=>{
  if(typeof value!=='string'||value.length<3||value.length>2048||/[\x00-\x1f]/.test(value)||!(/^[a-zA-Z]:[\\/]/.test(value)||/^\\\\[^\\]+\\[^\\]+/.test(value)))throw new AccessError('مسیر محلی باید یک مسیر کامل ویندوز باشد.',400);
  return value;
};
const textContent=value=>{
  if(typeof value!=='string'||Buffer.byteLength(value,'utf8')>4*1024*1024)throw new AccessError('محتوای ویرایش مستقیم باید متن و حداکثر ۴ مگابایت باشد.',400);
  return value;
};
const backend=result=>{
  if(result?.backend?.owner!=='10XAgents'||result.backend.mode!=='in_process')throw new AccessError('نسخهٔ هستهٔ داخلی دسترسی‌ها با رابط هماهنگ نیست؛ 10XAgents را از میان‌بر اصلی باز کنید.',503);
  return {owner:'10XAgents',mode:'in_process',networkId:short(result.backend.networkId,120),version:short(result.backend.version,40),pid:result.backend.pid,registry:short(result.backend.registry,2000),credentialPrefix:'10XAgents:',capabilities:Array.isArray(result.backend.capabilities)?result.backend.capabilities.map(value=>short(value,40)):[]};
};

const siteSummary = site => ({
      id:siteId(site.id),revision:short(site.revision,100),name:short(site.name),domain:short(site.domain),localPath:short(site.localPath,2048),remotePath:short(site.remotePath),protocol:short(site.protocol),
      ftp:{host:short(site.ftp?.host),port:Number(site.ftp?.port)||21,user:short(site.ftp?.user),secure:site.ftp?.secure===true,
        protocol:protocols.has(site.ftp?.protocol)?site.ftp.protocol:(site.ftp?.secure===true?'ftps-explicit':'auto'),
        hostKeySha256:short(site.ftp?.hostKeySha256),privateKeyPath:short(site.ftp?.privateKeyPath),
        hasPrivateKeyPassphrase:site.ftp?.hasPrivateKeyPassphrase===true},
      cpanel:{url:short(site.cpanel?.url),username:short(site.cpanel?.username)},
      ssh:site.ssh?{host:short(site.ssh.host),port:Number(site.ssh.port)||22,username:short(site.ssh.username),privateKeyPath:short(site.ssh.privateKeyPath,512)}:null,
      database:site.database?{host:short(site.database.host),port:Number(site.database.port)||3306,name:short(site.database.name),user:short(site.database.user),useWpCli:site.database.useWpCli===true}:null,
      wordpress:site.wordpress?{url:short(site.wordpress.url),adminUser:short(site.wordpress.adminUser),apiUrl:short(site.wordpress.apiUrl),path:short(site.wordpress.path,512)}:null,
      services:{ftp:site.services?.ftp===true,cpanel:site.services?.cpanel===true,ssh:site.services?.ssh===true,database:site.services?.database===true},
      credentials:{ftp:site.credentials?.ftp===true,cpanel:site.credentials?.cpanel===true,ssh:site.credentials?.ssh===true,database:site.credentials?.database===true}
    });

export class AccessClient {
  constructor({nativeBridge}={}){this.nativeBridge=nativeBridge;}
  async call(action,payload={}){
    if(!this.nativeBridge)throw new AccessError('هستهٔ دسترسی ویندوز در این اجرا فعال نیست.',503);
    return this.nativeBridge.call(action,payload);
  }
  async identity(){ return {backend:backend(await this.call("access_identity"))}; }
  async getSite(id){
    const result=await this.call('access_site',{siteId:siteId(id)});
    if(!result.site || result.site.id!==id)throw new AccessError('سایت پیدا نشد.',404);
    return {success:true,site:siteSummary(result.site),backend:backend(result)};
  }
  async listSites(){
    const result=await this.call('access_sites');
    if(result?.success===false||!Array.isArray(result?.sites))throw new AccessError('فهرست سایت‌ها معتبر نبود.');
    return {readAt:result.readAt,backend:backend(result),sites:result.sites.map(siteSummary)};
  }
  async action(input){
    if(input.action==='access_save_credential'){
      const id=siteId(input.siteId),kind=optional(input.kind,64),username=optional(input.username,250),secret=input.secret;
      if(!/^[A-Za-z0-9_-]{1,64}$/.test(kind)||typeof secret!=='string'||secret.length<1||secret.length>4096)throw new AccessError('اطلاعات اعتبارنامه معتبر نیست.',400);
      const result=await this.call('access_save_credential',{siteId:id,kind,username,secret});return {success:result?.success===true,backend:backend(result)};
    }
    if(input.action==='access_clear_history'){
      if(input.confirm!=='CLEAR')throw new AccessError('تأیید دقیق پاک‌کردن لازم است.',400);
      const result=await this.call('access_clear_history',{confirm:'CLEAR'});
      return {success:result?.success===true,backend:backend(result),backupPath:short(result.backupPath,2048)};
    }
    if(input.action==='access_credentials'){
      const result=await this.call('access_credentials');
      return {success:result?.success===true,backend:backend(result),credentials:Array.isArray(result.credentials)?result.credentials.map(c=>({target:short(c.target,256),username:short(c.username,250),lastWritten:short(c.lastWritten,64)})):[]};
    }
    if(input.action==='access_merge_missing'){
      const result=await this.call('access_merge_missing');
      return {success:result?.success===true,backend:backend(result),changes:Array.isArray(result.changes)?result.changes:[]};
    }
    if(input.action==='access_legacy_sites'){
      const result=await this.call('access_legacy_sites');
      return {success:result?.success===true,backend:backend(result),sites:Array.isArray(result.sites)?result.sites:[]};
    }
    if(input.action==='access_network'){
      const result=await this.call('access_network');
      return {success:result?.success===true,backend:backend(result),selectedId:short(result.selectedId,100),adapters:Array.isArray(result.adapters)?result.adapters.map(a=>({id:short(a.id,100),name:short(a.name,200),address:short(a.address,80)})):[]};
    }
    if(input.action==='access_select_network'){
      const adapterId=optional(input.adapterId,100);if(!adapterId)throw new AccessError('کارت شبکه را انتخاب کنید.',400);
      const result=await this.call('access_select_network',{adapterId});return {success:result?.success===true,backend:backend(result)};
    }
    if(input.action==='access_import_history'){
      const result=await this.call('access_import_history');
      return {success:result?.success===true,backend:backend(result),receipt:result.receipt};
    }
    if(input.action==='access_history'){
      const limit=input.limit===undefined?70:Number(input.limit),offset=input.offset===undefined?0:Number(input.offset);
      if(!Number.isInteger(limit)||limit<1||limit>200||!Number.isInteger(offset)||offset<0||offset>1000000)throw new AccessError('صفحهٔ رویدادها معتبر نیست.',400);
      if(input.timeline===true){
        const filter=input.forHarness===true?{forHarness:true,...(input.siteId===undefined?{}:{siteId:siteId(input.siteId)})}:{};
        const result=await this.call('access_history',{limit,offset,timeline:true,attention:input.attention===true,...filter});
        if(!result.page?.success || !Array.isArray(result.page.logs))throw new AccessError('خواندن خط زمانی ناموفق بود.');
        return {...result.page,backend:backend(result)};
      }
      const result=await this.call('access_history',{limit,offset});
      return {success:result?.success===true,backend:backend(result),total:result.total,offset,logs:Array.isArray(result?.logs)?result.logs.map(log=>({id:short(log.id,64),at:short(log.at,64),type:short(log.type,20),message:short(log.message,1000),siteId:short(log.siteId,80)})):[]};
    }
    const id=siteId(input.siteId);
    if(input.action==='access_site_metadata'){
      const operation=input.operation;
      if(!['cpanel.domain','database.schema','database.privileges'].includes(operation))throw new AccessError('عملیات فراداده معتبر نیست.',400);
      const result=await this.call('access_site_metadata',{siteId:id,operation});
      backend(result);
      if(result.success!==true || !result.metadata)throw new AccessError('فرادادهٔ سایت در دسترس نیست.');
      const value=result.metadata;
      const metadata=operation==='cpanel.domain'?{domain:value.domain,type:value.type}:
        operation==='database.schema'?{schema:value.schema,diskBytes:value.diskBytes??null}:
        {schema:value.schema,user:value.user,privileges:value.privileges};
      return {siteId:id,operation,metadata};
    }
    if(input.action==='access_credential_types'){
      const result=await this.call('access_credential_types',{siteId:id});
      backend(result);
      if(result.success!==true || !Array.isArray(result.credentials))throw new AccessError('فهرست اعتبارنامه معتبر نیست.');
      return {siteId:id,credentials:result.credentials.map(c=>({kind:short(c.kind,64),lastWritten:c.lastWritten}))};
    }
    if(input.action==='access_test'){
      if(!['ftp','cpanel'].includes(input.service))throw new AccessError('نوع اتصال معتبر نیست.',400);
      const result=await this.call('access_test',{siteId:id,service:input.service});
      return {siteId:id,service:input.service,success:result?.success===true,message:short(result?.message),backend:backend(result),checkedAt:new Date().toISOString()};
    }
    if(input.action==='access_cpanel_call'){
      const module=optional(input.module,80),fn=optional(input.function,80);
      if(!/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(module)||!/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(fn))throw new AccessError('نام ماژول یا تابع cPanel معتبر نیست.',400);
      if(input.confirmOperation!==`${module}.${fn}`)throw new AccessError('تأیید عملیات cPanel معتبر نیست.',403);
      const source=input.parameters??{};if(!source||typeof source!=='object'||Array.isArray(source)||Object.keys(source).length>50)throw new AccessError('پارامترهای cPanel معتبر نیستند.',400);
      const parameters={};for(const [key,value] of Object.entries(source)){if(!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,79}$/.test(key)||!['string','number','boolean'].includes(typeof value)||String(value).length>4096)throw new AccessError('پارامترهای cPanel باید کلید و مقدار ساده داشته باشند.',400);parameters[key]=String(value);}
      const result=await this.call('access_cpanel_call',{siteId:id,module,function:fn,parameters,confirmOperation:`${module}.${fn}`}),safeBackend=backend(result),serialized=JSON.stringify(result?.data??null);
      if(Buffer.byteLength(serialized,'utf8')>2*1024*1024)throw new AccessError('پاسخ cPanel بیشتر از سقف ۲ مگابایت است.',413);
      return {siteId:id,module,function:fn,success:result?.success===true,message:short(result?.message),backend:safeBackend,data:JSON.parse(serialized)};
    }
    if(['access_ftp_pending','access_ftp_verify','access_ftp_resolve'].includes(input.action)){
      const payload={siteId:id};
      if(input.action!=='access_ftp_pending')payload.remotePath=remotePath(input.remotePath);
      if(input.action==='access_ftp_resolve'){
        const {operationId,lockId,expectedObservedSha256,reason}=input;
        Object.assign(payload,{operationId,lockId,expectedObservedSha256,reason,adapterOnly:input.adapterOnly===true});
        if(input.secondaryPath)Object.assign(payload,{secondaryPath:remotePath(input.secondaryPath),expectedSecondaryObservedSha256:input.expectedSecondaryObservedSha256});
      }
      const reply=await this.call(input.action,payload);
      const result={siteId:id,success:reply?.success===true,backend:backend(reply),message:short(reply.message)};
      for(const field of ['released','verified','operationId','lockId','remotePath','observedSha256','secondaryPath','secondaryObservedSha256'])
        if(Object.hasOwn(reply,field))result[field]=reply[field];
      if(Object.hasOwn(reply,'pending')){
        const lock=reply.pending;
        result.pending=lock===null?null:{siteId:lock.siteId,operationId:lock.operationId,lockId:lock.lockId,kind:lock.kind,active:lock.active,remotePath:lock.remotePath,observedSha256:lock.observedSha256,
          ...(lock.secondaryPath?{secondaryPath:lock.secondaryPath,secondaryObservedSha256:lock.secondaryObservedSha256}:{})};
      }
      return result;
    }
    if(input.action==='access_ftp_list'){
      const requested=remotePath(input.remotePath);
      const result=await this.call('access_ftp_list',{siteId:id,remotePath:requested});
      const items=Array.isArray(result?.items)?result.items:[];
      return {siteId:id,remotePath:requested,success:result?.success===true,message:short(result?.message),backend:backend(result),readAt:new Date().toISOString(),count:Number.isInteger(result?.count)?result.count:items.length,truncated:items.length>500,items:result?.success===true?items.slice(0,500).map(item=>({name:short(item.name),path:short(item.path),directory:item.directory===true,size:Number(item.size)||0,modified:short(item.modified),permissions:short(item.permissions,40)})):[]};
    }
    if(input.action==='access_ftp_read'){
      const requested=remotePath(input.remotePath),maxBytes=input.maxBytes===undefined?4194304:Number(input.maxBytes);
      if(!Number.isInteger(maxBytes)||maxBytes<1||maxBytes>4194304)throw new AccessError('سقف خواندن فایل معتبر نیست.',400);
      const result=await this.call('access_ftp_read',{siteId:id,remotePath:requested,maxBytes});
      return {siteId:id,remotePath:requested,success:result?.success===true,message:short(result?.message),backend:backend(result),file:result?.success===true&&result.file?{remotePath:short(result.file.remotePath,512),content:String(result.file.content??''),bytes:Number(result.file.bytes)||0,sha256:short(result.file.sha256,64)}:null};
    }
    if(input.action==='access_activity'){
      const limit=input.limit===undefined?70:Number(input.limit);if(!Number.isInteger(limit)||limit<1||limit>200)throw new AccessError('تعداد رویدادها معتبر نیست.',400);
      const offset=input.offset===undefined?0:Number(input.offset);if(!Number.isInteger(offset)||offset<0||offset>1000000)throw new AccessError('صفحهٔ رویدادها معتبر نیست.',400);
      const result=await this.call('access_activity',{siteId:id,limit,offset});
      return {siteId:id,success:result?.success===true,message:short(result?.message||'رویدادهای دسترسی خوانده شد.'),backend:backend(result),total:result.total,offset,logs:Array.isArray(result?.logs)?result.logs.map(log=>({id:short(log.id,64),at:short(log.at,64),type:short(log.type,20),message:short(log.message,1000),siteId:short(log.siteId,80)})):[]};
    }
    if(['access_ftp_write','access_ftp_upload','access_ftp_download','access_ftp_mkdir','access_ftp_copy','access_ftp_move','access_ftp_delete','access_delete_site'].includes(input.action)){
      const payload={siteId:id};
      if(input.operationId!==undefined)payload.operationId=input.operationId;
      for(const key of ['expectedSourceSha256','expectedContentSha256','expectedNetworkId','expectedSiteRevision'])
        if(input[key]!==undefined)payload[key]=input[key];
      if(input.remotePath!==undefined)payload.remotePath=remotePath(input.remotePath);
      if(input.sourcePath!==undefined)payload.sourcePath=remotePath(input.sourcePath);
      if(input.destinationPath!==undefined)payload.destinationPath=remotePath(input.destinationPath);
      if(input.localPath!==undefined&&input.localPath!=='')payload.localPath=localPath(input.localPath);
      if(input.content!==undefined)payload.content=textContent(input.content);
      if(input.expectedSha256!==undefined){if(typeof input.expectedSha256!=='string'||! /^(?:absent|[a-fA-F0-9]{64})$/.test(input.expectedSha256))throw new AccessError('SHA-256 مورد انتظار معتبر نیست.',400);payload.expectedSha256=input.expectedSha256;}
      if(input.maxBytes!==undefined)payload.maxBytes=input.maxBytes;
      if(input.isDirectory!==undefined)payload.isDirectory=input.isDirectory===true;
      if(input.confirmPath!==undefined)payload.confirmPath=remotePath(input.confirmPath);
      if(input.confirmSiteId!==undefined)payload.confirmSiteId=siteId(input.confirmSiteId);
      const result=await this.call(input.action,payload),safeBackend=backend(result);
      return {siteId:id,success:result?.success===true,message:short(result?.message),backend:safeBackend,
        ...Object.fromEntries(['accepted','uncertainState','uncertain','rolledBack','rolledBackToAbsent','writeConfirmed','verified','contentMatched','lockState','changeState']
          .filter(key=>Object.hasOwn(result,key)).map(key=>[key,result[key]])),
        result:result?.result?{
          ...Object.fromEntries(['dispatched','lockState','changeState','uncertain','operationId'].filter(key=>Object.hasOwn(result.result,key)).map(key=>[key,result.result[key]])),
          remotePath:short(result.result.remotePath,512),
          bytes:Number(result.result.bytes)||0,
          sha256:short(result.result.sha256,128),
          verified:result.result.verified===true,
          ...(result.result.writeConfirmed!==undefined?{writeConfirmed:result.result.writeConfirmed===true}:{}),
          ...(result.result.contentMatched!==undefined?{contentMatched:result.result.contentMatched===true}:{}),
          previousExisted:result.result.previousExisted===true,
          previousSha256:short(result.result.previousSha256,64),
          backupPath:short(result.result.backupPath,2048),
          rolledBack:result.result.rolledBack===true,
          rolledBackToAbsent:result.result.rolledBackToAbsent===true,
          uncertainState:result.result.uncertainState===true,
          observedSha256:result.result.observedSha256==null?null:short(result.result.observedSha256,64),
          observedBytes:result.result.observedBytes==null?null:(Number.isFinite(Number(result.result.observedBytes))?Number(result.result.observedBytes):null),
          ...(result.result.accepted!==undefined?{accepted:result.result.accepted}:{}),
          ...(result.result.revision!==undefined?{revision:result.result.revision}:{}),
          ...(result.result.readbackRevision!==undefined?{readbackRevision:result.result.readbackRevision}:{})
        }:null,
        download:result?.download?{exportPath:short(result.download.exportPath,2048),bytes:Number(result.download.bytes)||0,sha256:short(result.download.sha256,64),...(result.download.revision!==undefined?{revision:result.download.revision}:{})}:null,remotePath:short(result?.remotePath||payload.remotePath,512)};
    }
    if(input.action==='access_save_site'){
      const site=input.site;
      if(!site||typeof site!=='object'||Array.isArray(site))throw new AccessError('اطلاعات سایت معتبر نیست.',400);
      const name=optional(site.name,120),domain=optional(site.domain,255),remote=remotePath(site.remotePath||''),ftp=site.ftp||{},cpanel=site.cpanel||{};
      if(!name)throw new AccessError('نام سایت لازم است.',400);
      const protocol=optional(ftp.protocol,32)||(ftp.secure===true?'ftps-explicit':'auto');
      if(!protocols.has(protocol))throw new AccessError('پروتکل انتقال معتبر نیست.',400);
      const port=Number(ftp.port||({sftp:22,'ftps-implicit':990}[protocol]||21));
      if(!Number.isInteger(port)||port<1||port>65535)throw new AccessError('پورت FTP معتبر نیست.',400);
      const hostKeySha256=optional(ftp.hostKeySha256,80);
      if(hostKeySha256&&!/^SHA256:[A-Za-z0-9+/]{43}$/.test(hostKeySha256))throw new AccessError('اثر انگشت SSH معتبر نیست.',400);
      const payload={siteId:id,site:{name,domain,...(site.localPath!==undefined?{localPath:optional(site.localPath,2048)}:{}),remotePath:remote||'public_html',ftp:{host:optional(ftp.host,255),port,user:optional(ftp.user,250),protocol,
        password:optional(ftp.password,4096),hostKeySha256,privateKeyPath:optional(ftp.privateKeyPath,512),
        privateKeyPassphrase:optional(ftp.privateKeyPassphrase,4096)},cpanel:{url:optional(cpanel.url,500),username:optional(cpanel.username,250),apiToken:optional(cpanel.apiToken,4096)}}};
      if(site.ssh?.clear===true)payload.site.ssh={clear:true};
      else if(site.ssh!==undefined){const s=site.ssh||{},p=Number(s.port||22);if(!Number.isInteger(p)||p<1||p>65535)throw new AccessError('پورت SSH معتبر نیست.',400);payload.site.ssh={host:optional(s.host,255),username:optional(s.username,250),port:p,privateKeyPath:optional(s.privateKeyPath,512),password:optional(s.password,4096)};}
      if(site.database?.clear===true)payload.site.database={clear:true};
      else if(site.database!==undefined){const d=site.database||{},p=Number(d.port||3306);if(!Number.isInteger(p)||p<1||p>65535)throw new AccessError('پورت پایگاه داده معتبر نیست.',400);payload.site.database={host:optional(d.host,255),user:optional(d.user,250),name:optional(d.name,250),port:p,useWpCli:d.useWpCli!==false,password:optional(d.password,4096)};}
      const result=await this.call('access_save_site',payload);
      if(result?.saved!==true)throw new AccessError('ذخیرهٔ سایت تأیید نشد.');
      return {siteId:id,saved:true,message:'سایت در 10XAgents ذخیره شد.'};
    }
    throw new AccessError('عملیات دسترسی مجاز نیست.',400);
  }
}
