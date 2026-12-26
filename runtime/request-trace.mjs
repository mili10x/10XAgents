import {AsyncLocalStorage} from 'node:async_hooks';
import {randomUUID,createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Scope follows each request across awaits. Tool arguments and results never enter the journal.
export const scope=new AsyncLocalStorage();
const writer=randomUUID(), uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const name=value=>typeof value==='string' && /^[\p{L}\p{N}\u200c_ .()/-]{1,64}$/u.test(value)?value:null;
export const validId=value=>typeof value==='string' && uuid.test(value);
export const operations={
  edit_worktree:'ویرایش سورس در شاخهٔ ایجنت',
  get_status:'وضعیت مرکز دسترسی',list_activity:'خواندن خط زمانی',list_api_connections:'فهرست اتصال‌های API',get_site_metadata:'خواندن فرادادهٔ سایت',
  list_projects:'فهرست پروژه‌ها',get_project_context:'خواندن اطلاعات پروژه',list_site_credentials:'خواندن نوع اعتبارنامه‌ها',
  list_sites:'فهرست سایت‌ها',get_site:'خواندن مشخصات سایت',test_connection:'آزمون اتصال',ftp_list:'فهرست پوشه',
  ftp_read:'خواندن فایل',ftp_write:'نوشتن فایل',ftp_upload:'ارسال فایل',ftp_download:'دریافت فایل',
  ftp_pending:'بررسی وضعیت عملیات نامشخص',ftp_resolve:'تأیید و رفع قفل عملیات نامشخص',
  ftp_copy:'کپی روی هاست',ftp_move:'جابجایی روی هاست',ftp_delete:'حذف از هاست',ftp_mkdir:'ساخت پوشه',cpanel_call:'درخواست cPanel'
};
function resourceFor(operation,args){
  if(operation==='get_site_metadata')return ['cpanel.domain','database.schema','database.privileges'].includes(args?.operation)?args.operation:null;
  if(operation==='get_project_context')return name(args?.project_id);
  if(operation==='test_connection')return ['ftp','cpanel'].includes(args?.service)?args.service:null;
  if(operation==='cpanel_call')return name(args?.module)&&name(args?.function)?name(args.module+'.'+args.function):null;
  if(!operation.startsWith('ftp_'))return null;
  const value=args?.remote_path;
  if(!value)return operation==='ftp_list'?'پوشهٔ پیش‌فرض':null;
  return typeof value==='string' && value.length<=512 && !/[?#@:\\\x00-\x1f\x7f]/.test(value)?value:null;
}
function localStamp(date){
  return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,-1);
}
export class RequestJournal {
  constructor(root){this.dir=path.join(root,'access','requests');this.session=randomUUID();this.client=null;}
  identify(value){this.client=name(value);}
  async run(operation,args,meta,work,source='MCP'){
    if(!Object.hasOwn(operations,operation))return work();
    const started=performance.now(),id=randomUUID(),actor=name(meta?.['io.10xagents/actor']);
    const site=typeof args?.site_id==='string' && /^[\w-]{1,80}$/.test(args.site_id)?args.site_id:null;
    const resource=resourceFor(operation,args),key=meta?.['io.10xagents/request-id'];
    const group=validId(key)?createHash('sha256').update(JSON.stringify([this.session,actor,operation,site,resource,key])).digest('hex'):id;
    const trace={id,group,operation,source,harness:this.client,actor,resource,site,remoteMs:null,received:null,sent:null,rpcIn:null,rpcOut:null};
    let success=false;
    const file=path.join(this.dir,localStamp(new Date()).slice(0,10)+'-'+writer+'.jsonl');
    fs.mkdirSync(this.dir,{recursive:true});
    const fd=fs.openSync(file,'a',0o600);
    try{
      const value=await scope.run(trace,work);
      success=value?.success!==false && value?.isError!==true;
      if(value?.changeReceipt){
        trace.changeEvent=value.changeReceipt.eventId;
        trace.changeSequence=value.changeReceipt.seq;
      }
      return value;
    }finally{
      const now=new Date(),at=localStamp(now);
      const record={Id:id,Timestamp:at,Type:success?'success':'error',SiteId:site,Message:operations[operation],
        Request:{group,operation,source,harness:trace.harness,actor,resource,utc:now.toISOString(),changeEvent:trace.changeEvent||args?.event_id||null,changeSequence:trace.changeSequence??null,
          durationMs:Math.max(0,Math.round((performance.now()-started)*100)/100),remoteMs:trace.remoteMs,
          received:trace.received,sent:trace.sent,rpcIn:trace.rpcIn,rpcOut:trace.rpcOut}};
      const line=JSON.stringify(record)+'\n';
      try{fs.writeFileSync(fd,line);fs.fsyncSync(fd);}
      catch(error){throw new Error('10XAgents request log failed; check the durable operation receipt before retrying. '+id,{cause:error});}
      finally{fs.closeSync(fd);}
    }
  }
}
