import fs from 'node:fs';
import path from 'node:path';
import {ActionError} from './orchestrator.mjs';

// Only caller-computed delivery paths below one owned archive root. Validate the
// complete tree before deleting anything; never follow a junction into source.
export function deleteDeliveryFiles(root,targets){
  if(fs.lstatSync(root).isSymbolicLink())throw new ActionError('پوشهٔ آرشیو نباید پیوند باشد.',409);
  const base=fs.realpathSync(root),seen=new Set();
  const inspect=file=>{
    if(!fs.existsSync(file))return;
    const stat=fs.lstatSync(file);
    if(stat.isSymbolicLink()||!fs.realpathSync(file).toLowerCase().startsWith((base+path.sep).toLowerCase()))throw new ActionError('مسیر آرشیو پیوند یا خارج از محدوده است؛ حذف متوقف شد.',409);
    if(stat.isDirectory())for(const name of fs.readdirSync(file))inspect(path.join(file,name));
    else if(!stat.isFile())throw new ActionError('نوع فایل آرشیو برای حذف معتبر نیست.',409);
  };
  for(const target of targets){
    const file=path.resolve(target);
    if(!file.toLowerCase().startsWith((path.resolve(root)+path.sep).toLowerCase()))throw new ActionError('حذف فقط در پوشهٔ خروجی‌های برنامه مجاز است.',409);
    let cursor=path.resolve(root);for(const part of path.relative(root,file).split(path.sep)){cursor=path.join(cursor,part);try{if(fs.lstatSync(cursor).isSymbolicLink())throw new ActionError('حذف مسیر پیوندی مجاز نیست.',409);}catch(error){if(error.code!=='ENOENT')throw error;}}
    inspect(file);seen.add(file);
  }
  for(const file of seen)fs.rmSync(file,{recursive:true,force:true});
  return [...seen];
}
