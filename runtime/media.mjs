import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

export const MAX_ATTACHMENT_BYTES=8*1024*1024;
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
function classify(bytes,mime,name){
 if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return {mime:'image/png',kind:'image'};
 if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return {mime:'image/jpeg',kind:'image'};
 if(/^GIF8[79]a/.test(bytes.subarray(0,6).toString('ascii')))return {mime:'image/gif',kind:'image'};
 if(bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP')return {mime:'image/webp',kind:'image'};
 if(bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WAVE')return {mime:'audio/wav',kind:'audio'};
 if(mime?.startsWith('audio/')&&/\.(mp3|m4a|mp4|webm|ogg|flac|wav)$/i.test(name))return {mime,kind:'audio'};
 return {mime:'application/octet-stream',kind:'file'};
}
export class MediaStore {
 constructor({dataRoot,transcribe}){
  this.root=path.join(path.resolve(dataRoot),'attachments');fs.mkdirSync(this.root,{recursive:true});
  this.indexFile=path.join(this.root,'index.json');this.records=fs.existsSync(this.indexFile)?JSON.parse(fs.readFileSync(this.indexFile,'utf8')):{};
  this.transcriber=transcribe;this.pendingUploads=0;
 }
 save(){const temp=path.join(this.root,`index-${randomUUID()}.tmp`);fs.writeFileSync(temp,JSON.stringify(this.records,null,2),{flag:'wx',mode:0o600});fs.renameSync(temp,this.indexFile);}
 get(id){if(!uuid(id)||!this.records[id])throw fail('Attachment not found',404);return {...this.records[id]};}
 path(id){this.get(id);const file=path.join(this.root,id),stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||!fs.realpathSync(file).toLowerCase().startsWith((fs.realpathSync(this.root)+path.sep).toLowerCase()))throw fail('Invalid attachment storage',409);return file;}
 text(id){const bytes=fs.readFileSync(this.path(id));if(bytes.includes(0))return null;try{const value=new TextDecoder('utf-8',{fatal:true}).decode(bytes);return value.slice(0,20000);}catch{return null;}}
 async upload(req,{name,mime}){
  if(this.pendingUploads>=2)throw fail('Too many concurrent uploads',429);
  if(typeof name!=='string'||!name.trim()||name.length>180||/[\x00-\x1f/\\]/.test(name))throw fail('Invalid attachment filename');
  if(Number(req.headers['content-length'])>MAX_ATTACHMENT_BYTES)throw fail('Attachment exceeds 8 MiB',413);
  if(mime&&(!/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(mime)||mime.length>100))throw fail('Invalid attachment type');
  this.pendingUploads++;try{
   let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>MAX_ATTACHMENT_BYTES)throw fail('Attachment exceeds 8 MiB',413);chunks.push(chunk);}
   if(!size)throw fail('Empty attachment');const bytes=Buffer.concat(chunks),id=randomUUID();
   const value={id,name:name.trim(),size,...classify(bytes,mime,name),url:'/api/attachments/'+id,status:'ready',createdAt:new Date().toISOString()};
   fs.writeFileSync(path.join(this.root,id),bytes,{flag:'wx',mode:0o600});this.records[id]=value;this.save();return {...value};
  }finally{this.pendingUploads--;}
 }
 async transcribe(id,profileId){
  const item=this.get(id);if(item.kind!=='audio')throw fail('Audio attachment required');
  if(item.transcript)return item.transcript;
  if(!this.transcriber)throw fail('Audio transcription is not connected',503);
  const text=await this.transcriber({file:this.path(id),attachment:item,profileId});
  if(typeof text!=='string'||!text.trim())throw fail('No valid speech transcript received',422);
  this.records[id].transcript=text.trim();this.records[id].transcribedAt=new Date().toISOString();this.save();return text.trim();
 }
}
