using System.Net;
using System.Net.Sockets;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using TenXAccess.Core;
using TenXMultiSpace.Services;

// This assembly does not link the Windows vault, real network adapter selection
// or the production confirmation dialog. Only private loopback fixtures allowed.
if (args.Length < 1 || !int.TryParse(args[0], out int port) || port is < 1024 or > 65535) return 2;
var root = Directory.CreateTempSubdirectory("10x-fixture-");
SiteManager.Configure(root.FullName, Path.Combine(root.FullName, "missing.json"));
foreach (var site in new[] { "ftp", "alias" })
    SiteManager.SaveSite(site, new SiteProfile
    {
        Name = site, RemotePath = "/", Protocol = TransferProtocol.Ftp,
        Ftp = new SiteFtpConfig { Host = "127.0.0.1", User = "fixture", Port = port, Password = "fixture-pass", Protocol = TransferProtocol.Ftp }
    });
if (args.Length == 3 && int.TryParse(args[1], out int sftpPort) && sftpPort > 1023 && sftpPort <= 65535)
    SiteManager.SaveSite("sftp", new SiteProfile
    {
        Name = "sftp", RemotePath = "/", Protocol = TransferProtocol.Sftp,
        Ftp = new SiteFtpConfig { Host = "127.0.0.1", User = "fixture", Port = sftpPort, Password = "fixture-pass", Protocol = TransferProtocol.Sftp, HostKeySha256 = args[2] }
    });
if (args.Length == 2 && args[1] == "--self-test")
{
    int checks = 0;
    void Check(bool ok) { checks++; if (!ok) throw new InvalidOperationException("Fixture check failed " + checks); }
    void Refused(Action action)
    {
        try { action(); }
        catch (UnauthorizedAccessException) { Check(true); return; }
        catch (InvalidOperationException) { Check(true); return; }
        catch (IOException) { Check(true); return; }
        catch (InvalidDataException) { Check(true); return; }
        Check(false);
    }

    var current = SiteManager.GetSite("ftp")!;
    current.Ssh = new SiteSshConfig { Host = "test.invalid", Username = "fixture", Password = "old-ssh" };
    current.Database = new SiteDatabaseConfig { Host = "test.invalid", User = "fixture", Name = "fixture", Password = "old-db" };
    SiteManager.SaveSite("ftp", current);
    var before = File.ReadAllText(SiteManager.ConfigFilePath);
    Check(!before.Contains("old-ssh") && !before.Contains("old-db"));
    current.Ssh.Password = "changed-ssh";
    current.Database.Password = "changed-db";
    WindowsCredentialManager.Fail = "10XAgents:ftp:db";
    Refused(() => SiteManager.SaveSite("ftp", current));
    Check(SiteManager.GetResolvedSite("ftp")!.Ssh!.Password == "old-ssh" && SiteManager.GetResolvedSite("ftp")!.Database!.Password == "old-db");
    Check(File.ReadAllText(SiteManager.ConfigFilePath) == before);
    Refused(() => SiteManager.DeleteSite("ftp"));
    Check(SiteManager.GetResolvedSite("ftp")!.Ftp!.Password == "fixture-pass" && SiteManager.GetResolvedSite("ftp")!.Ssh!.Password == "old-ssh");
    WindowsCredentialManager.Fail = null;
    using (File.Open(SiteManager.ConfigFilePath, FileMode.Open, FileAccess.Read, FileShare.Read))
        Refused(() => SiteManager.SaveSite("ftp", current));
    Check(SiteManager.GetResolvedSite("ftp")!.Ssh!.Password == "old-ssh" && SiteManager.GetResolvedSite("ftp")!.Database!.Password == "old-db");
    Check(File.ReadAllText(SiteManager.ConfigFilePath) == before);
    await AccessController.HandleAsync("access_save_site", JObject.Parse("""{"siteId":"ftp","site":{"name":"Updated"}}"""));
    Check(SiteManager.GetResolvedSite("ftp")!.Ssh!.Password == "old-ssh" && SiteManager.GetResolvedSite("ftp")!.Ftp!.Password == "fixture-pass");
    await AccessController.HandleAsync("access_save_site", JObject.Parse("""{"siteId":"ftp","site":{"name":"Updated","ssh":{"clear":true},"database":{"clear":true}}}"""));
    Check(SiteManager.GetSite("ftp")!.Ssh == null && SiteManager.GetSite("ftp")!.Database == null);
    Check(!WindowsCredentialManager.GetCredential("10XAgents:ftp:ssh").exists && !WindowsCredentialManager.GetCredential("10XAgents:ftp:db").exists);

    const string target = "/one.txt", operation = "guarded-01";
    string observed = TransferGuard.Digest("bytes");
    TransferGuard.Intent intent;
    using (var active = SiteManager.OpenTransfer("ftp"))
    {
        active.Prepare(target, "write", operation);
        active.Dispatch();
        intent = active.Current!;
        Refused(() => SiteManager.OpenTransfer("alias").Dispose());
        Refused(() => SiteManager.SaveSite("ftp", current));
        Refused(active.Dispatch);
    }
    using (var alias = SiteManager.OpenTransfer("alias"))
    {
        Check(alias.Pending() == intent);
        Refused(() => alias.Prepare("/other", "upload", null));
        Check(!await alias.ReleaseAsync(target, operation, intent.LockId, observed, "test", false, () => Task.FromResult<string?>(observed), (_, _) => Task.FromResult(true)));
    }
    using (var recovered = SiteManager.OpenTransfer("ftp"))
    {
        int prompts = 0;
        string actual = observed;
        Task<bool> Resolve(string path = target, string op = operation, string? id = null, bool approve = true, bool alter = false)
            => recovered.ReleaseAsync(path, op, id ?? intent.LockId, observed, "fixture", false, () => Task.FromResult<string?>(actual),
                (_, _) => { prompts++; if (alter) actual = "absent"; return Task.FromResult(approve); });
        Check(!await Resolve("/two.txt") && !await Resolve(op: "guarded-02") && !await Resolve(id: "another-id") && prompts == 0);
        Check(!await Resolve(approve: false) && recovered.Pending() == intent);
        Check(!await Resolve(alter: true) && recovered.Pending() == intent);
        Check(!await Resolve() && prompts == 2);
        actual = observed;
        Check(await Resolve() && recovered.Pending() == null);
        Check(!await Resolve() && prompts == 3);
        Refused(() => recovered.Prepare(target, "write", operation));
        recovered.Prepare("/empty", "delete", "guarded-02");
        recovered.Dispatch();
        Refused(() => recovered.Complete("absent"));
        recovered.Acknowledge();
        recovered.Complete("absent");
        Check(recovered.Pending() == null);
    }
    Console.WriteLine(JsonConvert.SerializeObject(new { success = true, checks }));
    return 0;
}
while (await Console.In.ReadLineAsync() is string line)
{
    try
    {
        var request = JObject.Parse(line);
        string action = request.Value<string>("action")!;
        if (action is not ("access_identity" or "access_site" or "access_sites" or "access_network" or "access_ftp_read"
            or "access_ftp_list" or "access_ftp_write" or "access_ftp_mkdir" or "access_ftp_delete" or "access_ftp_upload"
            or "access_ftp_move" or "access_ftp_copy" or "access_ftp_pending" or "access_ftp_verify" or "access_ftp_resolve"))
            throw new InvalidDataException("fixture action");
        var payload = request["payload"] as JObject ?? new JObject();
        Console.WriteLine(JsonConvert.SerializeObject(await AccessController.HandleAsync(action, payload)));
    }
    catch (Exception ex) { Console.WriteLine(JsonConvert.SerializeObject(new { success=false, message=ex.Message })); }
}
return 0;

namespace TenXAccess.Core
{
    internal static class WindowsCredentialManager
    {
        private static readonly Dictionary<string, (string user, string secret)> entries = new(StringComparer.OrdinalIgnoreCase);
        internal static string? Fail;
        internal static bool SetCredential(string key, string user, string value, string comment)
        {
            if (key.Equals(Fail, StringComparison.OrdinalIgnoreCase)) return false;
            entries[key] = (user, value);
            return true;
        }
        internal static (bool exists, string userName, string secret) GetCredential(string key)
            => entries.TryGetValue(key, out var value) ? (true, value.user, value.secret) : (false, "", "");
        internal static bool DeleteCredential(string key) => key != Fail && entries.Remove(key);
        internal static IEnumerable<(string TargetName, string UserName, DateTime LastWritten)> ListCredentials(string prefix)
            => entries.Where(x => x.Key.StartsWith(prefix)).Select(x => (x.Key, x.Value.user, DateTime.UnixEpoch));
    }

    internal static class DirectAccessNetwork
    {
        internal sealed record Adapter(IPAddress Address, int Index, string Name, string Id);
        internal static Adapter SelectAdapter() => new(IPAddress.Loopback, 0, "fixture", "loopback");
        internal static string ConfiguredId() => "loopback";
        internal static Adapter[] AvailableAdapters() => new[] { SelectAdapter() };
        internal static void ConfigureAdapter(string id) => throw new NotSupportedException();
        internal static async Task<T> ConnectOnAvailableAdapterAsync<T>(Func<Adapter,CancellationToken,Task<T>> connect, CancellationToken token)
        {
            try { return await connect(SelectAdapter(), token); }
            catch (Exception ex) { Console.Error.WriteLine(ex.GetBaseException().Message); throw; }
        }
        internal static ValueTask<Stream> ConnectHttpAsync(SocketsHttpConnectionContext context, CancellationToken token)
            => throw new NotSupportedException();
        internal static async Task<Socket> ConnectTcpAsync(string host, int port, CancellationToken token)
        {
            if (host != "127.0.0.1") throw new InvalidOperationException();
            var socket = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
            await socket.ConnectAsync(IPAddress.Loopback, port, token);
            return socket;
        }
    }
}

namespace TenXMultiSpace.Services
{
    internal static class TransferApproval
    {
        internal static Task<bool> ConfirmAsync(TransferGuard.Intent intent, string observed)
            => Task.FromResult(Environment.GetEnvironmentVariable("TENX_FIXTURE_APPROVE") == "1");
    }
}
