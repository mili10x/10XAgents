using System;
using System.IO;
using System.Linq;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using TenXAccess.Core;

namespace TenXMultiSpace.Services;

// The private Node API asks the owning Windows host to use its in-process access core.
// Site summaries deliberately contain no password or token values.
public static class AccessController
{
    private static string Revision(SiteProfile site) => site.UpdatedAt?.ToUniversalTime().Ticks.ToString() ?? "";
    private static object Backend() => new {owner="10XAgents",mode="in_process",networkId=DirectAccessNetwork.ConfiguredId()??"",version=typeof(AccessController).Assembly.GetName().Version?.ToString(),pid=Environment.ProcessId,registry=SiteManager.ConfigFilePath,credentialPrefix="10XAgents:",capabilities=new[]{"sites","site","test","list","read","write","upload","download","mkdir","copy","move","delete","activity","cpanel-uapi","site-metadata","pending","verify","resolve"}};
    private static string Required(JObject payload, string name) =>
        payload[name]?.ToString() ?? throw new InvalidDataException("فیلد لازم موجود نیست.");

    private static object Summary(SiteProfile site) => new
    {
        id=site.Id,revision=Revision(site),name=site.Name,domain=site.Domain,localPath=site.LocalPath,remotePath=site.RemotePath,protocol=site.Protocol,
        ftp=new {host=site.Ftp?.Host,port=site.Ftp?.Port,user=site.Ftp?.User,secure=site.Ftp?.Secure,
            protocol=site.Ftp==null?null:TransferProtocol.Resolve(site.Ftp),
            hostKeySha256=site.Ftp?.HostKeySha256,privateKeyPath=site.Ftp?.PrivateKeyPath,
            hasPrivateKeyPassphrase=site.Ftp?.HasPrivateKeyPassphrase==true},
        cpanel=new {url=site.Cpanel?.Url,username=site.Cpanel?.Username},
        ssh=site.Ssh==null?null:new {host=site.Ssh.Host,port=site.Ssh.Port,username=site.Ssh.Username,privateKeyPath=site.Ssh.PrivateKeyPath},
        database=site.Database==null?null:new {host=site.Database.Host,port=site.Database.Port,name=site.Database.Name,user=site.Database.User,useWpCli=site.Database.UseWpCli},
        wordpress=site.WordPress==null?null:new {url=site.WordPress.Url,adminUser=site.WordPress.AdminUser,apiUrl=site.WordPress.ApiUrl,path=site.WordPress.Path},
        services=new {ftp=site.Ftp!=null,cpanel=site.Cpanel!=null,ssh=site.Ssh!=null,database=site.Database!=null},
        credentials=new {ftp=site.Ftp?.HasCredential==true||!string.IsNullOrWhiteSpace(site.Ftp?.PrivateKeyPath),cpanel=site.Cpanel?.HasCredential==true,ssh=site.Ssh?.HasCredential==true,database=site.Database?.HasCredential==true}
    };

    private static string Remote(JObject payload, string name="remotePath")
    {
        string value=Required(payload,name).Trim();
        if (value.Length is < 1 or > 512 || value.Contains('\\') || value.IndexOfAny(new[]{'\0','\r','\n',':'})>=0 || value.Split('/').Any(p=>p==".."||p=="."))
            throw new InvalidDataException("مسیر انتقال معتبر نیست.");
        return value;
    }

    private static object Mutation(FtpMutationResult result) => new
    {
        remotePath=result.RemotePath,bytes=result.Bytes,sha256=result.Sha256,verified=result.Verified,
        writeConfirmed=result.WriteConfirmed,contentMatched=result.ContentMatched,uncertainState=result.UncertainState,
        observedSha256=result.ObservedSha256,observedBytes=result.ObservedBytes,dispatched=result.Dispatched,
        operationId=result.OperationId,lockId=result.LockId,
        previousExisted=result.PreviousExisted,previousSha256=result.PreviousSha256,backupPath=result.BackupPath,rolledBack=result.RolledBack
    };

    public static async Task<object> HandleAsync(string? action, JObject payload)
    {
        if (action=="access_identity") return new {backend=Backend()};

        if (action=="access_site")
        {
            var site=SiteManager.GetSite(Required(payload,"siteId"));
            return new {backend=Backend(),site=site==null?null:Summary(site)};
        }
        if (action=="access_sites")
            return new {readAt=DateTimeOffset.UtcNow.ToString("O"),backend=Backend(),sites=SiteManager.GetAllSites().Values.OrderBy(s=>s.Id,StringComparer.OrdinalIgnoreCase).Select(Summary).ToArray()};

        if (action=="access_credentials")
            return new {success=true,backend=Backend(),credentials=WindowsCredentialManager.ListCredentials("10XAgents:").Select(c=>new {target=c.TargetName,username=c.UserName,lastWritten=c.LastWritten}).ToArray()};

        if (action=="access_save_credential")
        {
            string credentialSite=Required(payload,"siteId"),kind=Required(payload,"kind"),username=payload["username"]?.ToString()??"",secret=Required(payload,"secret");
            if(!Regex.IsMatch(credentialSite,@"\A[a-zA-Z0-9_-]{1,80}\z") || SiteManager.GetSite(credentialSite)==null || !Regex.IsMatch(kind,@"\A[a-zA-Z0-9_-]{1,64}\z") || username.Length>250 || secret.Length is < 1 or > 4096)
                throw new InvalidDataException("اطلاعات اعتبارنامه معتبر نیست.");
            SiteManager.SaveCredential(credentialSite,kind,username,secret);
            ActivityLogger.Log("success","اعتبارنامهٔ سایت ذخیره شد.",credentialSite);
            return new {success=true,backend=Backend()};
        }

        if (action=="access_project_saved")
        {
            ActivityLogger.Log("success","اطلاعات پروژه ذخیره شد: "+Required(payload,"projectName"),payload["siteId"]?.ToString());
            return new {success=true};
        }

        if (action=="access_network")
            return new {success=true,backend=Backend(),selectedId=DirectAccessNetwork.ConfiguredId(),adapters=DirectAccessNetwork.AvailableAdapters().Select(a=>new {id=a.Id,name=a.Name,address=a.Address.ToString()}).ToArray()};
        if (action=="access_select_network")
        {
            DirectAccessNetwork.ConfigureAdapter(Required(payload,"adapterId"));
            return new {success=true,backend=Backend()};
        }

        if (action=="access_import_history")
        {
            var receipt=LegacyAccessHistory.Import(ActivityLogger.DataRoot,LegacyAccessHistory.DefaultSource);
            string sitesPath=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),"10xAccess","sites.json");
            var sitesReceipt=LegacyAccessHistory.ArchiveSites(ActivityLogger.DataRoot,sitesPath);
            return new {success=true,backend=Backend(),receipt=new {sha256=receipt.Sha256,bytes=receipt.Bytes,lines=receipt.Lines,valid=receipt.Valid,invalid=receipt.Invalid,siteCount=sitesReceipt.Sites,sitesSha256=sitesReceipt.Sha256}};
        }
        if (action=="access_legacy_sites")
        {
            var sites=LegacyAccessHistory.ReadArchivedSites(ActivityLogger.DataRoot);
            return new {success=true,backend=Backend(),sites=sites.Select(pair=>new {id=pair.Key,profile=pair.Value}).ToArray()};
        }
        if (action=="access_merge_missing")
        {
            var changes=SiteManager.ImportMissingLegacy();
            return new {success=true,backend=Backend(),changes=changes.Select(pair=>new {siteId=pair.Key,fields=pair.Value}).ToArray()};
        }

        if (action=="access_history")
        {
            int limit=Math.Clamp(payload["limit"]?.Value<int>()??70,1,200);
            int offset=Math.Clamp(payload["offset"]?.Value<int>()??0,0,1000000);
            if(payload["timeline"]?.Value<bool>()==true)
                return new {backend=Backend(),page=ActivityLogger.Timeline(limit,offset,payload["attention"]?.Value<bool>()==true,
                    payload["forHarness"]?.Value<bool>()==true,payload["siteId"]?.ToString())};
            var history=ActivityLogger.GetHistory(limit,offset,null);
            return new {success=true,backend=Backend(),total=history.total,offset,logs=history.logs.Select(log=>new {id=log.Id,at=log.Timestamp,type=log.Type,message=log.Message,siteId=log.SiteId}).ToArray()};
        }
        if (action=="access_clear_history")
        {
            if(payload["confirm"]?.ToString()!="CLEAR")throw new InvalidDataException("برای پاک‌کردن نمایش رویدادها تأیید دقیق لازم است.");
            string backup=ActivityLogger.ClearHistoryWithBackup();
            return new {success=true,backend=Backend(),backupPath=backup};
        }

        string id=Required(payload,"siteId");
        if (SiteManager.GetSite(id)==null && action!="access_save_site")
            throw new InvalidDataException("سایت پیدا نشد.");

        if (action=="access_credential_types")
        {
            string prefix=$"10XAgents:{id}:";
            var credentials=WindowsCredentialManager.ListCredentials(prefix)
                .Where(c=>c.TargetName.StartsWith(prefix,StringComparison.OrdinalIgnoreCase))
                .Select(c=>new {kind=c.TargetName[prefix.Length..],lastWritten=c.LastWritten}).ToArray();
            return new {success=true,backend=Backend(),credentials};
        }

        if (action=="access_test")
        {
            string service=Required(payload,"service");
            if (service=="ftp")
            {
                var (ok,message,_) = await FtpService.TestConnectionAsync(id);
                return new {success=ok,message,backend=Backend()};
            }
            if (service=="cpanel")
            {
                var (ok,message)=await CpanelService.TestConnectionAsync(id);
                return new {success=ok,message,backend=Backend()};
            }
            throw new InvalidDataException("نوع اتصال معتبر نیست.");
        }
        if (action=="access_site_metadata")
        {
            if (payload.Properties().Any(p => p.Name != "operation" && p.Name != "siteId")) throw new InvalidDataException("Unexpected metadata argument.");
            var site = SiteManager.GetSite(id) ?? throw new InvalidDataException("Unknown site.");
            if (!Uri.TryCreate(site.Cpanel?.Url, UriKind.Absolute, out var endpoint) || endpoint.Scheme != "https" || endpoint.UserInfo.Length > 0 || endpoint.Query.Length > 0 || endpoint.Fragment.Length > 0)
                throw new InvalidDataException("The site requires a configured HTTPS cPanel endpoint.");
            var metadata = await SiteMetadata.ReadAsync(site, Required(payload, "operation"), async (module, function, parameters) =>
            {
                var (ok, _, document) = await CpanelService.CallUapiAsync(id, module, function, parameters);
                return ok && document != null ? document : throw new InvalidDataException("Hosting metadata unavailable.");
            });
            return new {success=true,backend=Backend(),metadata};
        }
        if (action=="access_cpanel_call")
        {
            string module=Required(payload,"module").Trim(),function=Required(payload,"function").Trim();
            if (!Regex.IsMatch(module,@"\A[A-Za-z][A-Za-z0-9_]{0,79}\z") || !Regex.IsMatch(function,@"\A[A-Za-z][A-Za-z0-9_]{0,79}\z"))
                throw new InvalidDataException("نام ماژول یا تابع cPanel معتبر نیست.");
            if (!string.Equals(payload["confirmOperation"]?.ToString(),module+"."+function,StringComparison.Ordinal))
                throw new InvalidDataException("تأیید عملیات cPanel با ماژول و تابع تطابق ندارد.");
            var parameters=new System.Collections.Generic.Dictionary<string,string>(StringComparer.Ordinal);
            if (payload["parameters"] is JObject inputParameters)
            {
                if (inputParameters.Properties().Count()>50) throw new InvalidDataException("تعداد پارامترهای cPanel بیشتر از حد مجاز است.");
                foreach (var property in inputParameters.Properties())
                {
                    if (!Regex.IsMatch(property.Name,@"\A[A-Za-z0-9_][A-Za-z0-9_.-]{0,79}\z") || property.Value.Type is JTokenType.Object or JTokenType.Array)
                        throw new InvalidDataException("پارامترهای cPanel باید کلید و مقدار ساده داشته باشند.");
                    string value=property.Value.ToString();
                    if (value.Length>4096) throw new InvalidDataException("مقدار پارامتر cPanel بیشتر از حد مجاز است.");
                    parameters[property.Name]=value;
                }
            }
            var (ok,message,data)=await CpanelService.CallUapiAsync(id,module,function,parameters);
            JToken? response=null;
            if (data!=null) { using (data) response=JToken.Parse(data.RootElement.GetRawText()); }
            ActivityLogger.Log(ok?"success":"error",$"cPanel UAPI {module}.{function}: {message}",id);
            return new {success=ok,message,backend=Backend(),module,function,data=response};
        }
        string? operationId = payload["operationId"]?.ToString();
        string? precondition = payload["expectedSha256"]?.ToString();
        if (action?.StartsWith("access_ftp_", StringComparison.Ordinal) == true)
        {
            if ((payload["expectedNetworkId"] is JValue network && network.ToString() != (DirectAccessNetwork.ConfiguredId() ?? "")) ||
                (payload["expectedSiteRevision"] is JValue revision && revision.ToString() != Revision(SiteManager.GetSite(id)!)))
                return new { success=false, message="پروفایل یا شبکه تغییر کرده است.", backend=Backend(), result=new { dispatched=false } };
        }
        if (action is "access_ftp_pending" or "access_ftp_verify" or "access_ftp_resolve")
        {
            using var guard = SiteManager.OpenTransfer(id);
            if (action == "access_ftp_pending")
            {
                var entry = guard.Pending();
                object? pending = entry == null ? null : new
                {
                    siteId=entry.SiteId, operationId=entry.OperationId, remotePath=entry.RemotePath,
                    kind=entry.Kind, lockId=entry.LockId, active=false, startedAt=entry.StartedAt,
                    secondaryPath=entry.SecondaryPath,
                    secondaryObservedSha256=entry.SecondaryPath==null?null:await FtpWorkspaceService.ObserveAsync(entry.SiteId,entry.SecondaryPath),
                    observedSha256=await FtpWorkspaceService.ObserveAsync(entry.SiteId, entry.RemotePath)
                };
                return new { success=true, backend=Backend(), pending };
            }
            string remotePath=FtpService.NormalizeRemotePath(Remote(payload)).TrimEnd('/');
            if (action=="access_ftp_verify")
            {
                string? observedSha256=await FtpWorkspaceService.ObserveAsync(id, remotePath);
                return new { success=observedSha256!=null, backend=Backend(), remotePath, observedSha256 };
            }
            string lockId=Required(payload,"lockId");
            string expected=Required(payload,"expectedObservedSha256");
            bool released=await guard.ReleaseAsync(remotePath, Required(payload,"operationId"), lockId, expected,
                Required(payload,"reason"), payload["adapterOnly"]?.Value<bool>()==true,
                () => FtpWorkspaceService.ObserveAsync(id,remotePath), TransferApproval.ConfirmAsync,
                path => FtpWorkspaceService.ObserveAsync(id,path),
                payload["secondaryPath"]?.Type==JTokenType.String ? FtpService.NormalizeRemotePath(Remote(payload,"secondaryPath")).TrimEnd('/') : null,
                payload["expectedSecondaryObservedSha256"]?.Value<string>());
            return new { success=released, released, verified=released, backend=Backend(), operationId, lockId, remotePath,
                secondaryPath=guard.SecondaryPath,secondaryObservedSha256=guard.SecondaryObservedSha256,
                observedSha256=released ? expected.ToLowerInvariant() : null };
        }
        if (action=="access_ftp_list")
        {
            string remotePath=payload["remotePath"]?.ToString()??"";
            if (remotePath.Length>512 || remotePath.Contains('\\') || remotePath.Split('/').Any(p=>p==".."||p=="."))
                throw new InvalidDataException("مسیر FTP معتبر نیست.");
            var (ok,message,items)=await FtpService.ListDirectoryAsync(id,remotePath);
            return new {success=ok,message,backend=Backend(),count=items?.Count??0,items=items?.Take(501).Select(item=>new {name=item.Name,path=item.FullPath,directory=item.IsDirectory,size=item.Size,modified=item.Modified,permissions=item.Permissions}).ToArray()};
        }
        if (action=="access_ftp_read")
        {
            string remotePath=Remote(payload);
            int maxBytes=Math.Clamp(payload["maxBytes"]?.Value<int>()??4*1024*1024,1,4*1024*1024);
            var (ok,message,file)=await FtpWorkspaceService.ReadTextAsync(id,remotePath,maxBytes);
            return new {success=ok,message,backend=Backend(),file=file==null?null:new {remotePath=file.RemotePath,content=file.Content,bytes=file.Bytes,sha256=file.Sha256}};
        }
        if (action=="access_ftp_write")
        {
            string remotePath=Remote(payload);
            string content=payload["content"]?.ToString()??throw new InvalidDataException("محتوای فایل لازم است.");
            if (Encoding.UTF8.GetByteCount(content)>4*1024*1024) throw new InvalidDataException("ویرایش مستقیم فایل بیشتر از ۴ مگابایت مجاز نیست.");
            string expected=payload["expectedSha256"]?.ToString()??"";
            if (expected.Length>0&&!Regex.IsMatch(expected,@"\A(?:absent|[a-fA-F0-9]{64})\z")) throw new InvalidDataException("SHA-256 مورد انتظار معتبر نیست.");
            var (ok,message,result)=await FtpWorkspaceService.WriteTextVerifiedAsync(id,remotePath,content,string.IsNullOrEmpty(expected)?null:expected,operationId);
            return new {success=ok,message,backend=Backend(),result=result==null?null:Mutation(result)};
        }
        if (action=="access_ftp_upload")
        {
            string remotePath=Remote(payload),localPath=Required(payload,"localPath");
            if (localPath.Length>2048||!Path.IsPathFullyQualified(localPath)) throw new InvalidDataException("مسیر فایل محلی باید کامل و معتبر باشد.");
            var (ok,message,result)=await FtpWorkspaceService.UploadVerifiedAsync(id,localPath,remotePath,precondition,operationId,payload["expectedContentSha256"]?.ToString());
            return new {success=ok,message,backend=Backend(),result=result==null?null:Mutation(result)};
        }
        if (action=="access_ftp_download")
        {
            string remotePath=Remote(payload),localPath=payload["localPath"]?.ToString()??"";
            if (localPath.Length>0&&(!Path.IsPathFullyQualified(localPath)||localPath.Length>2048)) throw new InvalidDataException("مسیر دانلود محلی معتبر نیست.");
            var (ok,message,download)=await FtpWorkspaceService.DownloadAsync(id,remotePath,string.IsNullOrWhiteSpace(localPath)?null:localPath);
            return new {success=ok,message,backend=Backend(),download=download==null?null:new {exportPath=download.ExportPath,bytes=download.Bytes,sha256=download.Sha256.ToLowerInvariant()}};
        }
        if (action=="access_ftp_mkdir")
        {
            string remotePath=Remote(payload);
            var (ok,message,result)=await FtpWorkspaceService.CreateDirectoryReceiptAsync(id,remotePath,precondition,operationId);
            return new {success=ok,message,backend=Backend(),remotePath,result=result==null?null:Mutation(result)};
        }
        if (action is "access_ftp_copy" or "access_ftp_move")
        {
            string source=Remote(payload,"sourcePath"),destination=Remote(payload,"destinationPath");
            var operation=action=="access_ftp_copy"
                ? await FtpWorkspaceService.CopyFileAsync(id,source,destination,precondition,operationId,payload["expectedSourceSha256"]?.ToString())
                : await FtpWorkspaceService.MoveFileAsync(id,source,destination,precondition,operationId,payload["expectedSourceSha256"]?.ToString());
            return new {success=operation.success,message=operation.message,backend=Backend(),result=operation.result==null?null:Mutation(operation.result)};
        }
        if (action=="access_ftp_delete")
        {
            string remotePath=Remote(payload),confirm=Required(payload,"confirmPath");
            if (!string.Equals(remotePath,confirm,StringComparison.Ordinal)) throw new InvalidDataException("تأیید مسیر حذف با مقصد تطابق ندارد.");
            var (ok,message,result)=await FtpWorkspaceService.DeleteWithBackupAsync(id,remotePath,payload["isDirectory"]?.Value<bool>()==true,precondition,operationId);
            return new {success=ok,message,backend=Backend(),result=result==null?null:Mutation(result)};
        }
        if (action=="access_activity")
        {
            int limit=Math.Clamp(payload["limit"]?.Value<int>()??70,1,200);
            int offset=Math.Clamp(payload["offset"]?.Value<int>()??0,0,1000000);
            var history=ActivityLogger.GetHistory(limit,offset,id);
            return new {success=true,backend=Backend(),total=history.total,offset,logs=history.logs.Select(log=>new {id=log.Id,at=log.Timestamp,type=log.Type,message=log.Message,siteId=log.SiteId}).ToArray()};
        }
        if (action=="access_delete_site")
        {
            if (!string.Equals(id,Required(payload,"confirmSiteId"),StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("تأیید شناسهٔ سایت معتبر نیست.");
            return new {success=SiteManager.DeleteSite(id),backend=Backend()};
        }
        if (action=="access_save_site")
        {
            var input=payload["site"] as JObject ?? throw new InvalidDataException("اطلاعات سایت معتبر نیست.");
            string name=input["name"]?.ToString()?.Trim()??"";
            if (name.Length is < 1 or > 120) throw new InvalidDataException("نام سایت معتبر نیست.");
            var site=SiteManager.GetSite(id)??new SiteProfile { Id=id };
            site.Name=name;
            site.Domain=input["domain"]?.ToString()?.Trim()??site.Domain;
            if (input["localPath"]!=null) site.LocalPath=input["localPath"]!.ToString().Trim();
            if (site.LocalPath.Length>2048) throw new InvalidDataException("مسیر محلی طولانی‌تر از حد مجاز است.");
            site.RemotePath=input["remotePath"]?.ToString()?.Trim()??site.RemotePath;
            var ftp=input["ftp"] as JObject ?? new JObject();
            string host=ftp["host"]?.ToString()?.Trim()??"";
            string user=ftp["user"]?.ToString()?.Trim()??"";
            string protocol=ftp["protocol"]?.ToString()?.Trim()??site.Ftp?.Protocol??(ftp["secure"]?.Value<bool>()==true?TransferProtocol.FtpsExplicit:TransferProtocol.Auto);
            if (!TransferProtocol.IsValid(protocol)) throw new InvalidDataException("پروتکل انتقال معتبر نیست.");
            int port=ftp["port"]?.Value<int>()??TransferProtocol.DefaultPort(protocol);
            if (port<1||port>65535) throw new InvalidDataException("پورت FTP معتبر نیست.");
            if (host.Length>0 || user.Length>0)
            {
                if (host.Length==0||user.Length==0)throw new InvalidDataException("هاست و نام کاربری FTP باید با هم وارد شوند.");
                if (host.Length>255 || Uri.CheckHostName(host)==UriHostNameType.Unknown)
                    throw new InvalidDataException("هاست انتقال معتبر نیست؛ فقط نام دامنه یا IP را وارد کنید.");
                string fingerprint=ftp["hostKeySha256"]?.ToString()?.Trim()??"";
                if (fingerprint.Length>0 && !Regex.IsMatch(fingerprint,@"\ASHA256:[A-Za-z0-9+/]{43}\z"))
                    throw new InvalidDataException("اثر انگشت SSH باید به شکل SHA256: به‌همراه ۴۳ نویسهٔ Base64 باشد.");
                string keyPath=ftp["privateKeyPath"]?.ToString()?.Trim()??"";
                if (keyPath.Length>0 && (keyPath.Length>512 || !Path.IsPathFullyQualified(keyPath)))
                    throw new InvalidDataException("مسیر کلید خصوصی باید یک مسیر کامل محلی باشد.");
                site.Ftp=new SiteFtpConfig {Host=host,User=user,Port=port,Protocol=protocol,
                    Secure=protocol is TransferProtocol.FtpsExplicit or TransferProtocol.FtpsImplicit,
                    Password=ftp["password"]?.ToString(),HostKeySha256=fingerprint,
                    PrivateKeyPath=keyPath,PrivateKeyPassphrase=ftp["privateKeyPassphrase"]?.ToString()};
                site.Protocol=protocol;
            }
            else if (input["ftp"] != null) site.Ftp=null;
            var cpanel=input["cpanel"] as JObject ?? new JObject();
            string url=cpanel["url"]?.ToString()?.Trim()??"";
            string cpUser=cpanel["username"]?.ToString()?.Trim()??"";
            if (url.Length>0 || cpUser.Length>0)
            {
                if (!Uri.TryCreate(url,UriKind.Absolute,out var uri)||uri.Scheme!=Uri.UriSchemeHttps||cpUser.Length==0)
                    throw new InvalidDataException("نشانی HTTPS و نام کاربری cPanel لازم است.");
                site.Cpanel=new SiteCpanelConfig {Url=url,Username=cpUser,ApiToken=cpanel["apiToken"]?.ToString()};
            }
            else if (input["cpanel"] != null) site.Cpanel=null;
            bool clearSsh=input["ssh"]?["clear"]?.Type==JTokenType.Boolean && input["ssh"]!["clear"]!.Value<bool>();
            bool clearDatabase=input["database"]?["clear"]?.Type==JTokenType.Boolean && input["database"]!["clear"]!.Value<bool>();
            if (clearSsh) site.Ssh=null;
            else if(input["ssh"] is JObject ssh)
            {
                string sshHost=ssh["host"]?.ToString()?.Trim()??"",sshUser=ssh["username"]?.ToString()?.Trim()??"";
                string keyPath=ssh["privateKeyPath"]?.ToString()?.Trim()??site.Ssh?.PrivateKeyPath??"";
                int sshPort=ssh["port"]?.Value<int>()??22;
                if(sshHost.Length>0||sshUser.Length>0||!string.IsNullOrWhiteSpace(ssh["privateKeyPath"]?.ToString())||!string.IsNullOrEmpty(ssh["password"]?.ToString()))
                {
                    if(sshHost.Length==0||sshUser.Length==0||sshPort<1||sshPort>65535||sshHost.Length>255||sshUser.Length>250)throw new InvalidDataException("تنظیمات SSH معتبر نیست.");
                    if(keyPath.Length>0&&(keyPath.Length>512||!Path.IsPathFullyQualified(keyPath)))throw new InvalidDataException("مسیر کلید SSH معتبر نیست.");
                    site.Ssh=new SiteSshConfig {Host=sshHost,Username=sshUser,Port=sshPort,PrivateKeyPath=keyPath,Password=ssh["password"]?.ToString()};
                }
            }
            if (clearDatabase) site.Database=null;
            else if(input["database"] is JObject db)
            {
                string dbHost=db["host"]?.ToString()?.Trim()??"",dbUser=db["user"]?.ToString()?.Trim()??"",dbName=db["name"]?.ToString()?.Trim()??"";
                int dbPort=db["port"]?.Value<int>()??3306;
                if(dbHost.Length>0||dbUser.Length>0||dbName.Length>0||!string.IsNullOrEmpty(db["password"]?.ToString()))
                {
                    if(dbHost.Length==0||dbUser.Length==0||dbPort<1||dbPort>65535||dbHost.Length>255||dbUser.Length>250||dbName.Length>250)throw new InvalidDataException("تنظیمات پایگاه داده معتبر نیست.");
                    site.Database=new SiteDatabaseConfig {Host=dbHost,User=dbUser,Name=dbName,Port=dbPort,UseWpCli=db["useWpCli"]?.Value<bool>()??site.Database?.UseWpCli??true,Password=db["password"]?.ToString()};
                }
            }
            SiteManager.SaveSite(id,site,clearSsh,clearDatabase);
            ActivityLogger.Log("success","تنظیمات سایت ذخیره شد.",id);
            return new {saved=true};
        }
        throw new InvalidDataException("عملیات دسترسی مجاز نیست.");
    }
}
