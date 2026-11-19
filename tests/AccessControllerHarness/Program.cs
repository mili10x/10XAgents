using System.Text.Json;
using Newtonsoft.Json.Linq;
using TenXAccess.Core;
using TenXMultiSpace.Services;
using System.Net;
using System.Net.Sockets;

if (args.SequenceEqual(new[] {"--task-metadata"}))
{
    var site = new SiteProfile { Domain = "fixture.invalid", Database = new SiteDatabaseConfig { Name = "fixture_db", User = "fixture_user" } };
    var calls = new List<string>();
    Task<JsonDocument> Uapi(string module, string function, Dictionary<string,string> parameters)
    {
        calls.Add(module + "." + function);
        object expected = function switch {
            "list_domains" when parameters.Count == 0 => new { status=1, data=new { main_domain="other.invalid", sub_domains=new[] {"fixture.invalid"}, token="fixture-secret" } },
            "list_databases" when parameters.Count == 0 => new { result=new { status=1, data=new[] {new {database="other_db", disk_usage=32, secret="fixture-secret"},new {database="fixture_db", disk_usage=16, secret="fixture-secret"}} } },
            "get_privileges_on_database" when parameters.Count==2 && parameters["database"]=="fixture_db" && parameters["user"]=="fixture_user" =>
                new {status=1,data=new[] {"SELECT"},secret="fixture-secret"},
            _ => throw new Exception("Unexpected UAPI dispatch.")
        };
        return Task.FromResult(JsonDocument.Parse(JsonSerializer.Serialize(expected)));
    }
    foreach (string op in new[] {"cpanel.domain", "database.schema", "database.privileges"})
    {
        var data = JObject.FromObject(await SiteMetadata.ReadAsync(site,op,Uapi));
        if (data.ToString().Contains("fixture-secret") || data.ToString().Contains("other")) throw new Exception("Unexpected hosting metadata.");
        if (op=="cpanel.domain" && (string?)data["type"]!="sub_domains" ||
            op=="database.schema" && (long?)data["diskBytes"]!=16 ||
            op=="database.privileges" && (string?)data["privileges"]?[0]!="SELECT") throw new Exception("Missing fixture metadata.");
    }
    try {await SiteMetadata.ReadAsync(site,"Mysql.set_privileges_on_database",Uapi);throw new Exception("Unsupported action accepted.");} catch (InvalidDataException) {}
    site.Database = null;
    try {await SiteMetadata.ReadAsync(site,"database.schema",Uapi);throw new Exception("Unconfigured database accepted.");} catch (InvalidDataException) {}
    if (!calls.SequenceEqual(new[] {"DomainInfo.list_domains","Mysql.list_databases","Mysql.get_privileges_on_database"})) throw new Exception("Unexpected call count.");
    Console.WriteLine("PASS: native task metadata projected the selected site, schema and privileges; unsupported and unconfigured reads made zero calls.");
    return;
}

if(args.Length==3 && args[0]=="--diagnose-cpanel")
{
    SiteManager.Configure(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"10XAgents"));
    var site=SiteManager.GetResolvedSite(args[2]);var adapter=DirectAccessNetwork.AvailableAdapters().Single(a=>a.Name==args[1]);
    if(site?.Cpanel==null||String.IsNullOrEmpty(site.Cpanel.Url)||String.IsNullOrEmpty(site.Cpanel.Username))throw new InvalidOperationException("cPanel configuration missing.");
    var handler=new SocketsHttpHandler {UseProxy=false,AllowAutoRedirect=false,ConnectCallback=async(ctx,ct)=>{
        var ips=await Dns.GetHostAddressesAsync(ctx.DnsEndPoint.Host,ct);var ip=ips.First(a=>a.AddressFamily==AddressFamily.InterNetwork);
        var socket=new Socket(AddressFamily.InterNetwork,SocketType.Stream,ProtocolType.Tcp);socket.Bind(new IPEndPoint(adapter.Address,0));
        try{await socket.ConnectAsync(new IPEndPoint(ip,ctx.DnsEndPoint.Port),ct);return new NetworkStream(socket,true);}catch{socket.Dispose();throw;}
    }};
    using var client=new HttpClient(handler){Timeout=TimeSpan.FromSeconds(20)};
    using var req=new HttpRequestMessage(HttpMethod.Get,site.Cpanel.Url.TrimEnd('/')+"/execute/DomainInfo/domains_data?format=hash");
    req.Headers.TryAddWithoutValidation("Authorization",$"cpanel {site.Cpanel.Username}:{site.Cpanel.ApiToken}");
    try {using var response=await client.SendAsync(req);string body=await response.Content.ReadAsStringAsync();bool json=false;int? status=null;try{using var doc=JsonDocument.Parse(body);json=true;if(doc.RootElement.TryGetProperty("status",out var s)&&s.TryGetInt32(out int n))status=n;}catch(JsonException){}Console.WriteLine(JsonSerializer.Serialize(new {httpStatus=(int)response.StatusCode,json,status}));}
    catch(Exception e){Console.WriteLine(JsonSerializer.Serialize(new {errorType=e.GetType().Name,innerType=e.InnerException?.GetType().Name}));}
    return;
}

if(args.Length==1 && args[0]=="--preview-merge")
{
    string dataRoot=Path.Combine(Path.GetTempPath(),"10x-merge-preview-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(Path.Combine(dataRoot,"access"));
    string original=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"10XAgents","access","sites.json");
    string legacyPath=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),"10xAccess","sites.json");
    byte[] before=File.ReadAllBytes(original);File.WriteAllBytes(Path.Combine(dataRoot,"access","sites.json"),before);
    if(!before.SequenceEqual(File.ReadAllBytes(original)))throw new IOException("Owned site data changed during preview capture.");
    SiteManager.Configure(dataRoot);var archive=LegacyAccessHistory.ArchiveSites(dataRoot,legacyPath);var changes=SiteManager.ImportMissingLegacy();
    var repeated=SiteManager.ImportMissingLegacy();
    Console.WriteLine(JsonSerializer.Serialize(new {siteCount=SiteManager.GetAllSites().Count,legacyCount=archive.Sites,changes,repeatedCount=repeated.Count,sourceStillSame=before.SequenceEqual(File.ReadAllBytes(original))}));
    return;
}

if(args.Length>=2 && (args[0]=="--live-readonly" || args[0]=="--live-merged-readonly"))
{
    string dataRoot=Path.Combine(Path.GetTempPath(),"10x-live-readonly-"+Guid.NewGuid().ToString("N"));
    Directory.CreateDirectory(Path.Combine(dataRoot,"access"));
    string original=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"10XAgents","access","sites.json");
    byte[] input=File.ReadAllBytes(original);
    File.WriteAllBytes(Path.Combine(dataRoot,"access","sites.json"),input);
    if(!input.SequenceEqual(File.ReadAllBytes(original)))throw new IOException("Registry changed during read-only snapshot.");
    SiteManager.Configure(dataRoot);
    if(args[0]=="--live-merged-readonly")
    {
        string legacySource=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),"10xAccess","sites.json");
        LegacyAccessHistory.ArchiveSites(dataRoot,legacySource);SiteManager.ImportMissingLegacy();
    }
    var adapter=DirectAccessNetwork.AvailableAdapters().Where(a=>a.Name==args[1]).ToArray();
    if(adapter.Length!=1)throw new InvalidOperationException("Requested fixture adapter is not uniquely available.");
    DirectAccessNetwork.ConfigureAdapter(adapter[0].Id);
    var work=SiteManager.GetAllSites().Values.Where(s=>args.Length<3 || args.Skip(2).Contains(s.Id,StringComparer.OrdinalIgnoreCase)).SelectMany(s=>new[]{(site:s,service:"ftp"),(site:s,service:"cpanel")}).ToArray();
    await Parallel.ForEachAsync(work,new ParallelOptions {MaxDegreeOfParallelism=3},async (item,ct)=>{
        try
        {
            if(item.service=="ftp")
            {
                if(item.site.Ftp==null || (!item.site.Ftp.HasCredential && String.IsNullOrWhiteSpace(item.site.Ftp.PrivateKeyPath))) {Console.WriteLine(JsonSerializer.Serialize(new {site=item.site.Id,service=item.service,status="not_configured"}));return;}
                var result=await FtpService.TestConnectionAsync(item.site.Id);
                string reason=result.message.Contains("Timeout",StringComparison.OrdinalIgnoreCase)?"timeout":result.message.Contains("530")?"authentication":result.message.Contains("گواهی")?"certificate":"other";
                Console.WriteLine(JsonSerializer.Serialize(new {site=item.site.Id,service=item.service,status=result.success?"pass":"failed",reason=result.success?null:reason,encryption=result.diag?.Encryption,items=result.diag?.ItemCount}));
            }
            else
            {
                if(item.site.Cpanel==null || !item.site.Cpanel.HasCredential) {Console.WriteLine(JsonSerializer.Serialize(new {site=item.site.Id,service=item.service,status="not_configured"}));return;}
                var result=await CpanelService.TestConnectionAsync(item.site.Id);
                string reason=result.message.Contains("گواهی")?"certificate":result.message.Contains("HTTP")?"http":"connection";
                Console.WriteLine(JsonSerializer.Serialize(new {site=item.site.Id,service=item.service,status=result.success?"pass":"failed",reason=result.success?null:reason}));
            }
        }
        catch(Exception e) { Console.WriteLine(JsonSerializer.Serialize(new {site=item.site.Id,service=item.service,status="error",errorType=e.GetType().Name})); }
    });
    return;
}

string root=Path.Combine(Path.GetTempPath(),"10x-controller-fixture-"+Guid.NewGuid().ToString("N"));
Directory.CreateDirectory(Path.Combine(root,"access"));
File.WriteAllText(Path.Combine(root,"access","sites.json"),"{}");
SiteManager.Configure(root);
string source=Path.Combine(root,"legacy.log");
File.WriteAllText(source,JsonSerializer.Serialize(new LogEntry { Id="legacy-one", SiteId="fixture", Timestamp="2026-01-01T00:00:00.000", Message="legacy fixture" })+"\n");
LegacyAccessHistory.Import(root,source);
ActivityLogger.Log("info","owned fixture","fixture");
var result=JObject.FromObject(await AccessController.HandleAsync("access_history",new JObject {{"limit",1},{"offset",1}}));
if(result.Value<bool>("success")!=true || result.Value<int>("total")!=2 || result["logs"]?.First?["id"]?.ToString()!="legacy-one") throw new Exception("Controller history result failed");
Console.WriteLine("PASS: real AccessController reads paginated archived and owned history");
var ownedBefore=File.ReadAllBytes(Path.Combine(root,"access","activity.log"));bool refused=false;
try{await AccessController.HandleAsync("access_clear_history",new JObject());}catch(InvalidDataException){refused=true;}
if(!refused||!File.ReadAllBytes(Path.Combine(root,"access","activity.log")).SequenceEqual(ownedBefore))throw new Exception("Clear without confirmation was not rejected.");
var cleared=JObject.FromObject(await AccessController.HandleAsync("access_clear_history",new JObject {{"confirm","CLEAR"}}));
string clearBackup=cleared.Value<string>("backupPath")!;
if(!File.ReadAllBytes(Path.Combine(clearBackup,"activity.log")).SequenceEqual(ownedBefore)||!File.Exists(Path.Combine(clearBackup,"legacy-current.txt"))||ActivityLogger.GetHistory(20,0,null).total!=1)throw new Exception("History clear backup or view failed.");
LegacyAccessHistory.Import(root,source);
if(!ActivityLogger.GetHistory(20,0,null).logs.Any(e=>e.Id=="legacy-one"))throw new Exception("Legacy archive could not be restored.");
Console.WriteLine("PASS: history clear requires exact confirmation and preserves recoverable backup");
await AccessController.HandleAsync("access_save_site",JObject.Parse("{\"siteId\":\"fixture\",\"site\":{\"name\":\"Fixture\",\"localPath\":\"C:\\\\fixture-project\",\"remotePath\":\"public_html\",\"ftp\":{},\"cpanel\":{}}}"));
var sitesResult=JObject.FromObject(await AccessController.HandleAsync("access_sites",new JObject()));
if(sitesResult["sites"]?.First?["localPath"]?.ToString()!=@"C:\fixture-project") throw new Exception("Local path was not persisted and returned.");
Console.WriteLine("PASS: real AccessController persists and returns local project path");
await AccessController.HandleAsync("access_save_site",JObject.Parse("{\"siteId\":\"fixture2\",\"site\":{\"name\":\"Current name\",\"remotePath\":\"public_html\",\"ftp\":{},\"cpanel\":{}}}"));
string siteSource=Path.Combine(root,"legacy-sites.json");File.WriteAllText(siteSource,"{\"fixture\":{\"Name\":\"Legacy\",\"LocalPath\":\"C:\\\\old-project\"},\"fixture2\":{\"Name\":\"Legacy name\",\"LocalPath\":\"C:\\\\missing-project\",\"Cpanel\":{\"Url\":\"https://fixture.invalid\",\"Username\":\"fixture-user\"},\"Database\":{\"Host\":\"db.fixture\",\"Name\":\"db\",\"User\":\"user\"},\"WordPress\":{\"Url\":\"https://fixture.invalid\",\"AdminUser\":\"admin\"}}}");
LegacyAccessHistory.ArchiveSites(root,siteSource);
var legacy=JObject.FromObject(await AccessController.HandleAsync("access_legacy_sites",new JObject()));
if(legacy["sites"]?.First?["profile"]?["LocalPath"]?.ToString()!=@"C:\old-project") throw new Exception("Archived profile not readable.");
if(SiteManager.GetSite("fixture")?.LocalPath!=@"C:\fixture-project")throw new Exception("Archived profile changed current site.");
Console.WriteLine("PASS: archived profile is readable without overwriting owned site");
var merged=JObject.FromObject(await AccessController.HandleAsync("access_merge_missing",new JObject()));
var resultSite=SiteManager.GetSite("fixture2")!;
if(resultSite.Name!="Current name"||resultSite.LocalPath!=@"C:\missing-project"||resultSite.Cpanel?.Username!="fixture-user"||resultSite.Database?.Name!="db"||resultSite.WordPress?.AdminUser!="admin")throw new Exception("Missing-only merge failed.");
if(!Directory.GetFiles(Path.Combine(root,"access","backups","legacy-merge"),"*.json").Any())throw new Exception("Merge backup missing.");
var again=JObject.FromObject(await AccessController.HandleAsync("access_merge_missing",new JObject()));
if(again["changes"]?.HasValues!=false)throw new Exception("Repeated merge was not idempotent.");
Console.WriteLine("PASS: missing-only merge preserves active fields, backs up, and is idempotent");
var disk=JObject.Parse(File.ReadAllText(Path.Combine(root,"access","sites.json")));
((JObject)disk["fixture2"]!)["unknownFutureField"]="preserve-me";
File.WriteAllText(Path.Combine(root,"access","sites.json"),disk.ToString());
bool rejectedUnknown=false;try{SiteManager.ImportMissingLegacy();}catch(InvalidDataException){rejectedUnknown=true;}
if(!rejectedUnknown || !File.ReadAllText(Path.Combine(root,"access","sites.json")).Contains("preserve-me"))throw new Exception("Unknown field was not preserved.");
Console.WriteLine("PASS: unsupported future fields block merge without data loss");
string credentialFixture="fixture_"+Guid.NewGuid().ToString("N");
try
{
    var payload=JObject.FromObject(new {siteId=credentialFixture,site=new {name="Credential fixture",remotePath="/",ftp=new {},cpanel=new {},ssh=new {host="ssh.fixture.invalid",username="fixture-user",port=22,password="fixture-ssh-secret"},database=new {host="db.fixture.invalid",user="fixture-db-user",name="fixture-db",port=3306,password="fixture-db-secret",useWpCli=true}}});
    await AccessController.HandleAsync("access_save_site",payload);
    var sshSecret=WindowsCredentialManager.GetCredential($"10XAgents:{credentialFixture}:ssh");var dbSecret=WindowsCredentialManager.GetCredential($"10XAgents:{credentialFixture}:db");
    if(!sshSecret.exists||sshSecret.secret!="fixture-ssh-secret"||!dbSecret.exists||dbSecret.secret!="fixture-db-secret")throw new Exception("Fixture credentials were not stored.");
    var publicSites=JObject.FromObject(await AccessController.HandleAsync("access_sites",new JObject())).ToString();
    var vault=JObject.FromObject(await AccessController.HandleAsync("access_credentials",new JObject())).ToString();
    if(publicSites.Contains("fixture-ssh-secret")||publicSites.Contains("fixture-db-secret")||vault.Contains("fixture-ssh-secret")||vault.Contains("fixture-db-secret"))throw new Exception("Secret leaked through API.");
    ((JObject)payload["site"]!["ssh"]!)["password"]="";((JObject)payload["site"]!["database"]!)["password"]="";
    await AccessController.HandleAsync("access_save_site",payload);
    if(WindowsCredentialManager.GetCredential($"10XAgents:{credentialFixture}:ssh").secret!="fixture-ssh-secret"||WindowsCredentialManager.GetCredential($"10XAgents:{credentialFixture}:db").secret!="fixture-db-secret")throw new Exception("Blank secrets did not preserve existing credentials.");
    var saved=JObject.FromObject(await AccessController.HandleAsync("access_save_credential",JObject.FromObject(new {siteId=credentialFixture,kind="custom",username="fixture-user",secret="fixture-custom-secret"})));
    if(saved.Value<bool>("success")!=true||WindowsCredentialManager.GetCredential($"10XAgents:{credentialFixture}:custom").secret!="fixture-custom-secret")throw new Exception("Custom fixture credential was not stored.");
    bool denied=false;try{await AccessController.HandleAsync("access_save_credential",JObject.FromObject(new {siteId="outside:site",kind="custom",secret="fixture"}));}catch(InvalidDataException){denied=true;}
    if(!denied)throw new Exception("Unscoped credential target was accepted.");
    Console.WriteLine("PASS: SSH and database fixture credentials remain in Windows vault and never appear in API");
}
finally { SiteManager.DeleteSite(credentialFixture); }
if(WindowsCredentialManager.GetCredential($"10XAgents:{credentialFixture}:custom").exists)throw new Exception("Custom fixture credential was not cleaned up.");
Console.WriteLine("PASS: custom credentials are scoped to the selected site and cleaned with it");
