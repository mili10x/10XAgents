import net from 'node:net';
import path from 'node:path';

const normalize=(cwd,value='')=>{
  value=value.trim().replace(/^"|"$/g,'').replace(/\\/g,'/');
  const joined=value.startsWith('/')?value:path.posix.join(cwd,value||'.');
  const result=path.posix.normalize(joined);if(!result.startsWith('/'))throw new Error('fixture path escaped root');return result;
};

export function ftpFixture(host,{dropUploadOnceAt=0,dropDownloadOnceAt=0}={}){
  const files=new Map(),dirs=new Set(['/','/code']);
  const stats={appeCount:0,restCount:0,droppedUpload:false,droppedDownload:false};
  let server;
  const ready=new Promise((resolve,reject)=>{
    server=net.createServer(control=>{
      control.setEncoding('utf8');control.write('220 10XAgents socket fixture ready\r\n');
      let buffer='',cwd='/',passive=null,renameFrom=null,restartOffset=0;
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
          if(verb==='FEAT'){control.write('211-Features\r\n UTF8\r\n SIZE\r\n MDTM\r\n REST STREAM\r\n211 End\r\n');return;}
          if(verb==='OPTS'||verb==='CLNT'||verb==='NOOP')return reply(200,'OK');
          if(verb==='TYPE'||verb==='MODE'||verb==='STRU')return reply(200,'Mode set');
          if(verb==='PWD')return reply(257,`"${cwd}" is current directory`);
          if(verb==='CWD'){const target=normalize(cwd,arg);if(!dirs.has(target))return reply(550,'Directory not found');cwd=target;return reply(250,'Directory changed');}
          if(verb==='CDUP'){cwd=normalize(cwd,'..');return reply(250,'Directory changed');}
          if(verb==='PASV'){openPassive();return;}
          if(verb==='EPSV'){openPassive();return;}
          if(verb==='REST'){restartOffset=Math.max(0,Number(arg)||0);stats.restCount++;return reply(350,`Restarting at ${restartOffset}`);}
          if(verb==='LIST'||verb==='NLST'){
            if(!pendingData)return reply(425,'Use PASV first');const target=normalize(cwd,arg.replace(/^-[A-Za-z]+\s*/,''));reply(150,'Opening data connection');const socket=await pendingData;socket.end(verb==='NLST'?list(target).split('\r\n').filter(Boolean).map(row=>row.split(' ').at(-1)+'\r\n').join(''):list(target));pendingData=null;return reply(226,'Transfer complete');
          }
          if(verb==='SIZE'){const target=normalize(cwd,arg);return files.has(target)?reply(213,String(files.get(target).length)):reply(550,'File not found');}
          if(verb==='MDTM'){const target=normalize(cwd,arg);return files.has(target)?reply(213,'20261015120000'):reply(550,'File not found');}
          if(verb==='RETR'){
            const target=normalize(cwd,arg);const offset=restartOffset;restartOffset=0;
            if(!files.has(target))return reply(550,'File not found');if(!pendingData)return reply(425,'Use PASV first');reply(150,'Opening data connection');const socket=await pendingData;const content=files.get(target).subarray(offset);pendingData=null;
            if(dropDownloadOnceAt>0&&!stats.droppedDownload&&offset===0&&content.length>dropDownloadOnceAt&&!target.endsWith('.part')){
              stats.droppedDownload=true;socket.write(content.subarray(0,dropDownloadOnceAt),()=>{socket.destroy();reply(426,'Connection closed; transfer aborted');});return;
            }
            socket.end(content);return reply(226,'Transfer complete');
          }
          if(verb==='STOR'||verb==='APPE'){
            const target=normalize(cwd,arg);restartOffset=0;if(!pendingData)return reply(425,'Use PASV first');
            if(verb==='APPE')stats.appeCount++;
            reply(150,'Opening data connection');const socket=await pendingData,chunks=[];let total=0,aborted=false;
            await new Promise((resolveEnd)=>{
              socket.on('data',chunk=>{
                if(aborted)return;
                if(verb==='STOR'&&dropUploadOnceAt>0&&!stats.droppedUpload&&total+chunk.length>=dropUploadOnceAt){
                  const take=Math.max(0,dropUploadOnceAt-total);if(take>0)chunks.push(chunk.subarray(0,take));
                  stats.droppedUpload=true;aborted=true;socket.destroy();resolveEnd();return;
                }
                chunks.push(chunk);total+=chunk.length;
              });
              socket.on('end',resolveEnd);socket.on('close',resolveEnd);socket.on('error',resolveEnd);
            });
            const existing=verb==='APPE'&&files.has(target)?files.get(target):Buffer.alloc(0);
            files.set(target,Buffer.concat([existing,...chunks]));dirs.add(path.posix.dirname(target));pendingData=null;
            return aborted?reply(426,'Connection closed; transfer aborted'):reply(226,'Transfer complete');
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
  return {ready,stats,files,dirs,close:()=>new Promise(resolve=>server.close(resolve))};
}
