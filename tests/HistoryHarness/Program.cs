using System.Security.Cryptography;
using System.Text.Json;
using TenXAccess.Core;

if (args.Length==2 && args[0]=="--request-fixture")
{
    // Only test-generated fixtures may use this readback entry point.
    string fixture=Path.GetFullPath(args[1]);
    if(Path.GetDirectoryName(fixture)!=Path.TrimEndingDirectorySeparator(Path.GetTempPath()) || !Path.GetFileName(fixture).StartsWith("tenx-trace-"))
        throw new InvalidDataException("Unexpected fixture root");
    ActivityLogger.Configure(fixture);
    Console.WriteLine(JsonSerializer.Serialize(new {all=ActivityLogger.Timeline(200,0,false),attention=ActivityLogger.Timeline(2,0,true),
        harnessUnknown=ActivityLogger.Timeline(3,0,false,true,"missing"),harnessDemo=ActivityLogger.Timeline(3,0,true,true,"demo")}));
    return;
}

if(args.Length==1 && args[0]=="--import-live")
{
    string destination=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"10XAgents");
    var receipt=LegacyAccessHistory.Import(destination,LegacyAccessHistory.DefaultSource);
    var records=LegacyAccessHistory.Read(destination);
    Console.WriteLine(JsonSerializer.Serialize(new {receipt.Sha256,receipt.Bytes,receipt.Lines,receipt.Valid,receipt.Invalid,readbackCount=records.Count,receipt.Archive}));
    return;
}
if(args.Length==1 && args[0]=="--audit-credentials")
{
    var sitesFile=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),"10xAccess","sites.json");
    using var sites=JsonDocument.Parse(File.ReadAllText(sitesFile));
    var report=new List<object>();
    foreach(var site in sites.RootElement.EnumerateObject())
        foreach(string kind in new[]{"ftp","cpanel_api","ssh","db"})
        {
            var previous=WindowsCredentialManager.GetCredential($"10xAccess:{site.Name}:{kind}");
            var owned=WindowsCredentialManager.GetCredential($"10XAgents:{site.Name}:{kind}");
            if(previous.exists) report.Add(new {site=site.Name,service=kind,sourcePresent=true,destinationPresent=owned.exists,sameSecret=owned.exists && previous.secret==owned.secret,sameUsername=owned.exists && previous.userName==owned.userName});
        }
    Console.WriteLine(JsonSerializer.Serialize(report));
    return;
}
if(args.Length==1 && args[0]=="--audit-targets")
{
    var old=WindowsCredentialManager.ListCredentials("10xAccess:");
    var owned=WindowsCredentialManager.ListCredentials("10XAgents:");
    var missing=old.Where(c=>!owned.Any(o=>o.TargetName.Equals("10XAgents:"+c.TargetName.Substring("10xAccess:".Length),StringComparison.OrdinalIgnoreCase))).Select(c=>c.TargetName).ToArray();
    Console.WriteLine(JsonSerializer.Serialize(new {sourceTargets=old.Count,ownedTargets=owned.Count,missingTargets=missing}));
    return;
}
if(args.Length==1 && args[0]=="--audit-log-secrets")
{
    var secrets=WindowsCredentialManager.ListCredentials("10xAccess:").Select(c=>WindowsCredentialManager.GetCredential(c.TargetName).secret).Where(s=>s.Length>=4).Distinct().ToArray();
    int matches=0,records=0;
    foreach(string line in File.ReadLines(LegacyAccessHistory.DefaultSource))
    {
        try {var entry=JsonSerializer.Deserialize<LogEntry>(line);if(entry==null)continue;records++;if(secrets.Any(s=>entry.Message.Contains(s,StringComparison.Ordinal)))matches++;}
        catch(JsonException){}
    }
    Console.WriteLine(JsonSerializer.Serialize(new {records,distinctSecretsChecked=secrets.Length,matchingMessages=matches}));
    return;
}
if(args.Length==1 && args[0]=="--archive-live-sites")
{
    string destination=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"10XAgents");
    string sitesPath=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),"10xAccess","sites.json");
    Console.WriteLine(JsonSerializer.Serialize(LegacyAccessHistory.ArchiveSites(destination,sitesPath)));
    return;
}

string root=Path.Combine(Path.GetTempPath(),"10x-history-fixture-"+Guid.NewGuid().ToString("N"));
Directory.CreateDirectory(root);
string source=Path.Combine(root,"legacy.log"), data=Path.Combine(root,"data");
string Encode(LogEntry e)=>JsonSerializer.Serialize(e)+"\n";
var a=new LogEntry {Id="a",Timestamp="2026-01-01T00:00:00.000",SiteId="one",Message="first"};
var b=new LogEntry {Id="b",Timestamp="2026-01-02T00:00:00.000",SiteId="two",Message="second"};
File.WriteAllText(source,Encode(a)+"not-json\n"+Encode(b));
string hash=Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(source))).ToLowerInvariant();
void Check(bool v,string name) { if(!v) throw new Exception("FAIL: "+name); Console.WriteLine("PASS: "+name); }
var first=LegacyAccessHistory.Import(data,source);
Check(first.Sha256==hash && first.Lines==3 && first.Valid==2 && first.Invalid==1,"byte-exact archive and invalid line receipt");
Check(File.ReadAllBytes(source).SequenceEqual(File.ReadAllBytes(first.Archive)),"source and archived bytes match");
var second=LegacyAccessHistory.Import(data,source);
Check(first.Archive==second.Archive && Directory.GetFiles(Path.GetDirectoryName(first.Archive)!,"*.jsonl").Length==1,"idempotent re-import");
ActivityLogger.Configure(data);
ActivityLogger.Log("info","new owned event","one");
var all=ActivityLogger.GetHistory(1,0,null);var older=ActivityLogger.GetHistory(1,1,null);
Check(all.total==3 && all.logs.Count==1 && older.logs.Count==1 && all.logs[0].Id!=older.logs[0].Id,"merged history and pagination");
Check(ActivityLogger.GetHistory(20,0,"one").total==2,"site filter");
File.AppendAllText(source,Encode(new LogEntry {Id="c",Timestamp="2026-01-03T00:00:00.000",Message="third"}));
var newer=LegacyAccessHistory.Import(data,source);
Check(newer.Sha256!=first.Sha256 && File.Exists(first.Archive) && LegacyAccessHistory.Read(data).Count==3,"new snapshot retains older archive");
File.AppendAllText(newer.Archive,"tamper");
bool rejected=false;try { LegacyAccessHistory.Read(data); } catch(InvalidDataException) { rejected=true; }
Check(rejected,"tampered archive rejected");
string sitesFixture=Path.Combine(root,"sites.json");File.WriteAllText(sitesFixture,"{\"fixture\":{\"Name\":\"Fixture\",\"Ftp\":{\"Password\":null}}}");
var sitesReceipt=LegacyAccessHistory.ArchiveSites(data,sitesFixture);
Check(sitesReceipt.Sites==1 && File.ReadAllBytes(sitesFixture).SequenceEqual(File.ReadAllBytes(sitesReceipt.Archive)),"site snapshot preserves exact bytes");
File.WriteAllText(sitesFixture,"{\"fixture\":{\"Ftp\":{\"Password\":\"fake-fixture-secret\"}}}");
bool secretRejected=false;try{LegacyAccessHistory.ArchiveSites(data,sitesFixture);}catch(InvalidDataException){secretRejected=true;}
Check(secretRejected,"embedded secret is not archived");
Console.WriteLine("Fixture data retained at isolated temporary path.");
