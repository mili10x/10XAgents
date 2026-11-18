import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
const exec=promisify(execFile),helper=fileURLToPath(new URL('./cline-free.mjs',import.meta.url));

export function clineMessage(text){
  const raw=String(text).trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/,'$1');
  let value;try{value=JSON.parse(raw);}catch(error){if(raw&&!/^[\[{]/.test(raw))return {role:'assistant',content:raw,tool_calls:[]};throw error;}
  if(!value||typeof value!=='object'||Object.keys(value).some(k=>!['content','tool_calls'].includes(k))||!(value.content===null||typeof value.content==='string')||!Array.isArray(value.tool_calls))throw new Error('Cline returned an invalid host-tool response; no operation was performed.');
  const calls=value.tool_calls.map(call=>{
    if(!call||typeof call.id!=='string'||call.type!=='function'||typeof call.function?.name!=='string'||typeof call.function?.arguments!=='string')throw new Error('Cline returned an invalid host-tool call.');
    JSON.parse(call.function.arguments);return call;
  });
  if(!value.content?.trim()&&!calls.length)throw new Error('Cline returned an empty response.');
  return {role:'assistant',content:value.content,tool_calls:calls};
}

export class ClineClient {
  constructor({dataRoot,bridge,run=exec}){this.root=path.join(dataRoot,'cline-cli');fs.mkdirSync(this.root,{recursive:true});this.bridge=bridge;this.run=run;this.tail=Promise.resolve();this.health=null;this.healthAt=0;}
  async invoke(args,env={}){
    try{const result=await this.run(process.execPath,[helper,...args],{windowsHide:true,timeout:315000,maxBuffer:16*1024*1024,env:{...process.env,...env}});return JSON.parse(result.stdout);}
    catch(error){let detail;try{detail=JSON.parse(error.stderr||'{}');}catch{}const failure=new Error(detail?.message||'Cline CLI did not complete; no fallback was attempted.');
      // This exact CLI startup refusal occurs before a model request. Other missing
      // receipts remain uncertain so the scheduler cannot silently resend them.
      const startupRefusal=detail?.code==='CLINE_REQUEST'&&detail.finishReason===null&&/JSON output mode requires a prompt argument or piped stdin \(interactive mode is unsupported\)/.test(detail.message||'');
      if(!startupRefusal&&(['ETIMEDOUT','CONFIG_RESTORE'].includes(detail?.code)||detail?.code==='CLINE_REQUEST'&&detail.finishReason===null||error.killed))failure.status=503;
      throw failure;}
  }
  async status(force=false){if(!force&&this.health&&Date.now()-this.healthAt<30000)return this.health;
    try{this.health=await this.invoke(['doctor']);}catch(error){this.health={ok:false,authenticationPresent:false,error:error.message};}this.healthAt=Date.now();return this.health;}
  async catalog(keyId){return this.bridge.call('api_models',{keyId});}
  complete(payload){const run=this.tail.then(()=>this.perform(payload));this.tail=run.catch(()=>{});return run;}
  async perform(payload){
    const catalog=await this.catalog(payload.keyId);
    if(!catalog.models?.some(m=>m.id===payload.model))throw new Error('Selected model is not in the current official Cline free list. No paid model was selected.');
    const dir=path.join(this.root,randomUUID());fs.mkdirSync(dir);const prompt=path.join(dir,'prompt.txt'),catalogFile=path.join(dir,'catalog.json');
    fs.writeFileSync(catalogFile,JSON.stringify(catalog),{mode:0o600});
    const contract='Return only a JSON object with exactly content (string or null) and tool_calls (array). For each requested HOST tool, emit {id:string,type:"function",function:{name:string,arguments:string containing JSON}}. These are operations performed later by 10XAgents inside the scoped worktree, not your CLI tools. Never use your own tools. Follow the messages and available host tool schemas. A final answer has content and tool_calls:[].';
    fs.writeFileSync(prompt,contract+'\n'+JSON.stringify({messages:payload.messages||[{role:'user',content:payload.prompt}],tools:payload.tools||[]}),{mode:0o600});
    const result=await this.invoke(['ask','--model',payload.model,'--prompt-file',prompt,'--work-dir',dir,'--timeout','300'],{TENX_CLINE_CATALOG_FILE:catalogFile});
    if(result.ok!==true||result.model!==payload.model||result.costVerified!==true)throw new Error('Cline completion or zero cost could not be verified; no successful result was recorded.');
    const message=clineMessage(result.text);
    return {provider:'cline-cli',model:payload.model,text:message.content||'',message,finishReason:message.tool_calls.length?'tool_calls':'stop',promptTokens:result.usage?.inputTokens,completionTokens:result.usage?.outputTokens,costVerified:true,totalCost:0,completedAt:new Date().toISOString()};
  }
  async test(keyId){const catalog=await this.catalog(keyId),model=catalog.models?.[0]?.id;if(!model)throw new Error('No Cline free model is available.');await this.complete({keyId,model,prompt:'Reply with content "Cline connection verified" and tool_calls:[]; no host tool is needed.'});return {connected:true,provider:'cline-cli',model,costVerified:true};}
}
