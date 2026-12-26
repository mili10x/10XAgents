using System.Text.Json;
using TenXAccess.Core;

if (args.Length is < 3 or > 4 || !int.TryParse(args[1], out int port))
{
    Console.Error.WriteLine("usage: FtpHarness <host> <port> <data-root> [resilience]");
    return 2;
}

string host = args[0];
string dataRoot = Path.GetFullPath(args[2]);
bool resilienceMode = args.Length == 4 && args[3] == "resilience";
string siteId = "fixtureftp";
var checks = new Dictionary<string, bool>();
void Check(string name, bool value)
{
    checks[name] = value;
    if (!value) throw new InvalidOperationException("Fixture check failed: " + name);
}

Directory.CreateDirectory(Path.Combine(dataRoot, "access"));
await File.WriteAllTextAsync(Path.Combine(dataRoot, "access", "sites.json"), "{}");
SiteManager.Configure(dataRoot);
// The fixture chooses the interface matching its own socket endpoint in its
// isolated data root; it does not change the installed app or system routes.
var fixtureAdapter=DirectAccessNetwork.AvailableAdapters().SingleOrDefault(a=>a.Address.ToString()==host);
if(fixtureAdapter==null) throw new InvalidOperationException("Fixture host is not a current direct adapter.");
DirectAccessNetwork.ConfigureAdapter(fixtureAdapter.Id);
if(DirectAccessNetwork.ConfiguredId()!=fixtureAdapter.Id) throw new InvalidOperationException("Fixture adapter selection was not persisted.");
bool rejectedAdapter=false;try { DirectAccessNetwork.ConfigureAdapter("not-a-real-adapter"); } catch(IOException) { rejectedAdapter=true; }
if(!rejectedAdapter || DirectAccessNetwork.ConfiguredId()!=fixtureAdapter.Id) throw new InvalidOperationException("Invalid adapter changed fixture configuration.");

try
{
    SiteManager.SaveSite(siteId, new SiteProfile
    {
        Name = "Socket FTP fixture", RemotePath = "/", Protocol = TransferProtocol.Ftp,
        Ftp = new SiteFtpConfig { Host = host, Port = port, User = "fixture", Password = "fixture-pass", Protocol = TransferProtocol.Ftp }
    });

    if (resilienceMode)
    {
        var payload = new byte[256 * 1024];
        new Random(1010).NextBytes(payload);
        string bigUpload = Path.Combine(dataRoot, "big-upload.bin");
        await File.WriteAllBytesAsync(bigUpload, payload);

        var resumedUpload = await FtpWorkspaceService.UploadVerifiedAsync(siteId, bigUpload, "/code/resumed.bin");
        Check("resumed_upload_verified", resumedUpload.success && resumedUpload.result?.Verified == true && resumedUpload.result.Bytes == payload.Length);

        string bigDownload = Path.Combine(dataRoot, "big-download.bin");
        var resumedDownload = await FtpWorkspaceService.DownloadAsync(siteId, "/code/resumed.bin", bigDownload);
        Check("resumed_download_verified", resumedDownload.success
            && resumedDownload.download?.Bytes == payload.Length
            && resumedDownload.download.Sha256.Equals(resumedUpload.result?.Sha256, StringComparison.OrdinalIgnoreCase));

        Console.WriteLine(JsonSerializer.Serialize(new { success = true, transport = "real_tcp_ftp_resilience", checks }));
        return 0;
    }

    var networkSettings = Path.Combine(dataRoot, "access", "network.json");
    const string offlinePreference = "fixture-disconnected-adapter";
    await File.WriteAllTextAsync(networkSettings, JsonSerializer.Serialize(new { adapterId = offlinePreference }));
    var connection = await FtpService.TestConnectionAsync(siteId);
    Check("connect_when_preferred_adapter_is_unavailable", connection.success);
    Check("automatic_fallback_does_not_rewrite_preference", DirectAccessNetwork.ConfiguredId() == offlinePreference);
    DirectAccessNetwork.ConfigureAdapter(fixtureAdapter.Id);
    Check("connect", connection.success && connection.diag?.ItemCount >= 1);

    var created = await FtpWorkspaceService.WriteTextVerifiedAsync(siteId, "/code/app.js", "export const version = 1;\n", "absent");
    Check("create_readback", created.success && created.result?.Verified == true && created.result.PreviousExisted == false);

    var first = await FtpWorkspaceService.ReadTextAsync(siteId, "/code/app.js");
    Check("read_hash", first.success && first.file?.Content.Contains("version = 1") == true && first.file.Sha256 == created.result?.Sha256);

    var updated = await FtpWorkspaceService.WriteTextVerifiedAsync(siteId, "/code/app.js", "export const version = 2;\n", first.file!.Sha256);
    Check("update_backup_readback", updated.success && updated.result?.Verified == true && updated.result.PreviousExisted && File.Exists(updated.result.BackupPath));

    var conflict = await FtpWorkspaceService.WriteTextVerifiedAsync(siteId, "/code/app.js", "stale overwrite\n", first.file.Sha256);
    Check("concurrent_change_guard", !conflict.success);

    string localUpload = Path.Combine(dataRoot, "upload.txt");
    await File.WriteAllTextAsync(localUpload, "uploaded through real FTP socket\n");
    var uploaded = await FtpWorkspaceService.UploadVerifiedAsync(siteId, localUpload, "/code/upload.txt");
    Check("upload_readback", uploaded.success && uploaded.result?.Verified == true);

    var copied = await FtpWorkspaceService.CopyFileAsync(siteId, "/code/app.js", "/code/copy.js");
    Check("copy_readback", copied.success && copied.result?.Verified == true);
    var moved = await FtpWorkspaceService.MoveFileAsync(siteId, "/code/copy.js", "/code/moved.js");
    Check("move_readback", moved.success && moved.result?.Verified == true);

    string downloadedPath = Path.Combine(dataRoot, "downloaded.js");
    var downloaded = await FtpWorkspaceService.DownloadAsync(siteId, "/code/moved.js", downloadedPath);
    Check("download_hash", downloaded.success && downloaded.download?.Sha256.Equals(moved.result?.Sha256, StringComparison.OrdinalIgnoreCase) == true);

    var mkdir = await FtpWorkspaceService.CreateDirectoryVerifiedAsync(siteId, "/empty");
    Check("mkdir_readback", mkdir.success);
    var deleteFile = await FtpWorkspaceService.DeleteWithBackupAsync(siteId, "/code/upload.txt", false);
    Check("delete_file_backup", deleteFile.success && deleteFile.result?.Verified == true && File.Exists(deleteFile.result.BackupPath));
    var deleteDirectory = await FtpWorkspaceService.DeleteWithBackupAsync(siteId, "/empty", true);
    Check("delete_empty_directory", deleteDirectory.success && deleteDirectory.result?.Verified == true);

    var final = await FtpService.ListDirectoryAsync(siteId, "/code");
    Check("final_listing", final.success && final.items?.Any(item => item.Name == "app.js") == true && final.items.Any(item => item.Name == "moved.js") && final.items.All(item => item.Name != "copy.js" && item.Name != "upload.txt"));

    Console.WriteLine(JsonSerializer.Serialize(new { success = true, transport = "real_tcp_ftp_fixture", checks }));
    return 0;
}
catch (Exception ex)
{
    Console.Error.WriteLine(JsonSerializer.Serialize(new { success = false, error = ex.Message, checks }));
    return 1;
}
finally
{
    try { SiteManager.DeleteSite(siteId); } catch { }
}
