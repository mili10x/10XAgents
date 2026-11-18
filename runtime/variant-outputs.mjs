import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash,randomUUID} from 'node:crypto';
import {ActionError,allowedPath} from './orchestrator.mjs';
import {deleteDeliveryFiles} from './output-storage.mjs';

const execute=promisify(execFile),sha=value=>createHash('sha256').update(value).digest('hex');
export const OUTPUT_CHECK_REVISION='viewer-build-v2';
const check=(name,status,detail)=>({name,status,detail:String(detail).slice(0,1800)});
const demand=(condition,message)=>{if(!condition)throw new ActionError(message,409);};
function safeFile(root,relative){const name=allowedPath(relative),file=path.resolve(root,name),canonical=fs.realpathSync(root);demand(file.startsWith(path.resolve(root)+path.sep),'Output path escaped worktree');demand(fs.statSync(file).isFile()&&!fs.lstatSync(file).isSymbolicLink(),'Output must be a real regular file');demand(fs.realpathSync(file).toLowerCase().startsWith((canonical+path.sep).toLowerCase()),'Output junction escaped worktree');return file;}
const normalizedHash=file=>sha(fs.readFileSync(file,'utf8').replaceAll('\r\n','\n'));

/** Narrow known-source adapter: each Viewer variant gets private history, logger, mutex and title. */
export async function preparePrivateViewer(core,task,agent){
  if(task.outputSpec.kind!=='windows-portable')return;
  const dir=path.dirname(task.outputSpec.projectFile),root=task.executionPath;
  const files={app:dir+'/App.xaml.cs',history:dir+'/HistoryService.cs',logger:dir+'/AppLogger.cs',window:dir+'/MainWindow.xaml.cs'};
  const originals=Object.fromEntries(Object.entries(files).map(([key,name])=>[key,fs.readFileSync(safeFile(root,name),'utf8')]));
  demand(originals.app.includes('private const string MutexName = "Local\\\\10xviewer_WPF_v3_Mutex";'),'Private WPF adapter: expected Viewer mutex source was not found');
  for(const name of ['history','logger'])demand(originals[name].includes('Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData)'),'Private WPF adapter: expected data source was not found');
  demand(originals.window.includes('InitializeComponent();'),'Private WPF adapter: expected MainWindow constructor was not found');
  const helperName=dir+'/TenXVariantRuntime.cs',title=`10xviewer · ${agent.name} · ${task.id.slice(0,8)}`;
  const helper=`using System;\nusing System.Diagnostics;\nusing System.IO;\nusing System.Security.Cryptography;\nusing System.Text.Json;\nnamespace TenXViewer { internal static class TenXVariantRuntime {\n internal const string VariantId = ${JSON.stringify(task.id)};\n internal const string MutexName = ${JSON.stringify('Local\\10XAgents-'+task.id)};\n internal const string WindowTitle = ${JSON.stringify(title)};\n internal static string DataRoot => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "10XAgents", "variant-data", VariantId);\n internal static void WriteAudit(string actualTitle) { Directory.CreateDirectory(DataRoot); var exe=Process.GetCurrentProcess().MainModule!.FileName!; File.WriteAllText(Path.Combine(DataRoot,"startup-audit.json"),JsonSerializer.Serialize(new {variantId=VariantId,pid=Environment.ProcessId,dataRoot=DataRoot,mutex=MutexName,title=actualTitle,binarySha256=Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(exe))).ToLowerInvariant()})); }\n} }\n`;
  demand(!fs.existsSync(path.join(root,helperName)),'Private WPF adapter would overwrite an existing helper');
  fs.writeFileSync(path.join(root,helperName),helper);
  fs.writeFileSync(path.join(root,files.app),originals.app.replace('private const string MutexName = "Local\\\\10xviewer_WPF_v3_Mutex";','private const string MutexName = TenXVariantRuntime.MutexName;'));
  for(const name of ['history','logger'])fs.writeFileSync(path.join(root,files[name]),originals[name].replaceAll('Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData)','TenXVariantRuntime.DataRoot'));
  fs.writeFileSync(path.join(root,files.window),originals.window.replace('InitializeComponent();','InitializeComponent();\n            Title = TenXVariantRuntime.WindowTitle;\n            TenXVariantRuntime.WriteAudit(Title);'));
  task.allowedPaths=[...new Set([...task.allowedPaths,...Object.values(files),helperName])];
  task.variantIsolation={helper:helperName,helperHash:normalizedHash(path.join(root,helperName)),files,mutex:'Local\\10XAgents-'+task.id,title,dataRoot:path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local'),'10XAgents','variant-data',task.id)};
  await core.worktrees.checkpoint(task.attemptId,'Private Viewer variant isolation '+task.id);
}

function isolationChecks(task){
  const i=task.variantIsolation;demand(i,'Private WPF isolation manifest is missing');
  demand(normalizedHash(safeFile(task.executionPath,i.helper))===i.helperHash,'Private WPF helper changed; unsafe launch blocked');
  for(const key of ['history','logger']){const code=fs.readFileSync(safeFile(task.executionPath,i.files[key]),'utf8');demand(code.includes('TenXVariantRuntime.DataRoot')&&!code.includes('Environment.SpecialFolder.ApplicationData'),'Operational Viewer data path reappeared; unsafe launch blocked');}
  const app=fs.readFileSync(safeFile(task.executionPath,i.files.app),'utf8'),window=fs.readFileSync(safeFile(task.executionPath,i.files.window),'utf8');demand(app.includes('TenXVariantRuntime.MutexName')&&window.includes('TenXVariantRuntime.WriteAudit(Title)')&&window.includes('TenXVariantRuntime.WindowTitle'),'Private mutex/title/audit hooks changed; unsafe launch blocked');
  return check('private isolation source','passed','Known Viewer history/logger/mutex/title hooks and immutable audit helper checked; this is not a sandbox for arbitrary new feature code');
}

const launchScript=`$ErrorActionPreference='Stop'\n[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)\n$start=[Diagnostics.ProcessStartInfo]::new($env:TENX_VARIANT_EXE)\n$start.UseShellExecute=$false\n$start.WorkingDirectory=[IO.Path]::GetDirectoryName($env:TENX_VARIANT_EXE)\n$start.WindowStyle=[Diagnostics.ProcessWindowStyle]::Hidden\n$owned=[Diagnostics.Process]::Start($start)\ntry {\n $limit=[DateTime]::UtcNow.AddSeconds(15)\n do { Start-Sleep -Milliseconds 250; $owned.Refresh(); if($owned.HasExited){throw 'Variant exited before a window was observed'} } while($owned.MainWindowHandle -eq 0 -and [DateTime]::UtcNow -lt $limit)\n if($owned.MainWindowHandle -eq 0){throw 'Variant window was not observed'}\n $auditPath=Join-Path $env:TENX_VARIANT_DATA 'startup-audit.json'\n if(!(Test-Path -LiteralPath $auditPath)){throw 'Variant startup audit missing'}\n $audit=Get-Content -LiteralPath $auditPath -Raw|ConvertFrom-Json\n if($audit.pid -ne $owned.Id -or $audit.variantId -ne $env:TENX_VARIANT_ID -or $audit.binarySha256 -ne $env:TENX_VARIANT_HASH -or $audit.dataRoot -ne $env:TENX_VARIANT_DATA -or $audit.mutex -ne $env:TENX_VARIANT_MUTEX -or $owned.MainWindowTitle -ne $env:TENX_VARIANT_TITLE -or $audit.title -ne $owned.MainWindowTitle){throw 'Variant runtime audit/window identity mismatch'}\n @{pid=$owned.Id;windowHandle=$owned.MainWindowHandle.ToInt64();title=$owned.MainWindowTitle;audit=$audit}|ConvertTo-Json -Depth 4 -Compress\n} finally { if($owned -and !$owned.HasExited){$owned.Kill();$owned.WaitForExit(5000)|Out-Null} }\n`;

export class VariantOutputCollector {
  constructor({orchestrator,executeCommand=execute,launchCheck,archiveDirectory}={}){this.core=orchestrator;this.execute=executeCommand;this.launchCheck=launchCheck;this.archiveDirectory=archiveDirectory;this.owned=new Set();this.closed=false;this.root=path.join(orchestrator.dataRoot,'outputs');fs.mkdirSync(this.root,{recursive:true});}
  async command(...args){demand(!this.closed,'Output verification is closing');const pending=this.execute(...args);if(pending.child)this.owned.add(pending.child);try{return await pending;}catch(error){const detail=String(error.stderr||error.stdout||error.message).trim().slice(0,12000);error.message=detail;error.stderr=detail;throw error;}finally{if(pending.child)this.owned.delete(pending.child);}}
  async close(){this.closed=true;await Promise.allSettled([...this.owned].map(child=>this.core.engine.stopProcess?.(child)));}
  async collect(task,agent){
    const checks=[];const actual=(await this.core.artifact(task)).value;
    if(!!task.apiKeyId){demand(this.core.apiDeliveryVerified(task),'Exact API key/model/workspace delivery is not proven');checks.push(check('API delivery','passed',`${task.provider}: exact request ${task.attemptId}, model ${task.apiModel}, verified owned workspace`));}
    else{demand(task.nativeReceipt?.observed&&task.nativeReceipt.requestId===task.attemptId&&task.nativeReceipt.threadId===task.threadId&&task.workspaceVerified,'Native correlated request/workspace delivery is not proven');checks.push(check('native delivery','passed',`${task.provider}: exact request ${task.attemptId}, thread ${task.threadId}, verified owned workspace`));}
    demand(task.response&&actual.changedFiles.length,'Delivered prose has no scoped changed source artifact');
    if(task.outputSpec.kind==='windows-portable')demand(actual.changedFiles.some(n=>/\.(cs|xaml)$/i.test(n)&&n!==task.variantIsolation?.helper),'Windows feature output needs real source changes beyond the private harness');
    if((await this.core.worktrees.git(task.executionPath,['status','--porcelain'])).trim())await this.core.worktrees.checkpoint(task.attemptId,'Autonomous delivered variant '+task.id);
    const committed=(await this.core.artifact(task)).value;demand(committed.digest===actual.digest,'Source changed while checkpointing delivered output');task.artifact=committed;
    checks.push(check('scoped committed source','passed',committed.head));
    const dir=path.join(this.root,task.id);fs.mkdirSync(dir,{recursive:true});let emitted,filename,kind=task.outputSpec.kind;
    if(kind==='file'){emitted=safeFile(task.executionPath,task.outputSpec.path);demand(committed.changedFiles.includes(task.outputSpec.path),'Requested output file was not delivered by this task');filename=path.basename(emitted);checks.push(check('requested file','passed',`${filename}: actual ${fs.statSync(emitted).size} bytes`));}
    else {
      checks.push(isolationChecks(task));demand(process.platform==='win32'||this.launchCheck,'Windows variant checks are unavailable on this host');
      const project=safeFile(task.executionPath,task.outputSpec.projectFile),projectXml=fs.readFileSync(project,'utf8');demand(!/<(?:Exec|UsingTask|Import)\b/i.test(projectXml),'Custom external MSBuild execution needs separate review');
      const feed=path.join(this.core.dataRoot,'offline-restore-feed');fs.mkdirSync(feed,{recursive:true});const build=path.join(dir,'build');fs.mkdirSync(build,{recursive:true});
      // Writers may already have built locally. Keep their generated obj source out of the
      // SDK Compile glob when the collector moves its own intermediate directory outside.
      const obj=path.join(dir,'obj')+path.sep,isolatedBuild=[`-p:BaseIntermediateOutputPath=${obj}`,`-p:MSBuildProjectExtensionsPath=${obj}`,'-p:DefaultItemExcludes=**/obj/**'];
      await this.command('dotnet',['restore',project,'--source',feed,'--ignore-failed-sources','-r','win-x64','-p:SelfContained=false',...isolatedBuild],{cwd:task.executionPath,windowsHide:true,timeout:120000,maxBuffer:2*1024*1024});checks.push(check('offline restore','passed','Only existing SDK/cache and an empty local source; no package feed or installation'));
      await this.command('dotnet',['publish',project,'-c','Release','--no-restore','-r','win-x64','--self-contained','false','-o',build,'-p:PublishSingleFile=true','-p:PublishTrimmed=false',...isolatedBuild],{cwd:task.executionPath,windowsHide:true,timeout:120000,maxBuffer:2*1024*1024});
      const exe=safeFile(build,task.outputSpec.executable),binarySha=sha(fs.readFileSync(exe));checks.push(check('Windows build','passed',`Framework-dependent .NET 8 Windows executable; SHA256 ${binarySha}`));
      let proof=null;try{if(this.launchCheck)proof=await this.launchCheck({task,exe,binarySha});else{const script=path.join(dir,'verify-private-window.ps1');fs.writeFileSync(script,launchScript);const result=await this.command('powershell.exe',['-NoProfile','-NonInteractive','-File',script],{windowsHide:true,timeout:25000,maxBuffer:1024*1024,env:{...process.env,TENX_VARIANT_EXE:exe,TENX_VARIANT_DATA:task.variantIsolation.dataRoot,TENX_VARIANT_ID:task.id,TENX_VARIANT_HASH:binarySha,TENX_VARIANT_MUTEX:task.variantIsolation.mutex,TENX_VARIANT_TITLE:task.variantIsolation.title}});proof=JSON.parse(result.stdout.trim());}
        demand(proof?.pid&&proof.windowHandle&&proof.audit?.binarySha256===binarySha&&proof.audit?.variantId===task.id&&proof.audit?.dataRoot===task.variantIsolation.dataRoot&&proof.audit?.mutex===task.variantIsolation.mutex&&proof.title===task.variantIsolation.title,'Actual private window/startup audit proof is incomplete');checks.push(check('private runtime window','passed',`Owned PID ${proof.pid}, HWND ${proof.windowHandle}, actual title, unique mutex/private data and exact binary audit observed; feature acceptance remains separate`));
      }catch(error){proof=null;checks.push(check('private runtime window','unproven',`Build exists but actual launch/readiness could not be verified: ${error.stderr||error.message}. No policy bypass or successful launch is claimed.`));}
      fs.writeFileSync(path.join(build,'10XAgents-variant-evidence.json'),JSON.stringify({taskId:task.id,agentId:agent.id,commit:committed.head,artifactDigest:committed.digest,binarySha256:binarySha,checks,proof},null,2));
      filename=`${task.id.slice(0,8)}-${task.outputSpec.executable.replace(/\.exe$/i,'')}.zip`;emitted=path.join(dir,randomUUID()+'-'+filename);
      if(this.archiveDirectory)await this.archiveDirectory(build,emitted);else{const script=path.join(dir,'archive.ps1');fs.writeFileSync(script,"Add-Type -AssemblyName System.IO.Compression.FileSystem\n[IO.Compression.ZipFile]::CreateFromDirectory($env:TENX_ARCHIVE_SOURCE,$env:TENX_ARCHIVE_FILE)\n");await this.command('powershell.exe',['-NoProfile','-NonInteractive','-File',script],{windowsHide:true,timeout:30000,maxBuffer:1024*1024,env:{...process.env,TENX_ARCHIVE_SOURCE:build,TENX_ARCHIVE_FILE:emitted}});}
    }
    demand((await this.core.artifact(task)).value.digest===committed.digest&&(await this.core.worktrees.git(task.executionPath,['rev-parse','HEAD'])).trim()===committed.head,'Source changed during output verification');
    const outputId=randomUUID(),bytes=fs.readFileSync(emitted),stored=path.join(dir,outputId+'-'+filename);fs.copyFileSync(emitted,stored);const output={id:outputId,outputId,taskId:task.id,agentId:agent.id,title:task.title,kind,filename,url:`/api/outputs/${task.id}/${outputId}`,sha256:sha(bytes),commit:committed.head,checks,path:stored,size:bytes.length};
    task.verification={status:checks.some(c=>c.status!=='passed')?'failed':'passed',kind:'automated-output',revision:OUTPUT_CHECK_REVISION,commit:committed.head,artifactDigest:committed.digest,checks};return output;
  }
  availability(output){if(output.deletion)return {status:output.deletion.status==='deleted'?'deleted':'delete_pending',error:output.deletion.error||'خروجی با درخواست شما حذف شده است.'};try{const file=safeFile(path.join(this.root,output.taskId),path.basename(output.path));return fs.statSync(file).size===output.size&&(!output.manualReview?.accepted||sha(fs.readFileSync(file))===output.sha256)?{status:'available'}:{status:'invalid',error:'اندازهٔ فایل با خروجی ثبت‌شده مطابقت ندارد.'};}catch{return {status:'missing',error:'فایل خروجی در آرشیو موجود یا قابل دسترسی نیست.'};}}
  verifyDownload(output){
    demand(!output.deletion,'این خروجی حذف شده یا در حال حذف است.');
    let file;try{file=safeFile(path.join(this.root,output.taskId),path.basename(output.path));}catch(error){if(error.code==='ENOENT')throw new ActionError('فایل خروجی در آرشیو یافت نشد.',404);throw new ActionError('فایل خروجی در آرشیو قابل دسترسی نیست.',409);}
    demand(fs.statSync(file).size===output.size&&sha(fs.readFileSync(file))===output.sha256,'محتوای فایل با هش خروجی ثبت‌شده مطابقت ندارد؛ دریافت متوقف شد.');return file;
  }
  deleteOutputFiles(run,output){
    demand([run.id,output.id,output.taskId].every(id=>/^[0-9a-f-]{36}$/i.test(id)),'Invalid archive identity');
    const dir=path.join(this.root,run.id),targets=[];
    if(output.kind==='run-report'){
      if(fs.existsSync(dir))for(const name of fs.readdirSync(dir))if(/^[0-9a-f-]{36}-autonomous-run-report\.json$/i.test(name))targets.push(path.join(dir,name));
    }else{
      demand(!run.outputs.some(o=>o.id!==output.id&&o.taskId===output.taskId&&!o.deletion),'Shared output directory requires individual ownership review');
      targets.push(path.join(this.root,output.taskId));
    }
    // Include previous cached bundles and abandoned bundle stages, which contain copies.
    if(fs.existsSync(dir))for(const name of fs.readdirSync(dir))if(/^[0-9a-f-]{36}-10XAgents-[0-9a-f]{8}-outputs\.zip$/i.test(name)||name.startsWith('bundle-stage-'))targets.push(path.join(dir,name));
    if(run.bundle?.path)targets.push(run.bundle.path);
    return deleteDeliveryFiles(this.root,targets);
  }
  async bundle(run){
    demand(!run.deliveryRemovedAt,'بخشی از خروجی‌ها با درخواست شما حذف شده؛ بستهٔ کامل بازسازی نمی‌شود.');
    demand(run.status==='succeeded'&&run.taskIds.length>0,'بستهٔ کامل فقط برای اجرای موفق آماده می‌شود.');
    const outputs=run.outputs.filter(o=>o.kind!=='run-report').sort((a,b)=>a.id.localeCompare(b.id)),report=run.outputs.find(o=>o.kind==='run-report');
    demand(outputs.length===run.taskIds.length&&new Set(outputs.map(o=>o.taskId)).size===run.taskIds.length&&outputs.every(o=>run.taskIds.includes(o.taskId)&&this.core.task(o.taskId).verification?.status==='passed')&&report,'فایل‌های نهایی یا گزارش این اجرا کامل نیست.');
    const items=[...outputs,report],sources=items.map(o=>({item:o,file:this.verifyDownload(o)}));
    const signature=sha(JSON.stringify({runId:run.id,files:items.map(o=>({id:o.id,sha256:o.sha256,size:o.size,filename:o.filename}))}));
    if(run.bundle?.signature===signature){this.verifyDownload(run.bundle);return run.bundle;}
    const dir=path.join(this.root,run.id);fs.mkdirSync(dir,{recursive:true});const stage=fs.mkdtempSync(path.join(dir,'bundle-stage-'));
    const id=randomUUID(),filename=`10XAgents-${run.id.slice(0,8)}-outputs.zip`,stored=path.join(dir,id+'-'+filename);
    try{
      const files=[];
      for(const {item:o,file} of sources){
        demand(o.filename===path.basename(o.filename)&&!/[<>:"/\\|?*\x00-\x1f]/.test(o.filename),'نام فایل خروجی برای بسته‌بندی معتبر نیست.');
        const relative=o.kind==='run-report'?'autonomous-run-report.json':`agents/${o.taskId}/${o.filename}`,destination=path.join(stage,...relative.split('/'));
        fs.mkdirSync(path.dirname(destination),{recursive:true});fs.copyFileSync(file,destination);demand(sha(fs.readFileSync(destination))===o.sha256,'فایل هنگام بسته‌بندی تغییر کرد.');
        const agent=run.agents.find(a=>a.id===o.agentId);files.push({path:relative,outputId:o.id,taskId:o.taskId,agentId:o.agentId,agent:agent?.name||o.agentId,profileId:agent?.profileId,title:o.title,kind:o.kind,size:o.size,sha256:o.sha256,commit:o.commit});
      }
      fs.writeFileSync(path.join(stage,'manifest.json'),JSON.stringify({runId:run.id,projectId:run.projectId,conversationId:run.conversationId,status:run.status,source:run.source,successScope:run.successScope,files},null,2));
      if(this.archiveDirectory)await this.archiveDirectory(stage,stored);else{
        const script=path.join(dir,'archive-bundle.ps1');fs.writeFileSync(script,"$ErrorActionPreference='Stop'\nAdd-Type -AssemblyName System.IO.Compression\nAdd-Type -AssemblyName System.IO.Compression.FileSystem\n$root=[IO.Path]::GetFullPath($env:TENX_ARCHIVE_SOURCE)\n$archive=[IO.Compression.ZipFile]::Open($env:TENX_ARCHIVE_FILE,[IO.Compression.ZipArchiveMode]::Create)\ntry {Get-ChildItem -LiteralPath $root -File -Recurse | ForEach-Object {$entry=$_.FullName.Substring($root.Length+1).Replace('\\','/'); [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,$_.FullName,$entry) | Out-Null}} finally {$archive.Dispose()}\n");
        await this.command('powershell.exe',['-NoProfile','-NonInteractive','-File',script],{windowsHide:true,timeout:30000,maxBuffer:1024*1024,env:{...process.env,TENX_ARCHIVE_SOURCE:stage,TENX_ARCHIVE_FILE:stored}});
      }
      for(const o of items)this.verifyDownload(o);
      return {id,outputId:id,taskId:run.id,agentId:run.agents[0]?.id,title:'همهٔ خروجی‌های این اجرا',kind:'run-bundle',filename,url:`/api/outputs/${run.id}/${id}`,sha256:sha(fs.readFileSync(stored)),size:fs.statSync(stored).size,path:stored,signature,createdAt:new Date().toISOString(),checks:[],commit:run.source?.snapshotCommit};
    }finally{demand(fs.realpathSync(stage).toLowerCase().startsWith((fs.realpathSync(dir)+path.sep).toLowerCase()),'Bundle staging escaped the output directory');fs.rmSync(stage,{recursive:true,force:true});}
  }
}
