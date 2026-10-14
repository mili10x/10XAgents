import {randomUUID} from 'node:crypto';
import {ActionError} from './orchestrator.mjs';

export class NativeAccountsBridge {
  constructor(output=process.stdout,kind='account'){this.output=output;this.kind=kind;this.pending=new Map();this.closed=false;}
  call(action,payload={}){
    if(this.closed)throw new ActionError('کنترلر حساب ویندوز بسته شده است.',503);
    if(this.pending.size>=16)throw new ActionError('درخواست‌های مدیریت حساب در صف هستند.',503);
    const id=randomUUID();
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.pending.delete(id);reject(new ActionError('کنترلر حساب پاسخ نداد؛ وضعیت را تازه بخوانید.',503));},action==='isolated_oauth_login'?90000:30000);
      this.pending.set(id,{resolve,reject,timer});
      try{this.output.write(JSON.stringify({type:`tenx:${this.kind}_request`,id,action,payload})+'\n');}
      catch(error){clearTimeout(timer);this.pending.delete(id);reject(new ActionError('ارتباط با کنترلر حساب برقرار نشد.',503));}
    });
  }
  receive(line){let message;try{message=JSON.parse(line);}catch{return false;}
    if(message?.type!==`tenx:${this.kind}_result`||!this.pending.has(message.id))return false;
    const waiter=this.pending.get(message.id);this.pending.delete(message.id);clearTimeout(waiter.timer);
    if(message.ok===true)waiter.resolve(message.data);
    else waiter.reject(new ActionError(String(message.error||'عملیات حساب ناموفق بود.').slice(0,500),409));
    return true;
  }
  close(){this.closed=true;for(const waiter of this.pending.values()){clearTimeout(waiter.timer);waiter.reject(new ActionError('کنترلر حساب بسته شد.',503));}this.pending.clear();}
}
