using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using FluentFTP;
using FluentFTP.Exceptions;

namespace TenXAccess.Core;

public class FtpItem
{
    public string Name { get; set; } = string.Empty;
    public string FullPath { get; set; } = string.Empty;
    public bool IsDirectory { get; set; }
    public long Size { get; set; }
    public string Permissions { get; set; } = string.Empty;
    public string Modified { get; set; } = string.Empty;
}

public class FtpDownloadResult
{
    public string ExportPath { get; set; } = string.Empty;
    public long Bytes { get; set; }
    public string Sha256 { get; set; } = string.Empty;
}

public class FtpDiagnosticInfo
{
    public string Host { get; set; } = string.Empty;
    public int Port { get; set; }
    public string Encryption { get; set; } = string.Empty;
    public string Encoding { get; set; } = string.Empty;
    public string SystemType { get; set; } = string.Empty;
    public string ServerType { get; set; } = string.Empty;
    public int ItemCount { get; set; }
    public long RoundtripMs { get; set; }
}

public static class FtpService
{
    internal const int ConnectTimeoutMs = 45000;
    internal const int ControlTimeoutMs = 60000;
    internal const int DataReadTimeoutMs = 60000;
    internal const int StreamBufferBytes = 65536;
    internal const int MetadataAttempts = 3;
    internal const int TransferAttempts = 5;

    private sealed record CachedFtpProfile(FtpProfile Profile, string Encryption, DateTimeOffset ExpiresAt);
    private static readonly ConcurrentDictionary<string, CachedFtpProfile> ProfileCache = new(StringComparer.Ordinal);
    private static readonly TimeSpan ProfileCacheTtl = TimeSpan.FromMinutes(10);

    internal static TimeSpan TransferTimeout(long expectedBytes) =>
        TimeSpan.FromSeconds(Math.Clamp(180 + Math.Max(0, expectedBytes) / 8192, 180, 1800));

    internal static bool IsSftpSite(string siteId) => IsSftp(siteId);

    private static bool IsSftp(string siteId)
    {
        var config = SiteManager.GetSite(siteId)?.Ftp;
        return config != null && TransferProtocol.Resolve(config) == TransferProtocol.Sftp;
    }

    internal static (bool success, string message, SiteProfile? site) ResolveFtpSite(string siteId) => ResolveSite(siteId);

    private static (bool success, string message, SiteProfile? site) ResolveSite(string siteId)
    {
        var site = SiteManager.GetResolvedSite(siteId);
        if (site == null)
        {
            return (false, $"سایت «{siteId}» یافت نشد.", null);
        }

        if (site.Ftp == null || string.IsNullOrWhiteSpace(site.Ftp.Host) || string.IsNullOrWhiteSpace(site.Ftp.User))
        {
            return (false, "مشخصات اتصال FTP (هاست یا نام کاربری) برای این سایت تنظیم نشده است.", null);
        }

        if (string.IsNullOrEmpty(site.Ftp.Password))
        {
            return (false, "رمز عبور FTP در Windows Credential Manager یافت نشد. لطفاً در فرم تنظیمات سایت رمز را وارد و ذخیره کنید.", null);
        }

        return (true, string.Empty, site);
    }

    private static string ProfileKey(SiteFtpConfig ftp)
    {
        string protocol = TransferProtocol.Resolve(ftp);
        int port = ftp.Port > 0 ? ftp.Port : TransferProtocol.DefaultPort(protocol);
        return $"{ftp.Host?.Trim().ToLowerInvariant()}:{port}:{ftp.User}:{protocol}";
    }

    private static void ApplyClientPolicy(AsyncFtpClient client, SiteFtpConfig ftp, DirectAccessNetwork.Adapter direct, bool preserveProfile)
    {
        string protocol = TransferProtocol.Resolve(ftp);
        client.Config.ConnectTimeout = ConnectTimeoutMs;
        client.Config.DataConnectionConnectTimeout = ConnectTimeoutMs;
        client.Config.ReadTimeout = ControlTimeoutMs;
        client.Config.DataConnectionReadTimeout = DataReadTimeoutMs;
        client.Config.SocketKeepAlive = true;
        client.Config.TransferChunkSize = StreamBufferBytes;
        client.Config.LocalFileBufferSize = StreamBufferBytes;
        client.Config.RetryAttempts = 1;
        client.Config.SocketLocalIp = direct.Address;
        client.Config.InternetProtocolVersions = FtpIpVersion.IPv4;
        client.Config.ValidateAnyCertificate = false;

        if (!preserveProfile)
        {
            client.Config.DataConnectionType = FtpDataConnectionType.PASV;
            client.Config.EncryptionMode = protocol switch
            {
                TransferProtocol.Ftp => FtpEncryptionMode.None,
                TransferProtocol.FtpsExplicit => FtpEncryptionMode.Explicit,
                TransferProtocol.FtpsImplicit => FtpEncryptionMode.Implicit,
                _ => FtpEncryptionMode.Auto
            };
            client.Config.DataConnectionEncryption = protocol != TransferProtocol.Ftp;
            client.Config.SslProtocols = SslProtocols.Tls12 | SslProtocols.Tls13;
            client.Encoding = Encoding.UTF8;
        }
    }

    private static AsyncFtpClient CreateClient(SiteFtpConfig ftp, DirectAccessNetwork.Adapter direct)
    {
        string protocol = TransferProtocol.Resolve(ftp);
        int port = ftp.Port > 0 ? ftp.Port : TransferProtocol.DefaultPort(protocol);
        var client = new AsyncFtpClient(ftp.Host, ftp.User, ftp.Password, port);
        ApplyClientPolicy(client, ftp, direct, preserveProfile: false);
        return client;
    }

    private static async Task<string> ConnectClientAsync(AsyncFtpClient client, SiteFtpConfig ftp, CancellationToken token)
    {
        string protocol = TransferProtocol.Resolve(ftp);
        if (protocol == TransferProtocol.Auto)
        {
            var profile = await client.AutoConnect(token);
            string encryption = profile?.Protocols.ToString() ?? client.Config.EncryptionMode.ToString();
            if (profile != null)
            {
                ProfileCache[ProfileKey(ftp)] = new CachedFtpProfile(profile, encryption, DateTimeOffset.UtcNow.Add(ProfileCacheTtl));
            }
            return encryption;
        }
        await client.Connect(token);
        return TransferProtocol.Display(protocol);
    }

    internal static Task<(AsyncFtpClient Client, string Encryption)> OpenSessionAsync(SiteFtpConfig ftp, CancellationToken token) =>
        OpenClientAsync(ftp, token);

    private static Task<(AsyncFtpClient Client, string Encryption)> OpenClientAsync(SiteFtpConfig ftp, CancellationToken token) =>
        DirectAccessNetwork.ConnectOnAvailableAdapterAsync(async (adapter, attemptToken) =>
        {
            string protocol = TransferProtocol.Resolve(ftp);
            string key = ProfileKey(ftp);

            if (protocol == TransferProtocol.Auto &&
                ProfileCache.TryGetValue(key, out var cached) &&
                cached.ExpiresAt > DateTimeOffset.UtcNow)
            {
                var fastClient = CreateClient(ftp, adapter);
                try
                {
                    fastClient.LoadProfile(cached.Profile);
                    ApplyClientPolicy(fastClient, ftp, adapter, preserveProfile: true);
                    await fastClient.Connect(attemptToken);
                    return (fastClient, cached.Encryption);
                }
                catch
                {
                    fastClient.Dispose();
                    ProfileCache.TryRemove(key, out _);
                }
            }

            var client = CreateClient(ftp, adapter);
            try
            {
                var encryption = await ConnectClientAsync(client, ftp, attemptToken);
                return (client, encryption);
            }
            catch
            {
                client.Dispose();
                throw;
            }
        }, token);

    internal static async Task SafeDisconnectAsync(AsyncFtpClient? client)
    {
        if (client == null) return;
        try
        {
            if (client.IsConnected)
            {
                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(4));
                await client.Disconnect(cts.Token);
            }
        }
        catch { }
        finally
        {
            try { client.Dispose(); } catch { }
        }
    }

    internal static bool IsUnsupportedResumeCommand(FtpCommandException ex) =>
        ex.CompletionCode is "500" or "501" or "502" or "504" or "550" or "551" or "553";

    internal static string DescribeError(Exception ex)
    {
        for (Exception? cur = ex; cur != null; cur = cur.InnerException)
        {
            if (cur is FtpAuthenticationException) return "خطای احراز هویت FTP (530)";
            if (cur is AuthenticationException) return "خطای TLS/گواهی سرور";
            if (cur is FtpCommandException cmd) return $"FTP {cmd.CompletionCode} ({cmd.Message})";
        }
        return ex.GetBaseException() switch
        {
            TimeoutException => "مهلت پاسخ شبکه (socket timeout)",
            OperationCanceledException => "پایان مهلت عملیات (deadline)",
            SocketException sock => $"خطای شبکه ({sock.SocketErrorCode})",
            _ => ex.GetBaseException().Message
        };
    }

    internal static bool IsTransientError(Exception ex, CancellationToken outerToken)
    {
        if (outerToken.IsCancellationRequested) return false;
        for (Exception? cur = ex; cur != null; cur = cur.InnerException)
        {
            if (cur is FtpAuthenticationException or AuthenticationException or InvalidDataException or FileNotFoundException or UnauthorizedAccessException)
                return false;
            if (cur is FtpCommandException cmd)
                return cmd.CompletionCode?.StartsWith("4", StringComparison.Ordinal) == true;
        }
        return ex.GetBaseException() is TimeoutException or SocketException
            || ex is IOException or TimeoutException or SocketException or FtpException or OperationCanceledException;
    }

    internal static TimeSpan RetryDelay(int attemptIndex) =>
        TimeSpan.FromMilliseconds(Math.Min(5000, 500 << Math.Min(attemptIndex, 4)) + Random.Shared.Next(300));

    private static async Task<T> RunWithRetryAsync<T>(int maxAttempts, TimeSpan totalBudget, Func<CancellationToken, Task<T>> action)
    {
        using var outerCts = new CancellationTokenSource(totalBudget);
        Exception? lastError = null;
        for (int attempt = 0; attempt < maxAttempts; attempt++)
        {
            try
            {
                return await action(outerCts.Token);
            }
            catch (Exception ex) when (attempt + 1 < maxAttempts && IsTransientError(ex, outerCts.Token))
            {
                lastError = ex;
                await Task.Delay(RetryDelay(attempt), outerCts.Token);
            }
        }
        throw lastError ?? new IOException("عملیات FTP پس از چند تلاش ناموفق بود.");
    }

    internal static async Task<(bool exists, bool isDirectory)> CheckRemotePathOnClientAsync(AsyncFtpClient client, string targetPath, CancellationToken ct)
    {
        string normalized = NormalizeRemotePath(targetPath);
        if (await TransferMeasurement.Remote(() => client.FileExists(normalized, ct)))
            return (true, false);
        if (await TransferMeasurement.Remote(() => client.DirectoryExists(normalized, ct)))
            return (true, true);
        return (false, false);
    }

    internal static async Task EnsureParentDirectoryAsync(AsyncFtpClient client, string targetPath, CancellationToken ct)
    {
        string normalized = NormalizeRemotePath(targetPath).TrimEnd('/');
        int slash = normalized.LastIndexOf('/');
        if (slash <= 0) return;
        string parent = normalized[..slash];
        if (!await TransferMeasurement.Remote(() => client.DirectoryExists(parent, ct)))
        {
            await TransferMeasurement.Remote(() => client.CreateDirectory(parent, ct));
        }
    }

    internal static async Task<bool> StreamUploadOnClientAsync(
        AsyncFtpClient client, string localFilePath, string remotePath, long expectedBytes, bool allowResume, CancellationToken ct)
    {
        long offset = 0;
        bool resumed = false;

        if (allowResume && expectedBytes > 0)
        {
            try
            {
                long remoteSize = await TransferMeasurement.Remote(() => client.GetFileSize(remotePath, -1, ct));
                if (remoteSize == expectedBytes)
                    return true;
                if (remoteSize > 0 && remoteSize < expectedBytes)
                {
                    offset = remoteSize;
                    resumed = true;
                }
            }
            catch { offset = 0; resumed = false; }
        }

        async Task TransferFromAsync(long startOffset, bool useAppend)
        {
            await using var source = new FileStream(localFilePath, FileMode.Open, FileAccess.Read, FileShare.Read, StreamBufferBytes, useAsync: true);
            if (startOffset > 0) source.Seek(startOffset, SeekOrigin.Begin);

            long written = 0;
            await TransferMeasurement.Remote(async () =>
            {
                await using (var output = useAppend
                    ? await client.OpenAppend(remotePath, FtpDataType.Binary, startOffset, ct)
                    : await client.OpenWrite(remotePath, FtpDataType.Binary, -1, ct))
                {
                    var buffer = new byte[StreamBufferBytes];
                    int read;
                    while ((read = await source.ReadAsync(buffer.AsMemory(0, buffer.Length), ct)) > 0)
                    {
                        await output.WriteAsync(buffer.AsMemory(0, read), ct);
                        written += read;
                    }
                    await output.FlushAsync(ct);
                }

                var reply = await client.GetReply(ct);
                if (!reply.Success) throw new FtpCommandException(reply);
            });
            TransferMeasurement.Sent(written);
        }

        if (resumed)
        {
            try
            {
                await TransferFromAsync(offset, useAppend: true);
                return true;
            }
            catch (FtpCommandException cmd) when (IsUnsupportedResumeCommand(cmd))
            {
                // Server does not support APPE; fall back cleanly to full upload.
                resumed = false;
            }
        }

        await TransferFromAsync(0, useAppend: false);
        return resumed;
    }

    internal static async Task<(long Bytes, string Sha256)> StreamDownloadOnClientAsync(
        AsyncFtpClient client, string remotePath, string destPath, CancellationToken ct)
    {
        long expectedRemoteSize = -1;
        try { expectedRemoteSize = await TransferMeasurement.Remote(() => client.GetFileSize(remotePath, -1, ct)); }
        catch { expectedRemoteSize = -1; }

        long existingOffset = 0;
        if (File.Exists(destPath))
        {
            long currentLen = new FileInfo(destPath).Length;
            if (expectedRemoteSize > 0 && currentLen == expectedRemoteSize)
            {
                await using var doneStream = File.OpenRead(destPath);
                string doneHash = Convert.ToHexString(await SHA256.HashDataAsync(doneStream, ct)).ToLowerInvariant();
                return (currentLen, doneHash);
            }
            if (expectedRemoteSize > 0 && currentLen > 0 && currentLen < expectedRemoteSize)
            {
                existingOffset = currentLen;
            }
            else
            {
                File.Delete(destPath);
            }
        }

        async Task DownloadFromAsync(long startOffset)
        {
            long received = 0;
            await TransferMeasurement.Remote(async () =>
            {
                FileMode mode = startOffset > 0 ? FileMode.Append : FileMode.Create;
                await using (var input = await client.OpenRead(remotePath, FtpDataType.Binary, startOffset, -1, ct))
                await using (var output = new FileStream(destPath, mode, FileAccess.Write, FileShare.None, StreamBufferBytes, useAsync: true))
                {
                    var buffer = new byte[StreamBufferBytes];
                    int read;
                    while ((read = await input.ReadAsync(buffer.AsMemory(0, buffer.Length), ct)) > 0)
                    {
                        await output.WriteAsync(buffer.AsMemory(0, read), ct);
                        received += read;
                    }
                    await output.FlushAsync(ct);
                }

                var reply = await client.GetReply(ct);
                if (!reply.Success) throw new FtpCommandException(reply);
            });
            TransferMeasurement.Received(received);
        }

        if (existingOffset > 0)
        {
            try
            {
                await DownloadFromAsync(existingOffset);
            }
            catch (FtpCommandException cmd) when (IsUnsupportedResumeCommand(cmd))
            {
                if (File.Exists(destPath)) File.Delete(destPath);
                await DownloadFromAsync(0);
            }
        }
        else
        {
            await DownloadFromAsync(0);
        }

        long finalLength = new FileInfo(destPath).Length;
        if (expectedRemoteSize >= 0 && finalLength != expectedRemoteSize)
        {
            if (finalLength > expectedRemoteSize || existingOffset > 0)
            {
                File.Delete(destPath);
            }
            throw new IOException($"اندازهٔ فایل دانلودشده ({finalLength}) با سرور ({expectedRemoteSize}) مطابقت ندارد.");
        }

        await using var verifyStream = File.OpenRead(destPath);
        string sha256 = Convert.ToHexString(await SHA256.HashDataAsync(verifyStream, ct)).ToLowerInvariant();
        return (finalLength, sha256);
    }

    public static string NormalizeRemotePath(string? remotePath, string? siteDefaultRemote = null)
    {
        if (string.IsNullOrWhiteSpace(remotePath) || remotePath == "/" || remotePath == ".")
        {
            return string.IsNullOrWhiteSpace(siteDefaultRemote) ? "/" : ("/" + siteDefaultRemote.Trim().TrimStart('/'));
        }

        string normalized = remotePath.Trim().Replace('\\', '/');
        if (!normalized.StartsWith("/"))
        {
            normalized = "/" + normalized;
        }

        while (normalized.Contains("//"))
        {
            normalized = normalized.Replace("//", "/");
        }

        return normalized;
    }

    public static async Task<(bool success, string message, FtpDiagnosticInfo? diag)> TestConnectionAsync(string siteId)
    {
        if (IsSftp(siteId)) return await SftpService.TestConnectionAsync(siteId);
        var (ok, msg, site) = ResolveSite(siteId);
        if (!ok || site is null) return (false, msg, null);

        var sw = System.Diagnostics.Stopwatch.StartNew();
        try
        {
            var diag = await RunWithRetryAsync(MetadataAttempts, TimeSpan.FromSeconds(120), async ct =>
            {
                AsyncFtpClient? client = null;
                try
                {
                    var connection = await TransferMeasurement.Remote(() => OpenClientAsync(site.Ftp!, ct));
                    client = connection.Client;
                    var encryption = connection.Encryption;
                    sw.Stop();

                    string rootPath = NormalizeRemotePath(null, site.RemotePath);
                    var items = await TransferMeasurement.Remote(() => client.GetListing(rootPath, FtpListOption.Auto, ct));

                    return new FtpDiagnosticInfo
                    {
                        Host = site.Ftp!.Host!,
                        Port = site.Ftp.Port > 0 ? site.Ftp.Port : TransferProtocol.DefaultPort(TransferProtocol.Resolve(site.Ftp)),
                        Encryption = encryption,
                        Encoding = client.Encoding?.EncodingName ?? "UTF-8",
                        SystemType = client.SystemType.ToString(),
                        ServerType = client.ServerType.ToString(),
                        ItemCount = items.Length,
                        RoundtripMs = sw.ElapsedMilliseconds
                    };
                }
                finally
                {
                    await SafeDisconnectAsync(client);
                }
            });

            ActivityLogger.Log("success", $"تست اتصال FTP با موفقیت انجام شد ({diag.Encryption}، {diag.ItemCount} فایل/پوشه، زمان: {diag.RoundtripMs}ms).", siteId);
            return (true, $"اتصال با موفقیت برقرار شد. رمزنگاری: {diag.Encryption} | تعداد آیتم‌ها: {diag.ItemCount}", diag);
        }
        catch (FtpAuthenticationException authEx)
        {
            ActivityLogger.Log("error", "خطای احراز هویت FTP: نام کاربری یا رمز عبور اشتباه است (" + authEx.Message + ")", siteId);
            return (false, "احراز هویت FTP ناموفق بود (530 Login incorrect). لطفاً نام کاربری و رمز ذخیره شده در Windows Credential را بررسی کنید.", null);
        }
        catch (Exception ex)
        {
            string reason = DescribeError(ex);
            ActivityLogger.Log("error", $"خطا در اتصال FTP: {reason}", siteId);
            return (false, $"خطا در اتصال به {site.Ftp!.Host}:{site.Ftp.Port} ({reason}).", null);
        }
    }

    public static async Task<(bool success, string message, List<FtpItem>? items)> ListDirectoryAsync(string siteId, string remoteDir = "")
    {
        if (IsSftp(siteId)) return await SftpService.ListDirectoryAsync(siteId, remoteDir);
        var (ok, msg, site) = ResolveSite(siteId);
        if (!ok || site is null) return (false, msg, null);

        try
        {
            var result = await RunWithRetryAsync(MetadataAttempts, TimeSpan.FromSeconds(120), async ct =>
            {
                AsyncFtpClient? client = null;
                try
                {
                    client = (await TransferMeasurement.Remote(() => OpenClientAsync(site.Ftp!, ct))).Client;
                    string targetPath = NormalizeRemotePath(remoteDir, remoteDir == "/" ? null : site.RemotePath);
                    var list = await TransferMeasurement.Remote(() => client.GetListing(targetPath, FtpListOption.Auto, ct));
                    return list.Select(item => new FtpItem
                    {
                        Name = item.Name,
                        FullPath = item.FullName,
                        IsDirectory = item.Type == FtpObjectType.Directory,
                        Size = item.Size,
                        Permissions = item.RawPermissions ?? "",
                        Modified = item.Modified.ToString("yyyy-MM-dd HH:mm")
                    })
                    .OrderByDescending(i => i.IsDirectory)
                    .ThenBy(i => i.Name, StringComparer.OrdinalIgnoreCase)
                    .ToList();
                }
                finally
                {
                    await SafeDisconnectAsync(client);
                }
            });

            return (true, $"تعداد {result.Count} آیتم دریافت شد.", result);
        }
        catch (Exception ex)
        {
            string reason = DescribeError(ex);
            ActivityLogger.Log("error", $"خطا در فهرست FTP ({reason}).", siteId);
            return (false, "خطا در دریافت لیست پوشه: " + reason, null);
        }
    }

    public static async Task<(bool success, string message, string? content, long size)> ReadFileAsync(string siteId, string remoteFilePath, int maxBytes = 1048576)
    {
        if (IsSftp(siteId)) return await SftpService.ReadFileAsync(siteId, remoteFilePath, maxBytes);
        var (ok, msg, site) = ResolveSite(siteId);
        if (!ok || site is null) return (false, msg, null, 0);

        string tempPath = Path.Combine(Path.GetTempPath(), $"10x-read-{Guid.NewGuid():N}.part");
        try
        {
            var outcome = await RunWithRetryAsync(TransferAttempts, TransferTimeout(maxBytes), async ct =>
            {
                AsyncFtpClient? client = null;
                try
                {
                    client = (await TransferMeasurement.Remote(() => OpenClientAsync(site.Ftp!, ct))).Client;
                    string targetPath = NormalizeRemotePath(remoteFilePath);
                    bool exists = await TransferMeasurement.Remote(() => client.FileExists(targetPath, ct));
                    if (!exists)
                    {
                        return (found: false, tooLarge: false, size: 0L, text: (string?)null);
                    }

                    long size = await TransferMeasurement.Remote(() => client.GetFileSize(targetPath, -1, ct));
                    if (size > maxBytes)
                    {
                        return (found: true, tooLarge: true, size, text: (string?)null);
                    }

                    var (downloadedBytes, _) = await StreamDownloadOnClientAsync(client, targetPath, tempPath, ct);
                    if (downloadedBytes > maxBytes)
                    {
                        return (found: true, tooLarge: true, size: downloadedBytes, text: (string?)null);
                    }

                    byte[] bytes = await File.ReadAllBytesAsync(tempPath, ct);
                    return (found: true, tooLarge: false, size: bytes.LongLength, text: new UTF8Encoding(false, true).GetString(bytes));
                }
                finally
                {
                    await SafeDisconnectAsync(client);
                }
            });

            if (!outcome.found)
                return (false, $"فایل «{NormalizeRemotePath(remoteFilePath)}» روی سرور یافت نشد.", null, 0);
            if (outcome.tooLarge)
                return (false, $"حجم فایل ({outcome.size / 1024} KB) از حداکثر مجاز برای نمایش متنی ({maxBytes / 1024} KB) بیشتر است. لطفاً فایل را دانلود کنید.", null, outcome.size);

            ActivityLogger.Log("info", $"فایل FTP ({outcome.size} بایت) از سرور خوانده شد.", siteId);
            return (true, "فایل با موفقیت خوانده شد.", outcome.text, outcome.size);
        }
        catch (Exception ex)
        {
            string reason = DescribeError(ex);
            ActivityLogger.Log("error", $"خطا در خواندن فایل FTP ({reason}).", siteId);
            return (false, "خطا در خواندن فایل: " + reason, null, 0);
        }
        finally
        {
            try { if (File.Exists(tempPath)) File.Delete(tempPath); } catch { }
        }
    }

    public static async Task<(bool success, string message)> WriteFileAsync(string siteId, string remoteFilePath, string content)
    {
        var outcome = await FtpWorkspaceService.WriteTextVerifiedAsync(siteId, remoteFilePath, content);
        return (outcome.success, outcome.message);
    }

    public static async Task<(bool success, string message)> UploadFileAsync(string siteId, string localFilePath, string remoteRelativePath)
    {
        string path = NormalizeRemotePath(remoteRelativePath);
        if (path.EndsWith('/')) path += Path.GetFileName(localFilePath);
        var outcome = await FtpWorkspaceService.UploadVerifiedAsync(siteId, localFilePath, path);
        return (outcome.success, outcome.message);
    }

    public static async Task<(bool success, string message, FtpDownloadResult? download)> DownloadFileAsync(string siteId, string remoteFilePath, string? targetLocalPath = null)
    {
        if (IsSftp(siteId)) return await SftpService.DownloadFileAsync(siteId, remoteFilePath, targetLocalPath);
        var (ok, msg, site) = ResolveSite(siteId);
        if (!ok || site is null) return (false, msg, null);

        string targetRemote = NormalizeRemotePath(remoteFilePath);
        string destPath = targetLocalPath ?? "";
        if (string.IsNullOrWhiteSpace(destPath))
        {
            string downloadsDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                "Downloads", "10XAgents");
            Directory.CreateDirectory(downloadsDir);
            destPath = Path.Combine(downloadsDir, Path.GetFileName(targetRemote));
        }

        string? dir = Path.GetDirectoryName(destPath);
        if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
        {
            Directory.CreateDirectory(dir);
        }

        string partialPath = destPath + "." + Guid.NewGuid().ToString("N") + ".partial";
        try
        {
            var result = await RunWithRetryAsync(TransferAttempts, TransferTimeout(16 * 1024 * 1024), async ct =>
            {
                AsyncFtpClient? client = null;
                try
                {
                    client = (await TransferMeasurement.Remote(() => OpenClientAsync(site.Ftp!, ct))).Client;
                    return await StreamDownloadOnClientAsync(client, targetRemote, partialPath, ct);
                }
                finally
                {
                    await SafeDisconnectAsync(client);
                }
            });

            File.Move(partialPath, destPath, overwrite: true);
            ActivityLogger.Log("success", $"فایل {targetRemote} با موفقیت دانلود شد: {destPath} ({result.Bytes} بایت)", siteId);
            return (true, "فایل با موفقیت دانلود شد.", new FtpDownloadResult
            {
                ExportPath = destPath,
                Bytes = result.Bytes,
                Sha256 = result.Sha256.ToUpperInvariant()
            });
        }
        catch (Exception ex)
        {
            string reason = DescribeError(ex);
            ActivityLogger.Log("error", $"خطا در دانلود فایل {remoteFilePath}: {reason}", siteId);
            return (false, "خطا در دانلود فایل: " + reason, null);
        }
        finally
        {
            try { if (File.Exists(partialPath)) File.Delete(partialPath); } catch { }
        }
    }

    public static async Task<(bool success, string message)> DeleteAsync(string siteId, string remotePath, bool isDirectory = false)
    {
        var outcome = await FtpWorkspaceService.DeleteWithBackupAsync(siteId, remotePath, isDirectory);
        return (outcome.success, outcome.message);
    }

    public static Task<(bool success, string message)> CreateDirectoryAsync(string siteId, string remoteDir)
        => FtpWorkspaceService.CreateDirectoryVerifiedAsync(siteId, remoteDir);
}
