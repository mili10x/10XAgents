import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';

const physicalHost=Object.entries(os.networkInterfaces()).flatMap(([name,items])=>(/wi-?fi|ethernet/i.test(name)&&!/^vEthernet/i.test(name)?items:[])).find(item=>item?.family==='IPv4'&&!item.internal)?.address;
if(!physicalHost)throw new Error('No physical IPv4 adapter is available for the direct-route FTP fixture.');

const normalize=(cwd,value='')=>{
  value=value.trim().replace(/^"|"$/g,'').replace(/\\/g,'/');
  const joined=value.startsWith('/')?value:path.posix.join(cwd,value||'.');
  const result=path.posix.normalize(joined);if(!result.startsWith('/'))throw new Error('fixture path escaped root');return result;
};

function ftpFixture(host){
  const files=new Map(),dirs=new Set(['/','/code']);
  let server;
  const ready=new Promise((resolve,reject)=>{
    server=net.createServer(control=>{
      control.setEncoding('utf8');control.write('220 10XAgents socket fixture ready\r\n');
      let buffer='',cwd='/',passive=null,renameFrom=null;
      const reply=(code,text)=>control.write(`${code} ${text}\r\n`);
      let pendingData=null;
      const openPassive=()=>{pendingData=new Promise((resolveData,rejectData)=>{const listener=net.createServer(socket=>{listener.close();resolveData(socket)});listener.once('error',rejectData);listener.listen(0,host,()=>{const port=listener.address().port,octets=host.split(',').length===4?host.split('.'):host.split('.');passive=listener;reply(227,`Entering Passive Mode (${octets.join(',')},${port>>8},${port&255})`);});});};
      const list=target=>{
        const prefix=target==='/'?'/':target.replace(/\/$/,'')+'/';const names=new Map();
        for(const dir of dirs)if(dir.startsWith(prefix)&&dir!==target){const rest=dir.slice(prefix.length);if(rest&&!rest.includes('/'))names.set(rest,{dir:true,size:0});}
        for(const [file,bytes] of files)if(file.startsWith(prefix)){const rest=file.slice(prefix.length);if(rest&&!rest.includes('/'))names.set(rest,{dir:false,size:bytes.length});}
        return [...names].map(([name,item])=>`${item.dir?'d':'-'}rw-r--r-- 1 owner group ${item.size} Oct 15 12:00 ${name}\r\n`).join('');
      };
      const command=async line=>{
        const space=line.indexOf(' '),verb=(space<0?line:line.slice(0,space)).toUpperCase(),arg=space<0?'':line.slice(space+1);
        try{
          if(verb==='USER')return reply(331,'Password required');
          if(verb==='PASS')return reply(230,'Logged on');
          if(verb==='SYST')return reply(215,'UNIX Type: L8');
          if(verb==='FEAT'){control.write('211-Features\r\n UTF8\r\n SIZE\r\n MDTM\r\n211 End\r\n');return;}
          if(verb==='OPTS'||verb==='CLNT'||verb==='NOOP')return reply(200,'OK');
          if(verb==='TYPE'||verb==='MODE'||verb==='STRU')return reply(200,'Mode set');
          if(verb==='PWD')return reply(257,`"${cwd}" is current directory`);
          if(verb==='CWD'){const target=normalize(cwd,arg);if(!dirs.has(target))return reply(550,'Directory not found');cwd=target;return reply(250,'Directory changed');}
          if(verb==='CDUP'){cwd=normalize(cwd,'..');return reply(250,'Directory changed');}
          if(verb==='PASV'){openPassive();return;}
          if(verb==='EPSV'){openPassive();return;}
          if(verb==='LIST'||verb==='NLST'){
            if(!pendingData)return reply(425,'Use PASV first');const target=normalize(cwd,arg.replace(/^-[A-Za-z]+\s*/,''));reply(150,'Opening data connection');const socket=await pendingData;socket.end(verb==='NLST'?list(target).split('\r\n').filter(Boolean).map(row=>row.split(' ').at(-1)+'\r\n').join(''):list(target));pendingData=null;return reply(226,'Transfer complete');
          }
          if(verb==='SIZE'){const target=normalize(cwd,arg);return files.has(target)?reply(213,String(files.get(target).length)):reply(550,'File not found');}
          if(verb==='MDTM'){const target=normalize(cwd,arg);return files.has(target)?reply(213,'20261015120000'):reply(550,'File not found');}
          if(verb==='RETR'){
            const target=normalize(cwd,arg);if(!files.has(target))return reply(550,'File not found');if(!pendingData)return reply(425,'Use PASV first');reply(150,'Opening data connection');const socket=await pendingData;socket.end(files.get(target));pendingData=null;return reply(226,'Transfer complete');
          }
          if(verb==='STOR'){
            const target=normalize(cwd,arg);if(!pendingData)return reply(425,'Use PASV first');reply(150,'Opening data connection');const socket=await pendingData,chunks=[];socket.on('data',chunk=>chunks.push(chunk));await new Promise((resolveEnd,rejectEnd)=>{socket.on('end',resolveEnd);socket.on('error',rejectEnd)});files.set(target,Buffer.concat(chunks));dirs.add(path.posix.dirname(target));pendingData=null;return reply(226,'Transfer complete');
          }
          if(verb==='DELE'){const target=normalize(cwd,arg);if(!files.delete(target))return reply(550,'File not found');return reply(250,'Deleted');}
          if(verb==='MKD'){const target=normalize(cwd,arg);dirs.add(target);return reply(257,`"${target}" created`);}
          if(verb==='RMD'){const target=normalize(cwd,arg),prefix=target.replace(/\/$/,'')+'/';if([...dirs,...files.keys()].some(item=>item!==target&&item.startsWith(prefix)))return reply(550,'Directory not empty');if(!dirs.delete(target))return reply(550,'Directory not found');return reply(250,'Removed');}
          if(verb==='RNFR'){const target=normalize(cwd,arg);if(!files.has(target)&&!dirs.has(target))return reply(550,'Not found');renameFrom=target;return reply(350,'Ready for RNTO');}
          if(verb==='RNTO'){if(!renameFrom)return reply(503,'RNFR required');const target=normalize(cwd,arg);if(files.has(renameFrom)){files.set(target,files.get(renameFrom));files.delete(renameFrom);}else{dirs.delete(renameFrom);dirs.add(target);}renameFrom=null;return reply(250,'Renamed');}
          if(verb==='QUIT'){reply(221,'Bye');control.end();return;}
          reply(502,'Command not implemented');
        }catch(error){reply(451,error.message);}
      };
      control.on('data',chunk=>{buffer+=chunk;for(;;){const index=buffer.indexOf('\r\n');if(index<0)break;const line=buffer.slice(0,index);buffer=buffer.slice(index+2);command(line);}});
      control.on('close',()=>{try{passive?.close()}catch{}});
    });
    server.once('error',reject);server.listen(0,host,()=>resolve(server.address().port));
  });
  return {ready,close:()=>new Promise(resolve=>server.close(resolve))};
}

test('real TCP FTP round-trip covers browse, guarded edit, upload, backup, copy, move, download and delete',async()=>{
  const fixture=ftpFixture(physicalHost),port=await fixture.ready,root=fs.mkdtempSync(path.join(os.tmpdir(),'tenxagents-ftp-'));
  try{
    const child=spawn('dotnet',['run','--project','tests/FtpHarness/FtpHarness.csproj','--no-restore','--',physicalHost,String(port),root],{cwd:path.resolve(import.meta.dirname,'..'),windowsHide:true,stdio:['ignore','pipe','pipe']});
    let stdout='',stderr='';child.stdout.on('data',chunk=>stdout+=chunk);child.stderr.on('data',chunk=>stderr+=chunk);
    const code=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve)});
    assert.equal(code,0,stderr||stdout);const line=stdout.trim().split(/\r?\n/).findLast(value=>value.startsWith('{'));const result=JSON.parse(line);assert.equal(result.success,true);assert(Object.values(result.checks).every(Boolean));
  }finally{
    await fixture.close();
    const resolvedRoot=path.resolve(root),resolvedTemp=path.resolve(os.tmpdir());
    if(!resolvedRoot.startsWith(`${resolvedTemp}${path.sep}`)||!path.basename(resolvedRoot).startsWith('tenxagents-ftp-'))throw new Error(`Refusing to remove unexpected fixture path: ${resolvedRoot}`);
    fs.rmSync(resolvedRoot,{recursive:true,force:true});
  }
});
