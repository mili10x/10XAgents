using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Renci.SshNet;
using Renci.SshNet.Common;

namespace TenXAccess.Core;

// SFTP is SSH, not an FTP encryption mode. Its sole external TCP connection is
// opened by DirectTcpRelay on the physical adapter; SSH.NET sees only loopback.
internal static class SftpService
{
    private const int TimeoutMs = 25000;

    private sealed class Session(SftpClient client, DirectTcpRelay relay, PrivateKeyFile? keyFile) : IAsyncDisposable
    {
        internal SftpClient Client { get; } = client;
        public async ValueTask DisposeAsync()
        {
            try { if (Client.IsConnected) Client.Disconnect(); }
            catch { }
            Client.Dispose();
            keyFile?.Dispose();
            await relay.DisposeAsync();
        }
    }

    private static SiteProfile Resolve(string siteId)
    {
        var site = SiteManager.GetResolvedSite(siteId) ?? throw new InvalidDataException("سایت یافت نشد.");
        var config = site.Ftp ?? throw new InvalidDataException("اتصال SFTP برای سایت تنظیم نشده است.");
        if (string.IsNullOrWhiteSpace(config.Host) || string.IsNullOrWhiteSpace(config.User))
            throw new InvalidDataException("هاست یا نام کاربری SFTP تنظیم نشده است.");
        if (string.IsNullOrEmpty(config.Password) && string.IsNullOrWhiteSpace(config.PrivateKeyPath))
            throw new InvalidDataException("رمز یا مسیر کلید خصوصی SFTP در تنظیمات سایت موجود نیست.");
        return site;
    }

    private static async Task<Session> ConnectAsync(SiteProfile site, CancellationToken token)
    {
        var config = site.Ftp!;
        PrivateKeyFile? keyFile = null;
        DirectTcpRelay? relay = null;
        SftpClient? client = null;
        string? observed = null;
        try
        {
            var methods = new List<AuthenticationMethod>();
            if (!string.IsNullOrWhiteSpace(config.PrivateKeyPath))
            {
                if (!File.Exists(config.PrivateKeyPath))
                    throw new FileNotFoundException("فایل کلید خصوصی SFTP یافت نشد.", config.PrivateKeyPath);
                keyFile = string.IsNullOrEmpty(config.PrivateKeyPassphrase)
                    ? new PrivateKeyFile(config.PrivateKeyPath)
                    : new PrivateKeyFile(config.PrivateKeyPath, config.PrivateKeyPassphrase);
                methods.Add(new PrivateKeyAuthenticationMethod(config.User!, keyFile));
            }
            if (!string.IsNullOrEmpty(config.Password))
                methods.Add(new PasswordAuthenticationMethod(config.User!, config.Password));

            relay = new DirectTcpRelay(config.Host!, config.Port > 0 ? config.Port : 22);
            var connection = new ConnectionInfo("127.0.0.1", relay.Port, config.User!, methods.ToArray())
            { Timeout = TimeSpan.FromMilliseconds(TimeoutMs) };
            client = new SftpClient(connection) { OperationTimeout = TimeSpan.FromMilliseconds(TimeoutMs) };
            client.HostKeyReceived += (_, e) =>
            {
                observed = "SHA256:" + e.FingerPrintSHA256;
                e.CanTrust = !string.IsNullOrWhiteSpace(config.HostKeySha256) &&
                    string.Equals(observed, config.HostKeySha256, StringComparison.Ordinal);
            };
            await client.ConnectAsync(token);
            return new Session(client, relay, keyFile);
        }
        catch (Exception ex)
        {
            client?.Dispose();
            keyFile?.Dispose();
            if (relay != null)
            {
                await relay.DisposeAsync();
                if (relay.Failure != null)
                    throw new IOException($"اتصال مستقیم به {config.Host}:{config.Port} برقرار نشد: {relay.Failure.Message}", relay.Failure);
            }
            if (observed != null && !string.Equals(observed, config.HostKeySha256, StringComparison.Ordinal))
                throw new IOException($"کلید میزبان SFTP تأیید نشد. اثر انگشت دیده‌شده: {observed}. آن را با پنل هاست تطبیق دهید و سپس ذخیره کنید.", ex);
            throw;
        }
    }

    private static async Task<List<FtpItem>> ListAsync(SftpClient client, string path, CancellationToken token)
    {
        var result = new List<FtpItem>();
        await foreach (var item in client.ListDirectoryAsync(path, token))
        {
            if (item.Name is "." or "..") continue;
            result.Add(new FtpItem
            {
                Name = item.Name,
                FullPath = item.FullName,
                IsDirectory = item.IsDirectory,
                Size = item.Length,
                Modified = item.LastWriteTime.ToString("yyyy-MM-dd HH:mm")
            });
        }
        return result.OrderByDescending(i => i.IsDirectory)
            .ThenBy(i => i.Name, StringComparer.OrdinalIgnoreCase).ToList();
    }

    internal static async Task<(bool success, string message, FtpDiagnosticInfo? diag)> TestConnectionAsync(string siteId)
    {
        try
        {
            var site = Resolve(siteId);
            using var cts = new CancellationTokenSource(TimeoutMs);
            var sw = System.Diagnostics.Stopwatch.StartNew();
            await using var session = await TransferMeasurement.Remote(() => ConnectAsync(site, cts.Token));
            var items = await TransferMeasurement.Remote(() => ListAsync(session.Client, FtpService.NormalizeRemotePath(null, site.RemotePath), cts.Token));
            sw.Stop();
            var diag = new FtpDiagnosticInfo { Host = site.Ftp!.Host!, Port = site.Ftp.Port,
                Encryption = "SFTP / SSH-2", Encoding = "UTF-8", SystemType = "SFTP",
                ServerType = "SSH", ItemCount = items.Count, RoundtripMs = sw.ElapsedMilliseconds };
            ActivityLogger.Log("success", $"SFTP برقرار شد ({items.Count} آیتم، {sw.ElapsedMilliseconds}ms).", siteId);
            return (true, $"SFTP برقرار شد. تعداد آیتم‌ها: {items.Count}", diag);
        }
        catch (Exception ex)
        {
            ActivityLogger.Log("error", "خطای SFTP: " + ex.Message, siteId);
            return (false, "خطای SFTP: " + ex.Message, null);
        }
    }

    internal static async Task<(bool success, string message, List<FtpItem>? items)> ListDirectoryAsync(string siteId, string remoteDir)
    {
        try
        {
            var site = Resolve(siteId);
            using var cts = new CancellationTokenSource(TimeoutMs);
            await using var session = await TransferMeasurement.Remote(() => ConnectAsync(site, cts.Token));
            var items = await TransferMeasurement.Remote(() => ListAsync(session.Client, FtpService.NormalizeRemotePath(remoteDir, site.RemotePath), cts.Token));
            return (true, $"تعداد {items.Count} آیتم دریافت شد.", items);
        }
        catch (Exception ex) { return (false, "خطا در فهرست SFTP: " + ex.Message, null); }
    }

    internal static async Task<(bool success, string message, string? content, long size)> ReadFileAsync(string siteId, string remoteFilePath, int maxBytes)
    {
        try
        {
            var site = Resolve(siteId);
            using var cts = new CancellationTokenSource(TimeoutMs * 2);
            await using var session = await TransferMeasurement.Remote(() => ConnectAsync(site, cts.Token));
            var path = FtpService.NormalizeRemotePath(remoteFilePath);
            var attr = await TransferMeasurement.Remote(() => session.Client.GetAttributesAsync(path, cts.Token));
            if (attr.Size > maxBytes) return (false, "حجم فایل از سقف نمایش متنی بیشتر است.", null, attr.Size);
            using var output = new MemoryStream();
            await TransferMeasurement.Remote(() => session.Client.DownloadFileAsync(path, output, cts.Token));
            TransferMeasurement.Received(output.Length);
            return (true, "فایل خوانده شد.", Encoding.UTF8.GetString(output.ToArray()), output.Length);
        }
        catch (Exception ex) { return (false, "خطا در خواندن SFTP: " + ex.Message, null, 0); }
    }

    internal static async Task<(bool success, string message)> WriteFileAsync(string siteId, string remoteFilePath, string content)
    {
        try
        {
            var site = Resolve(siteId);
            using var cts = new CancellationTokenSource(TimeoutMs * 4);
            await using var session = await TransferMeasurement.Remote(() => ConnectAsync(site, cts.Token));
            using var input = new MemoryStream(Encoding.UTF8.GetBytes(content));
            await TransferMeasurement.Remote(() => session.Client.UploadFileAsync(input, FtpService.NormalizeRemotePath(remoteFilePath), true, null, cts.Token));
            TransferMeasurement.Sent(input.Position);
            return (true, "فایل با SFTP ذخیره شد.");
        }
        catch (Exception ex) { return (false, "خطا در نوشتن SFTP: " + ex.Message); }
    }

    internal static async Task<(bool success, string message)> UploadFileAsync(string siteId, string localFilePath, string remoteRelativePath)
    {
        if (!File.Exists(localFilePath)) return (false, "فایل محلی یافت نشد.");
        try
        {
            var site = Resolve(siteId);
            using var cts = new CancellationTokenSource(TimeoutMs * 4);
            await using var session = await TransferMeasurement.Remote(() => ConnectAsync(site, cts.Token));
            var path = FtpService.NormalizeRemotePath(remoteRelativePath);
            if (path.EndsWith('/')) path += Path.GetFileName(localFilePath);
            await using var input = File.OpenRead(localFilePath);
            await TransferMeasurement.Remote(() => session.Client.UploadFileAsync(input, path, true, null, cts.Token));
            TransferMeasurement.Sent(input.Position);
            return (true, "فایل با SFTP آپلود شد.");
        }
        catch (Exception ex) { return (false, "خطا در آپلود SFTP: " + ex.Message); }
    }

    internal static async Task<(bool success, string message, FtpDownloadResult? download)> DownloadFileAsync(string siteId, string remoteFilePath, string? targetLocalPath)
    {
        string? partial = null;
        try
        {
            var site = Resolve(siteId);
            using var cts = new CancellationTokenSource(TimeoutMs * 4);
            await using var session = await TransferMeasurement.Remote(() => ConnectAsync(site, cts.Token));
            var path = FtpService.NormalizeRemotePath(remoteFilePath);
            string dest = string.IsNullOrWhiteSpace(targetLocalPath)
                ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads", "10XAgents", Path.GetFileName(path))
                : targetLocalPath;
            Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
            partial = dest + "." + Guid.NewGuid().ToString("N") + ".partial";
            await using (var output = File.Create(partial)) await TransferMeasurement.Remote(() => session.Client.DownloadFileAsync(path, output, cts.Token));
            await using var verify = File.OpenRead(partial);
            var hash = Convert.ToHexString(await SHA256.HashDataAsync(verify, cts.Token));
            long length = verify.Length;
            TransferMeasurement.Received(length);
            verify.Close();
            File.Move(partial, dest, true);
            partial = null;
            return (true, "فایل با SFTP دانلود شد.", new FtpDownloadResult { ExportPath = dest, Bytes = length, Sha256 = hash });
        }
        catch (Exception ex) { return (false, "خطا در دانلود SFTP: " + ex.Message, null); }
        finally { try { if (partial != null && File.Exists(partial)) File.Delete(partial); } catch { } }
    }

    internal static async Task<(bool success, string message)> DeleteAsync(string siteId, string remotePath, bool isDirectory)
    {
        try
        {
            var site = Resolve(siteId);
            using var cts = new CancellationTokenSource(TimeoutMs);
            await using var session = await TransferMeasurement.Remote(() => ConnectAsync(site, cts.Token));
            var path = FtpService.NormalizeRemotePath(remotePath);
            if (isDirectory) await TransferMeasurement.Remote(() => session.Client.DeleteDirectoryAsync(path, cts.Token));
            else await TransferMeasurement.Remote(() => session.Client.DeleteFileAsync(path, cts.Token));
            ActivityLogger.Log("warn", $"حذف SFTP: {path}", siteId);
            return (true, "مورد از SFTP حذف شد.");
        }
        catch (Exception ex) { return (false, "خطا در حذف SFTP: " + ex.Message); }
    }

    internal static async Task<(bool success, string message)> CreateDirectoryAsync(string siteId, string remoteDir)
    {
        try
        {
            var site = Resolve(siteId);
            using var cts = new CancellationTokenSource(TimeoutMs);
            await using var session = await TransferMeasurement.Remote(() => ConnectAsync(site, cts.Token));
            await TransferMeasurement.Remote(() => session.Client.CreateDirectoryAsync(FtpService.NormalizeRemotePath(remoteDir), cts.Token));
            return (true, "پوشه با SFTP ساخته شد.");
        }
        catch (Exception ex) { return (false, "خطا در ساخت پوشه SFTP: " + ex.Message); }
    }
}
