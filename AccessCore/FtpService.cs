using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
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
    private const int TimeoutMs = 25000;

    private static bool IsSftp(string siteId)
    {
        var config = SiteManager.GetSite(siteId)?.Ftp;
        return config != null && TransferProtocol.Resolve(config) == TransferProtocol.Sftp;
    }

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

    private static AsyncFtpClient CreateClient(SiteFtpConfig ftp, DirectAccessNetwork.Adapter direct)
    {
        string protocol = TransferProtocol.Resolve(ftp);
        int port = ftp.Port > 0 ? ftp.Port : TransferProtocol.DefaultPort(protocol);
        var client = new AsyncFtpClient(ftp.Host, ftp.User, ftp.Password, port);

        // Professional-grade timeout and connection policies
        client.Config.ConnectTimeout = TimeoutMs;
        client.Config.DataConnectionConnectTimeout = TimeoutMs;
        client.Config.ReadTimeout = TimeoutMs;
        client.Config.DataConnectionType = FtpDataConnectionType.PASV;
        client.Config.SocketLocalIp = direct.Address;
        client.Config.InternetProtocolVersions = FtpIpVersion.IPv4;

        client.Config.EncryptionMode = protocol switch
        {
            TransferProtocol.Ftp => FtpEncryptionMode.None,
            TransferProtocol.FtpsExplicit => FtpEncryptionMode.Explicit,
            TransferProtocol.FtpsImplicit => FtpEncryptionMode.Implicit,
            _ => FtpEncryptionMode.Auto
        };
        client.Config.DataConnectionEncryption = protocol != TransferProtocol.Ftp;
        client.Config.ValidateAnyCertificate = false;
        client.Config.SslProtocols = SslProtocols.Tls12 | SslProtocols.Tls13;
        client.Encoding = Encoding.UTF8;

        return client;
    }

    private static async Task<string> ConnectClientAsync(AsyncFtpClient client, SiteFtpConfig ftp, CancellationToken token)
    {
        string protocol = TransferProtocol.Resolve(ftp);
        if (protocol == TransferProtocol.Auto)
        {
            var profile = await client.AutoConnect(token);
            return profile?.Protocols.ToString() ?? client.Config.EncryptionMode.ToString();
        }
        await client.Connect(token);
        return TransferProtocol.Display(protocol);
    }

    private static Task<(AsyncFtpClient Client, string Encryption)> OpenClientAsync(SiteFtpConfig ftp, CancellationToken token) =>
        DirectAccessNetwork.ConnectOnAvailableAdapterAsync(async (adapter, attemptToken) =>
        {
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

        // Collapse duplicate slashes
        while (normalized.Contains("//"))
        {
            normalized = normalized.Replace("//", "/");
        }

        return normalized;
    }

    /// <summary>
    /// Test FTP connection and collect deep server diagnostics
    /// </summary>
    public static async Task<(bool success, string message, FtpDiagnosticInfo? diag)> TestConnectionAsync(string siteId)
    {
        if (IsSftp(siteId)) return await SftpService.TestConnectionAsync(siteId);
        var (ok, msg, site) = ResolveSite(siteId);
        if (!ok || site is null) return (false, msg, null);

        var sw = System.Diagnostics.Stopwatch.StartNew();

        try
        {
            using var cts = new CancellationTokenSource(TimeoutMs);
            var connection = await TransferMeasurement.Remote(() => OpenClientAsync(site.Ftp!, cts.Token));
            using var client = connection.Client;
            var encryption = connection.Encryption;
            sw.Stop();

            string rootPath = NormalizeRemotePath(null, site.RemotePath);
            var items = await TransferMeasurement.Remote(() => client.GetListing(rootPath, FtpListOption.Auto, cts.Token));

            var diag = new FtpDiagnosticInfo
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

            await TransferMeasurement.Remote(() => client.Disconnect());

            ActivityLogger.Log("success", $"تست اتصال FTP با موفقیت انجام شد ({diag.Encryption}، {diag.ItemCount} فایل/پوشه، زمان: {diag.RoundtripMs}ms).", siteId);
            return (true, $"اتصال با موفقیت برقرار شد. رمزنگاری: {diag.Encryption} | تعداد آیتم‌ها: {diag.ItemCount}", diag);
        }
        catch (FtpAuthenticationException authEx)
        {
            ActivityLogger.Log("error", "خطای احراز هویت FTP: نام کاربری یا رمز عبور اشتباه است (" + authEx.Message + ")", siteId);
            return (false, "احراز هویت FTP ناموفق بود (530 Login incorrect). لطفاً نام کاربری و رمز ذخیره شده در Windows Credential را بررسی کنید.", null);
        }
        catch (TimeoutException)
        {
            ActivityLogger.Log("error", "خطای مهلت زمانی (Timeout) در اتصال به سرور FTP.", siteId);
            return (false, $"پاسخی از سرور {site.Ftp!.Host}:{site.Ftp.Port} در زمان {TimeoutMs / 1000} ثانیه دریافت نشد (Timeout). پورت یا فایروال را بررسی کنید.", null);
        }
        catch (OperationCanceledException)
        {
            ActivityLogger.Log("error", "مهلت اتصال " + TransferProtocol.Display(TransferProtocol.Resolve(site.Ftp!)) + " پایان یافت.", siteId);
            return (false, $"{TransferProtocol.Display(TransferProtocol.Resolve(site.Ftp!))} از {site.Ftp!.Host}:{site.Ftp.Port} در {TimeoutMs / 1000} ثانیه پاسخ نگرفت.", null);
        }
        catch (Exception ex)
        {
            ActivityLogger.Log("error", "خطا در اتصال FTP: " + ex.Message, siteId);
            return (false, "خطا در اتصال FTP: " + ex.Message, null);
        }
    }

    /// <summary>
    /// List files and directories in remote directory
    /// </summary>
    public static async Task<(bool success, string message, List<FtpItem>? items)> ListDirectoryAsync(string siteId, string remoteDir = "")
    {
        if (IsSftp(siteId)) return await SftpService.ListDirectoryAsync(siteId, remoteDir);
        var (ok, msg, site) = ResolveSite(siteId);
        if (!ok || site is null) return (false, msg, null);

        try
        {
            using var cts = new CancellationTokenSource(TimeoutMs);
            using var client = (await TransferMeasurement.Remote(() => OpenClientAsync(site.Ftp!, cts.Token))).Client;

            string targetPath = NormalizeRemotePath(remoteDir, site.RemotePath);
            var list = await TransferMeasurement.Remote(() => client.GetListing(targetPath, FtpListOption.Auto, cts.Token));
            await TransferMeasurement.Remote(() => client.Disconnect());

            var result = list.Select(item => new FtpItem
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

            return (true, $"تعداد {result.Count} آیتم دریافت شد.", result);
        }
        catch (Exception ex)
        {
            ActivityLogger.Log("error", $"خطا در فهرست FTP ({ex.GetType().Name}).", siteId);
            return (false, "خطا در دریافت لیست پوشه: " + ex.Message, null);
        }
    }

    /// <summary>
    /// Read text content of a remote file directly (e.g. wp-config.php, index.php, config files)
    /// </summary>
    public static async Task<(bool success, string message, string? content, long size)> ReadFileAsync(string siteId, string remoteFilePath, int maxBytes = 1048576)
    {
        if (IsSftp(siteId)) return await SftpService.ReadFileAsync(siteId, remoteFilePath, maxBytes);
        var (ok, msg, site) = ResolveSite(siteId);
        if (!ok || site is null) return (false, msg, null, 0);

        try
        {
            using var cts = new CancellationTokenSource(TimeoutMs);
            using var client = (await TransferMeasurement.Remote(() => OpenClientAsync(site.Ftp!, cts.Token))).Client;

            string targetPath = NormalizeRemotePath(remoteFilePath);
            bool exists = await TransferMeasurement.Remote(() => client.FileExists(targetPath, cts.Token));
            if (!exists)
            {
                await TransferMeasurement.Remote(() => client.Disconnect());
                return (false, $"فایل «{targetPath}» روی سرور یافت نشد.", null, 0);
            }

            long size = await TransferMeasurement.Remote(() => client.GetFileSize(targetPath, -1, cts.Token));
            if (size > maxBytes)
            {
                await TransferMeasurement.Remote(() => client.Disconnect());
                return (false, $"حجم فایل ({size / 1024} KB) از حداکثر مجاز برای نمایش متنی ({maxBytes / 1024} KB) بیشتر است. لطفاً فایل را دانلود کنید.", null, size);
            }

            byte[]? bytes = await TransferMeasurement.Remote(() => client.DownloadBytes(targetPath, token: cts.Token));
            if (bytes != null) TransferMeasurement.Received(bytes.LongLength);
            await TransferMeasurement.Remote(() => client.Disconnect());

            if (bytes == null)
            {
                return (false, "محتوایی از سرور دریافت نشد.", null, 0);
            }

            string text = Encoding.UTF8.GetString(bytes);
            ActivityLogger.Log("info", $"فایل FTP ({bytes.Length} بایت) از سرور خوانده شد.", siteId);
            return (true, "فایل با موفقیت خوانده شد.", text, bytes.Length);
        }
        catch (Exception ex)
        {
            ActivityLogger.Log("error", $"خطا در خواندن فایل FTP ({ex.GetType().Name}).", siteId);
            return (false, "خطا در خواندن فایل: " + ex.Message, null, 0);
        }
    }

    /// <summary>
    /// Write text content directly to a remote file
    /// </summary>
    public static async Task<(bool success, string message)> WriteFileAsync(string siteId, string remoteFilePath, string content)
    {
        if (IsSftp(siteId)) return await SftpService.WriteFileAsync(siteId, remoteFilePath, content);
        var (ok, msg, site) = ResolveSite(siteId);
        if (!ok || site is null) return (false, msg);

        try
        {
            using var cts = new CancellationTokenSource(TimeoutMs * 2);
            using var client = (await TransferMeasurement.Remote(() => OpenClientAsync(site.Ftp!, cts.Token))).Client;

            string targetPath = NormalizeRemotePath(remoteFilePath);
            byte[] bytes = Encoding.UTF8.GetBytes(content);

            var status = await TransferMeasurement.Remote(() => client.UploadBytes(bytes, targetPath, FtpRemoteExists.Overwrite, true, token: cts.Token));
            if (status == FtpStatus.Success) TransferMeasurement.Sent(bytes.LongLength);
            await TransferMeasurement.Remote(() => client.Disconnect());

            bool success = status == FtpStatus.Success;
            if (success)
            {
                ActivityLogger.Log("success", $"فایل {targetPath} ({bytes.Length} بایت) با موفقیت در هاست ذخیره شد.", siteId);
                return (true, "فایل با موفقیت در سرور ذخیره شد.");
            }
            return (false, $"پاسخ ناموفق از سرور: {status}");
        }
        catch (Exception ex)
        {
            ActivityLogger.Log("error", $"خطا در نوشتن فایل {remoteFilePath}: {ex.Message}", siteId);
            return (false, "خطا در ذخیره فایل روی سرور: " + ex.Message);
        }
    }

    /// <summary>
    /// Upload local file to remote server
    /// </summary>
    public static async Task<(bool success, string message)> UploadFileAsync(string siteId, string localFilePath, string remoteRelativePath)
    {
        if (IsSftp(siteId)) return await SftpService.UploadFileAsync(siteId, localFilePath, remoteRelativePath);
        var (ok, msg, site) = ResolveSite(siteId);
        if (!ok || site is null) return (false, msg);

        if (!File.Exists(localFilePath))
        {
            return (false, $"فایل مبدا محلی یافت نشد: {localFilePath}");
        }

        try
        {
            using var cts = new CancellationTokenSource(TimeoutMs * 4); // allow longer time for large uploads
            using var client = (await TransferMeasurement.Remote(() => OpenClientAsync(site.Ftp!, cts.Token))).Client;

            string targetPath = NormalizeRemotePath(remoteRelativePath);
            if (targetPath.EndsWith("/"))
            {
                targetPath += Path.GetFileName(localFilePath);
            }

            using var source = File.OpenRead(localFilePath);
            var status = await TransferMeasurement.Remote(() => client.UploadStream(source, targetPath, FtpRemoteExists.Overwrite, true, token: cts.Token));
            if (status == FtpStatus.Success) TransferMeasurement.Sent(source.Position);
            await TransferMeasurement.Remote(() => client.Disconnect());

            if (status == FtpStatus.Success)
            {
                ActivityLogger.Log("success", $"فایل {Path.GetFileName(localFilePath)} با موفقیت به {targetPath} آپلود شد.", siteId);
                return (true, "آپلود با موفقیت انجام شد.");
            }
            return (false, $"نتیجه آپلود: {status}");
        }
        catch (Exception ex)
        {
            ActivityLogger.Log("error", $"خطا در آپلود {localFilePath}: {ex.Message}", siteId);
            return (false, "خطا در آپلود فایل: " + ex.Message);
        }
    }

    /// <summary>
    /// Download remote file to local destination
    /// </summary>
    public static async Task<(bool success, string message, FtpDownloadResult? download)> DownloadFileAsync(string siteId, string remoteFilePath, string? targetLocalPath = null)
    {
        if (IsSftp(siteId)) return await SftpService.DownloadFileAsync(siteId, remoteFilePath, targetLocalPath);
        var (ok, msg, site) = ResolveSite(siteId);
        if (!ok || site is null) return (false, msg, null);

        try
        {
            using var cts = new CancellationTokenSource(TimeoutMs * 4);
            using var client = (await TransferMeasurement.Remote(() => OpenClientAsync(site.Ftp!, cts.Token))).Client;

            string targetRemote = NormalizeRemotePath(remoteFilePath);

            string destPath = targetLocalPath ?? "";
            if (string.IsNullOrWhiteSpace(destPath))
            {
                string downloadsDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                    "Downloads", "10XAgents");
                Directory.CreateDirectory(downloadsDir);
                string fileName = Path.GetFileName(targetRemote);
                destPath = Path.Combine(downloadsDir, fileName);
            }

            string? dir = Path.GetDirectoryName(destPath);
            if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
            {
                Directory.CreateDirectory(dir);
            }

            var status = await TransferMeasurement.Remote(() => client.DownloadFile(destPath, targetRemote, FtpLocalExists.Overwrite, token: cts.Token));
            await TransferMeasurement.Remote(() => client.Disconnect());

            if (status == FtpStatus.Success && File.Exists(destPath))
            {
                long length = new FileInfo(destPath).Length;
                TransferMeasurement.Received(length);
                string checksum;
                using (var stream = File.OpenRead(destPath))
                {
                    checksum = Convert.ToHexString(SHA256.HashData(stream));
                }

                ActivityLogger.Log("success", $"فایل {targetRemote} با موفقیت دانلود شد: {destPath} ({length} بایت)", siteId);
                return (true, "فایل با موفقیت دانلود شد.", new FtpDownloadResult
                {
                    ExportPath = destPath,
                    Bytes = length,
                    Sha256 = checksum
                });
            }
            return (false, $"نتیجه دانلود: {status}", null);
        }
        catch (Exception ex)
        {
            ActivityLogger.Log("error", $"خطا در دانلود فایل {remoteFilePath}: {ex.Message}", siteId);
            return (false, "خطا در دانلود فایل: " + ex.Message, null);
        }
    }

    /// <summary>
    /// Delete remote file or directory
    /// </summary>
    public static async Task<(bool success, string message)> DeleteAsync(string siteId, string remotePath, bool isDirectory = false)
    {
        if (IsSftp(siteId)) return await SftpService.DeleteAsync(siteId, remotePath, isDirectory);
        var (ok, msg, site) = ResolveSite(siteId);
        if (!ok || site is null) return (false, msg);

        try
        {
            using var cts = new CancellationTokenSource(TimeoutMs);
            using var client = (await TransferMeasurement.Remote(() => OpenClientAsync(site.Ftp!, cts.Token))).Client;

            string targetPath = NormalizeRemotePath(remotePath);
            if (isDirectory)
            {
                await TransferMeasurement.Remote(() => client.DeleteDirectory(targetPath, cts.Token));
            }
            else
            {
                await TransferMeasurement.Remote(() => client.DeleteFile(targetPath, cts.Token));
            }

            await TransferMeasurement.Remote(() => client.Disconnect());
            ActivityLogger.Log("warn", $"حذف {(isDirectory ? "پوشه" : "فایل")} {targetPath} از هاست انجام شد.", siteId);
            return (true, $"{(isDirectory ? "پوشه" : "فایل")} با موفقیت حذف شد.");
        }
        catch (Exception ex)
        {
            ActivityLogger.Log("error", $"خطا در حذف {remotePath}: {ex.Message}", siteId);
            return (false, "خطا در حذف از سرور: " + ex.Message);
        }
    }

    /// <summary>
    /// Create remote directory
    /// </summary>
    public static async Task<(bool success, string message)> CreateDirectoryAsync(string siteId, string remoteDir)
    {
        if (IsSftp(siteId)) return await SftpService.CreateDirectoryAsync(siteId, remoteDir);
        var (ok, msg, site) = ResolveSite(siteId);
        if (!ok || site is null) return (false, msg);

        try
        {
            using var cts = new CancellationTokenSource(TimeoutMs);
            using var client = (await TransferMeasurement.Remote(() => OpenClientAsync(site.Ftp!, cts.Token))).Client;

            string targetPath = NormalizeRemotePath(remoteDir);
            bool created = await TransferMeasurement.Remote(() => client.CreateDirectory(targetPath, cts.Token));
            await TransferMeasurement.Remote(() => client.Disconnect());

            ActivityLogger.Log("success", $"پوشه جدید {targetPath} در هاست ایجاد شد.", siteId);
            return (true, "پوشه با موفقیت ساخته شد.");
        }
        catch (Exception ex)
        {
            ActivityLogger.Log("error", $"خطا در ساخت پوشه {remoteDir}: {ex.Message}", siteId);
            return (false, "خطا در ساخت پوشه: " + ex.Message);
        }
    }
}
