using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Sockets;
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
    private const int ConnectTimeoutMs = 45000;
    private const int OperationTimeoutMs = 60000;
    private const int MetadataAttempts = 3;
    private const int TransferAttempts = 4;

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

    private static bool IsTransientSftpError(Exception ex, CancellationToken outerToken)
    {
        if (outerToken.IsCancellationRequested) return false;
        for (Exception? cur = ex; cur != null; cur = cur.InnerException)
        {
            if (cur is SshAuthenticationException or SftpPathNotFoundException or SftpPermissionDeniedException
                or InvalidDataException or FileNotFoundException)
                return false;
            if (cur is IOException io && io.Message.Contains("کلید میزبان SFTP", StringComparison.Ordinal))
                return false;
        }
        return ex.GetBaseException() is SocketException or TimeoutException
            || ex is SshConnectionException or SshOperationTimeoutException or IOException or TimeoutException or OperationCanceledException;
    }

    private static async Task<T> RunWithRetryAsync<T>(int maxAttempts, TimeSpan budget, Func<CancellationToken, Task<T>> action, TransferGuard? guard = null)
    {
        using var outerCts = new CancellationTokenSource(budget);
        Exception? lastError = null;
        for (int attempt = 0; attempt < maxAttempts; attempt++)
        {
            try
            {
                return await action(outerCts.Token);
            }
            catch (Exception ex) when (guard?.Dispatched != true && attempt + 1 < maxAttempts && IsTransientSftpError(ex, outerCts.Token))
            {
                lastError = ex;
                await Task.Delay(FtpService.RetryDelay(attempt), outerCts.Token);
            }
        }
        throw lastError ?? new IOException("عملیات SFTP پس از چند تلاش ناموفق بود.");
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
            { Timeout = TimeSpan.FromMilliseconds(ConnectTimeoutMs) };
            client = new SftpClient(connection)
            {
                OperationTimeout = TimeSpan.FromMilliseconds(OperationTimeoutMs),
                KeepAliveInterval = TimeSpan.FromSeconds(15),
                BufferSize = 65536
            };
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
            var sw = System.Diagnostics.Stopwatch.StartNew();
            var diag = await RunWithRetryAsync(MetadataAttempts, TimeSpan.FromSeconds(120), async ct =>
            {
                await using var session = await TransferMeasurement.Remote(() => ConnectAsync(site, ct));
                var items = await TransferMeasurement.Remote(() => ListAsync(session.Client, FtpService.NormalizeRemotePath(null, site.RemotePath), ct));
                sw.Stop();
                return new FtpDiagnosticInfo
                {
                    Host = site.Ftp!.Host!, Port = site.Ftp.Port > 0 ? site.Ftp.Port : 22,
                    Encryption = "SFTP / SSH-2", Encoding = "UTF-8", SystemType = "SFTP",
                    ServerType = "SSH", ItemCount = items.Count, RoundtripMs = sw.ElapsedMilliseconds
                };
            });
            ActivityLogger.Log("success", $"SFTP برقرار شد ({diag.ItemCount} آیتم، {diag.RoundtripMs}ms).", siteId);
            return (true, $"SFTP برقرار شد. تعداد آیتم‌ها: {diag.ItemCount}", diag);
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
            var items = await RunWithRetryAsync(MetadataAttempts, TimeSpan.FromSeconds(120), async ct =>
            {
                await using var session = await TransferMeasurement.Remote(() => ConnectAsync(site, ct));
                return await TransferMeasurement.Remote(() => ListAsync(session.Client, FtpService.NormalizeRemotePath(remoteDir, remoteDir == "/" ? null : site.RemotePath), ct));
            });
            return (true, $"تعداد {items.Count} آیتم دریافت شد.", items);
        }
        catch (Exception ex) { return (false, "خطا در فهرست SFTP: " + ex.Message, null); }
    }

    internal static async Task<(bool success, string message, string? content, long size)> ReadFileAsync(string siteId, string remoteFilePath, int maxBytes)
    {
        try
        {
            var site = Resolve(siteId);
            var path = FtpService.NormalizeRemotePath(remoteFilePath);
            var result = await RunWithRetryAsync(TransferAttempts, FtpService.TransferTimeout(maxBytes), async ct =>
            {
                await using var session = await TransferMeasurement.Remote(() => ConnectAsync(site, ct));
                var attr = await TransferMeasurement.Remote(() => session.Client.GetAttributesAsync(path, ct));
                if (attr.Size > maxBytes) return (tooLarge: true, size: attr.Size, text: (string?)null);
                using var output = new MemoryStream();
                await TransferMeasurement.Remote(() => session.Client.DownloadFileAsync(path, output, ct));
                TransferMeasurement.Received(output.Length);
                return (tooLarge: false, size: output.Length, text: new UTF8Encoding(false, true).GetString(output.ToArray()));
            });
            if (result.tooLarge) return (false, "حجم فایل از سقف نمایش متنی بیشتر است.", null, result.size);
            return (true, "فایل خوانده شد.", result.text, result.size);
        }
        catch (Exception ex) { return (false, "خطا در خواندن SFTP: " + ex.Message, null, 0); }
    }

    internal static async Task<(bool success, string message)> UploadFileAsync(string siteId, string localFilePath,
        string remoteRelativePath, TransferGuard guard, string? previousHash)
    {
        if (!File.Exists(localFilePath)) return (false, "فایل محلی یافت نشد.");
        try
        {
            var site = Resolve(siteId);
            var path = FtpService.NormalizeRemotePath(remoteRelativePath);
            if (path.EndsWith('/')) path += Path.GetFileName(localFilePath);
            long localBytes = new FileInfo(localFilePath).Length;
            int slash = path.LastIndexOf('/');
            string stage = $"{(slash > 0 ? path[..slash] : "")}/.10xagents-{Guid.NewGuid().ToString("N")[..12]}.part";

            await RunWithRetryAsync(TransferAttempts, FtpService.TransferTimeout(localBytes), async ct =>
            {
                await using var session = await TransferMeasurement.Remote(() => ConnectAsync(site, ct));
                try
                {
                    await using (var input = File.OpenRead(localFilePath))
                    {
                        await TransferMeasurement.Remote(() => session.Client.UploadFileAsync(input, stage, true, null, ct));
                        TransferMeasurement.Sent(input.Position);
                    }
                    var exists = await session.Client.ExistsAsync(path, ct);
                    if (exists != (previousHash != null)) throw new InvalidDataException("وضعیت مقصد تغییر کرده است.");
                    if (exists)
                    {
                        await using var current = session.Client.OpenRead(path);
                        var digest = Convert.ToHexString(await SHA256.HashDataAsync(current, ct));
                        if (!string.Equals(digest, previousHash, StringComparison.OrdinalIgnoreCase))
                            throw new InvalidDataException("محتوای مقصد تغییر کرده است.");
                    }
                    guard.Dispatch();
                    if (exists)
                    {
                        // POSIX rename replaces atomically. Never convert a lost
                        // rename acknowledgement into a direct overwrite.
                        await Task.Run(() => session.Client.RenameFile(stage, path, true), ct);
                    }
                    else await TransferMeasurement.Remote(() => session.Client.RenameFileAsync(stage, path, ct));
                    guard.Acknowledge();
                }
                catch
                {
                    try { if (await session.Client.ExistsAsync(stage, ct)) await session.Client.DeleteFileAsync(stage, ct); } catch { }
                    throw;
                }
                return true;
            }, guard);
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
            var path = FtpService.NormalizeRemotePath(remoteFilePath);
            string dest = string.IsNullOrWhiteSpace(targetLocalPath)
                ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads", "10XAgents", Path.GetFileName(path))
                : targetLocalPath;
            Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
            partial = dest + "." + Guid.NewGuid().ToString("N") + ".partial";

            var result = await RunWithRetryAsync(TransferAttempts, FtpService.TransferTimeout(16 * 1024 * 1024), async ct =>
            {
                await using var session = await TransferMeasurement.Remote(() => ConnectAsync(site, ct));
                await using (var output = File.Create(partial))
                    await TransferMeasurement.Remote(() => session.Client.DownloadFileAsync(path, output, ct));
                await using var verify = File.OpenRead(partial);
                var hash = Convert.ToHexString(await SHA256.HashDataAsync(verify, ct));
                long length = verify.Length;
                TransferMeasurement.Received(length);
                return (length, hash);
            });

            File.Move(partial, dest, true);
            partial = null;
            return (true, "فایل با SFTP دانلود شد.", new FtpDownloadResult { ExportPath = dest, Bytes = result.length, Sha256 = result.hash });
        }
        catch (Exception ex) { return (false, "خطا در دانلود SFTP: " + ex.Message, null); }
        finally { try { if (partial != null && File.Exists(partial)) File.Delete(partial); } catch { } }
    }

    internal static async Task<(bool success, string message)> DeleteAsync(string siteId, string remotePath, bool isDirectory, TransferGuard guard)
    {
        try
        {
            var site = Resolve(siteId);
            var path = FtpService.NormalizeRemotePath(remotePath);
            await RunWithRetryAsync(MetadataAttempts, TimeSpan.FromSeconds(120), async ct =>
            {
                await using var session = await TransferMeasurement.Remote(() => ConnectAsync(site, ct));
                guard.DispatchDelete(path);
                if (isDirectory) await TransferMeasurement.Remote(() => session.Client.DeleteDirectoryAsync(path, ct));
                else await TransferMeasurement.Remote(() => session.Client.DeleteFileAsync(path, ct));
                guard.Acknowledge();
                return true;
            }, guard);
            ActivityLogger.Log("warn", $"حذف SFTP: {path}", siteId);
            return (true, "مورد از SFTP حذف شد.");
        }
        catch (Exception ex) { return (false, "خطا در حذف SFTP: " + ex.Message); }
    }

    internal static async Task<(bool success, string message)> CreateDirectoryAsync(string siteId, string remoteDir, TransferGuard guard)
    {
        try
        {
            var site = Resolve(siteId);
            var path = FtpService.NormalizeRemotePath(remoteDir);
            await RunWithRetryAsync(MetadataAttempts, TimeSpan.FromSeconds(120), async ct =>
            {
                await using var session = await TransferMeasurement.Remote(() => ConnectAsync(site, ct));
                guard.Dispatch();
                await TransferMeasurement.Remote(() => session.Client.CreateDirectoryAsync(path, ct));
                guard.Acknowledge();
                return true;
            }, guard);
            return (true, "پوشه با SFTP ساخته شد.");
        }
        catch (Exception ex) { return (false, "خطا در ساخت پوشه SFTP: " + ex.Message); }
    }
}
