import {randomUUID} from 'node:crypto';
import {AccessError as ActionError} from './access-client.mjs';
import {scope} from './request-trace.mjs';

export class NativeAccountsBridge {
  constructor(output=process.stdout,kind='account'){this.output=output;this.kind=kind;this.pending=new Map();this.closed=false;}
  label(){return this.kind==='access'?'هستهٔ داخلی دسترسی‌های 10XAgents':this.kind==='api'?'مخزن API ویندوز':'کنترلر حساب ویندوز';}
  timeoutFor(action){
    if(action==='isolated_oauth_login')return 90000;
    if(this.kind==='api'&&action==='api_complete')return 650000;
    if(this.kind!=='access')return 30000;
    if(['access_ftp_upload','access_ftp_download','access_ftp_write','access_ftp_copy','access_ftp_move','access_ftp_delete','access_ftp_pending','access_ftp_resolve','access_ftp_verify'].includes(action))return 900000;
    if(['access_ftp_read','access_ftp_list','access_test','access_ftp_mkdir','access_cpanel_call','access_site_metadata'].includes(action))return 180000;
    return 45000;
  }
  call(action,payload={}){
    if(this.closed)throw new ActionError(this.label()+' بسته شده است.',503);
    if(this.pending.size>=16)throw new ActionError('درخواست‌های '+this.label()+' در صف هستند.',503);
    const id=randomUUID();
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.pending.delete(id);reject(new ActionError(this.label()+' پاسخ نداد؛ وضعیت را تازه بخوانید.',503));},this.timeoutFor(action));
      const trace=this.kind==='access'?scope.getStore():null;
      this.pending.set(id,{resolve,reject,timer,trace});
      try{this.output.write(JSON.stringify({type:`tenx:${this.kind}_request`,id,action,payload,...(trace?{requestId:trace.id}:{})})+'\n');}
      catch(error){clearTimeout(timer);this.pending.delete(id);reject(new ActionError('ارتباط با '+this.label()+' برقرار نشد.',503));}
    });
  }
  receive(line){let message;try{message=JSON.parse(line);}catch{return false;}
    if(message?.type!==`tenx:${this.kind}_result`||!this.pending.has(message.id))return false;
    const waiter=this.pending.get(message.id);this.pending.delete(message.id);clearTimeout(waiter.timer);
    if(waiter.trace && message.metrics){
      for(const key of ['remoteMs','received','sent']){
        const value=message.metrics[key];
        if(Number.isFinite(value) && value>=0)waiter.trace[key]=(waiter.trace[key]??0)+value;
      }
    }
    if(message.ok===true)waiter.resolve(message.data);
    else waiter.reject(new ActionError(String(message.error||'عملیات '+this.label()+' ناموفق بود.').slice(0,500),409));
    return true;
  }
  close(){this.closed=true;for(const waiter of this.pending.values()){clearTimeout(waiter.timer);waiter.reject(new ActionError(this.label()+' بسته شد.',503));}this.pending.clear();}
}
