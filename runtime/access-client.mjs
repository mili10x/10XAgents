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

export class AccessClient {
  constructor({nativeBridge}={}){this.nativeBridge=nativeBridge;}
  async call(action,payload={}){
    if(!this.nativeBridge)throw new AccessError('هستهٔ دسترسی ویندوز در این اجرا فعال نیست.',503);
    return this.nativeBridge.call(action,payload);
  }
  async listSites(){
    const result=await this.call('access_sites');
    if(!Array.isArray(result?.sites))throw new AccessError('فهرست سایت‌ها معتبر نبود.');
    return {readAt:result.readAt,sites:result.sites.map(site=>({
      id:siteId(site.id),name:short(site.name),domain:short(site.domain),remotePath:short(site.remotePath),protocol:short(site.protocol),
      ftp:{host:short(site.ftp?.host),port:Number(site.ftp?.port)||21,user:short(site.ftp?.user),secure:site.ftp?.secure===true},
      cpanel:{url:short(site.cpanel?.url),username:short(site.cpanel?.username)},
      services:{ftp:site.services?.ftp===true,cpanel:site.services?.cpanel===true,ssh:site.services?.ssh===true,database:site.services?.database===true},
      credentials:{ftp:site.credentials?.ftp===true,cpanel:site.credentials?.cpanel===true,ssh:site.credentials?.ssh===true,database:site.credentials?.database===true}
    }))};
  }
  async action(input){
    const id=siteId(input.siteId);
    if(input.action==='access_test'){
      if(!['ftp','cpanel'].includes(input.service))throw new AccessError('نوع اتصال معتبر نیست.',400);
      const result=await this.call('access_test',{siteId:id,service:input.service});
      return {siteId:id,service:input.service,success:result?.success===true,message:short(result?.message),checkedAt:new Date().toISOString()};
    }
    if(input.action==='access_ftp_list'){
      const requested=remotePath(input.remotePath);
      const result=await this.call('access_ftp_list',{siteId:id,remotePath:requested});
      const items=Array.isArray(result?.items)?result.items:[];
      return {siteId:id,remotePath:requested,success:result?.success===true,message:short(result?.message),readAt:new Date().toISOString(),count:Number.isInteger(result?.count)?result.count:items.length,truncated:items.length>500,items:result?.success===true?items.slice(0,500).map(item=>({name:short(item.name),path:short(item.path),directory:item.directory===true,size:Number(item.size)||0,modified:short(item.modified)})):[]};
    }
    if(input.action==='access_save_site'){
      const site=input.site;
      if(!site||typeof site!=='object'||Array.isArray(site))throw new AccessError('اطلاعات سایت معتبر نیست.',400);
      const name=optional(site.name,120),domain=optional(site.domain,255),remote=remotePath(site.remotePath||''),ftp=site.ftp||{},cpanel=site.cpanel||{};
      if(!name)throw new AccessError('نام سایت لازم است.',400);
      const port=Number(ftp.port||21);
      if(!Number.isInteger(port)||port<1||port>65535)throw new AccessError('پورت FTP معتبر نیست.',400);
      const payload={siteId:id,site:{name,domain,remotePath:remote||'public_html',ftp:{host:optional(ftp.host,255),port,user:optional(ftp.user,250),secure:ftp.secure===true,password:optional(ftp.password,4096)},cpanel:{url:optional(cpanel.url,500),username:optional(cpanel.username,250),apiToken:optional(cpanel.apiToken,4096)}}};
      const result=await this.call('access_save_site',payload);
      if(result?.saved!==true)throw new AccessError('ذخیرهٔ سایت تأیید نشد.');
      return {siteId:id,saved:true,message:'سایت در 10XAgents ذخیره شد.'};
    }
    throw new AccessError('عملیات دسترسی مجاز نیست.',400);
  }
}
