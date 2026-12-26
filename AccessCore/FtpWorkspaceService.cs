using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using FluentFTP;
using FluentFTP.Exceptions;

namespace TenXAccess.Core;

public sealed class FtpReadResult
{
    public string RemotePath { get; set; } = string.Empty;
    public string Content { get; set; } = string.Empty;
    public long Bytes { get; set; }
    public string Sha256 { get; set; } = string.Empty;
}

public sealed class FtpMutationResult
{
    public string RemotePath { get; set; } = string.Empty;
    public long Bytes { get; set; }
    public string Sha256 { get; set; } = string.Empty;
    public bool Verified { get; set; }
    public bool WriteConfirmed { get; set; }
    public bool ContentMatched { get; set; }
    public bool UncertainState { get; set; }
    public bool Dispatched { get; set; }
    public string? OperationId { get; set; }
    public string? LockId { get; set; }
    public string? ObservedSha256 { get; set; }
    public long? ObservedBytes { get; set; }
    public bool PreviousExisted { get; set; }
    public string? PreviousSha256 { get; set; }
    public string? BackupPath { get; set; }
    public bool RolledBack { get; set; }
}

// Safety layer over the protocol clients. File writes preserve the previous
// remote bytes locally and prove the new bytes by downloading them again.
// FTP/FTPS mutations reuse a single authenticated session with resumable staged
// uploads and automatic transient reconnects instead of opening 4-6 connections.
public static class FtpWorkspaceService
{
    private const int MaxEditableBytes = 4 * 1024 * 1024;
    private static string AccessRoot => Path.GetDirectoryName(SiteManager.ConfigFilePath)!;

    private static string FileName(string remotePath)
    {
        string value = remotePath.TrimEnd('/');
        int slash = value.LastIndexOf('/');
        return slash >= 0 ? value[(slash + 1)..] : value;
    }

    private static string Parent(string remotePath)
    {
        string value = FtpService.NormalizeRemotePath(remotePath).TrimEnd('/');
        int slash = value.LastIndexOf('/');
        return slash <= 0 ? "/" : value[..slash];
    }

    private static string HashBytes(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();

    private static async Task<string> HashFileAsync(string file)
    {
        await using var stream = File.OpenRead(file);
        return Convert.ToHexString(await SHA256.HashDataAsync(stream)).ToLowerInvariant();
    }

    private static string OperationFile(string bucket, string siteId, string remotePath, string suffix)
    {
        string safeSite = new(siteId.Where(c => char.IsLetterOrDigit(c) || c is '-' or '_').ToArray());
        string name = FileName(remotePath);
        string safeName = new(name.Select(c => Path.GetInvalidFileNameChars().Contains(c) ? '_' : c).ToArray());
        if (string.IsNullOrWhiteSpace(safeName)) safeName = "remote-file";
        string pathHash = HashBytes(Encoding.UTF8.GetBytes(FtpService.NormalizeRemotePath(remotePath)))[..12];
        string folder = Path.Combine(AccessRoot, bucket, safeSite, DateTime.UtcNow.ToString("yyyyMMdd"));
        Directory.CreateDirectory(folder);
        return Path.Combine(folder, $"{DateTime.UtcNow:HHmmssfff}-{Guid.NewGuid():N}-{pathHash}-{safeName}{suffix}");
    }

    private static async Task<(bool success, string message, bool exists, bool directory)> ExistsAsync(string siteId, string remotePath)
    {
        string target = FtpService.NormalizeRemotePath(remotePath);
        var (ok, message, items) = await FtpService.ListDirectoryAsync(siteId, Parent(target));
        if (!ok || items == null) return (false, message, false, false);
        var item = items.FirstOrDefault(entry =>
            string.Equals(FtpService.NormalizeRemotePath(entry.FullPath).TrimEnd('/'), target.TrimEnd('/'), StringComparison.Ordinal));
        return (true, string.Empty, item != null, item?.IsDirectory == true);
    }

    private static async Task<(bool success, string message, string? path, string? sha256)> BackupIfPresentAsync(string siteId, string remotePath)
    {
        var state = await ExistsAsync(siteId, remotePath);
        if (!state.success) return (false, state.message, null, null);
        if (!state.exists) return (true, string.Empty, null, null);
        if (state.directory) return (false, "مسیر مقصد یک پوشه است و نمی‌توان فایل را روی آن نوشت.", null, null);

        string backup = OperationFile("backups", siteId, remotePath, ".bak");
        var (ok, message, download) = await FtpService.DownloadFileAsync(siteId, remotePath, backup);
        if (!ok || download == null) return (false, "پشتیبان‌گیری پیش از تغییر ناموفق بود: " + message, null, null);
        return (true, string.Empty, backup, download.Sha256.ToLowerInvariant());
    }

    private static async Task<(bool success, string message, long bytes, string sha256)> VerifyRemoteAsync(string siteId, string remotePath)
    {
        string temp = OperationFile("verification", siteId, remotePath, ".verify");
        try
        {
            var (ok, message, download) = await FtpService.DownloadFileAsync(siteId, remotePath, temp);
            if (!ok || download == null) return (false, "خواندن مجدد فایل از هاست ناموفق بود: " + message, 0, string.Empty);
            return (true, string.Empty, download.Bytes, download.Sha256.ToLowerInvariant());
        }
        finally { try { if (File.Exists(temp)) File.Delete(temp); } catch { } }
    }

    public static async Task<(bool success, string message, FtpReadResult? file)> ReadTextAsync(string siteId, string remotePath, int maxBytes = MaxEditableBytes)
    {
        int limit = Math.Clamp(maxBytes, 1, MaxEditableBytes);
        var (ok, message, content, size) = await FtpService.ReadFileAsync(siteId, remotePath, limit);
        if (!ok || content == null) return (false, message, null);
        byte[] bytes = Encoding.UTF8.GetBytes(content);
        return (true, message, new FtpReadResult
        {
            RemotePath = FtpService.NormalizeRemotePath(remotePath), Content = content,
            Bytes = size, Sha256 = HashBytes(bytes)
        });
    }

    private static string Target(string raw)
    {
        string path = FtpService.NormalizeRemotePath(raw).TrimEnd('/');
        if (path.Length is < 2 or > 512 || path.Any(char.IsControl) || path.Split('/').Any(s => s is "." or ".."))
            throw new InvalidDataException("مسیر مقصد معتبر نیست.");
        return path;
    }

    internal static async Task<string?> ObserveAsync(string siteId, string path)
    {
        var state = await ExistsAsync(siteId, Target(path));
        if (!state.success) return null;
        if (!state.exists) return "absent";
        if (state.directory) return "directory";
        var readback = await VerifyRemoteAsync(siteId, Target(path));
        return readback.success ? readback.sha256 : null;
    }

    private static async Task<(bool success, string message, FtpMutationResult? result)> MutateAsync(
        string siteId, string remotePath, string kind, string? operationId,
        Func<TransferGuard, string, Task<(bool success, string message, FtpMutationResult? result)>> perform)
    {
        TransferGuard? guard = null;
        try
        {
            string target = Target(remotePath);
            guard = SiteManager.OpenTransfer(siteId);
            guard.Prepare(target, kind, operationId);
            var outcome = await perform(guard, target);
            var result = outcome.result ?? new FtpMutationResult { RemotePath = guard.Current!.RemotePath };
            result.OperationId = guard.Current!.OperationId;
            result.Dispatched = guard.Dispatched;
            result.WriteConfirmed = guard.Acknowledged;
            result.Verified = outcome.success && result.Verified && guard.Acknowledged;
            result.UncertainState = guard.Dispatched && !result.Verified;
            if (result.Verified)
                guard.Complete(result.ObservedSha256 ?? result.Sha256);
            else if (result.UncertainState)
                result.LockId = guard.Current.LockId;
            return (result.Verified, outcome.message, result);
        }
        catch (Exception ex)
        {
            bool sent = guard?.Dispatched == true;
            return (false, sent ? "نتیجهٔ عملیات نامشخص است. مقصد تا بررسی قفل می‌ماند."
                : ex is IOException or InvalidDataException ? ex.Message : "عملیات پیش از تغییر مقصد متوقف شد.",
                new FtpMutationResult { RemotePath = guard?.Current?.RemotePath ?? remotePath,
                    OperationId = guard?.Current?.OperationId ?? operationId, LockId = sent ? guard?.Current?.LockId : null,
                    Dispatched = sent, WriteConfirmed = guard?.Acknowledged == true, UncertainState = sent });
        }
        finally { guard?.Dispose(); }
    }

    // Reuses a single FTP/FTPS connection across pre-check, backup, staged resumable upload,
    // rename and readback. Retry staging only. Never replay an uncertain rename.
    private static async Task<(bool success, string message, FtpMutationResult? result)> UploadVerifiedFtpSessionAsync(
        string siteId, string localPath, string remotePath, string? expectedSha256, TransferGuard guard)
    {
        var (ok, msg, site) = FtpService.ResolveFtpSite(siteId);
        if (!ok || site?.Ftp == null) return (false, msg, null);

        string target = FtpService.NormalizeRemotePath(remotePath);
        string localHash = await HashFileAsync(localPath);
        long localBytes = new FileInfo(localPath).Length;
        string parent = Parent(target);
        string stagePrefix = parent == "/" ? "" : parent;
        string stagePath = $"{stagePrefix}/.10xagents-{Guid.NewGuid().ToString("N")[..12]}.part";

        using var overallCts = new CancellationTokenSource(FtpService.TransferTimeout(localBytes * 2));
        var ct = overallCts.Token;

        AsyncFtpClient? client = null;
        async Task<AsyncFtpClient> EnsureConnectedAsync()
        {
            if (client != null && client.IsConnected) return client;
            await FtpService.SafeDisconnectAsync(client);
            client = (await TransferMeasurement.Remote(() => FtpService.OpenSessionAsync(site.Ftp!, ct))).Client;
            return client;
        }

        async Task<T> RunStepAsync<T>(int maxAttempts, Func<AsyncFtpClient, Task<T>> step)
        {
            Exception? lastError = null;
            for (int attempt = 0; attempt < maxAttempts; attempt++)
            {
                try
                {
                    var active = await EnsureConnectedAsync();
                    return await step(active);
                }
                catch (Exception ex) when ((!guard.Dispatched || guard.Acknowledged) && attempt + 1 < maxAttempts && FtpService.IsTransientError(ex, ct))
                {
                    lastError = ex;
                    await FtpService.SafeDisconnectAsync(client);
                    client = null;
                    await Task.Delay(FtpService.RetryDelay(attempt), ct);
                }
            }
            throw lastError ?? new IOException("عملیات FTP پس از چند تلاش ناموفق بود.");
        }

        string? backupPath = null;
        string? backupSha = null;
        int originalMode = -1;
        bool stageTouched = false;
        string verifyTemp = OperationFile("verification", siteId, target, ".verify");
        string stageVerifyTemp = OperationFile("verification", siteId, target, ".stage");

        try
        {
            // Step 1: Check existence and directory guard on the shared session
            var state = await RunStepAsync(FtpService.MetadataAttempts, c => FtpService.CheckRemotePathOnClientAsync(c, target, ct));
            if (state.isDirectory)
            {
                if (!string.IsNullOrWhiteSpace(expectedSha256) && !string.Equals(expectedSha256, "absent", StringComparison.OrdinalIgnoreCase))
                    return (false, "فایل از زمان بازشدن ویرایشگر حذف یا جابه‌جا شده است.", null);
                return (false, "مسیر مقصد یک پوشه است و نمی‌توان فایل را روی آن نوشت.", null);
            }

            if (!string.IsNullOrWhiteSpace(expectedSha256))
            {
                if (string.Equals(expectedSha256, "absent", StringComparison.OrdinalIgnoreCase))
                {
                    if (state.exists)
                        return (false, "فایل در فاصلهٔ بازکردن فرم ایجاد شده است؛ برای جلوگیری از بازنویسی، ابتدا پوشه را تازه‌خوانی کنید.", null);
                }
                else if (!state.exists)
                {
                    return (false, "فایل از زمان بازشدن ویرایشگر حذف یا جابه‌جا شده است.", null);
                }
            }

            // Step 2: Single-pass backup download (also validates expectedSha256 with zero extra roundtrips!)
            if (state.exists)
            {
                backupPath = OperationFile("backups", siteId, target, ".bak");
                string backupPartial = backupPath + ".partial";
                try
                {
                    var dl = await RunStepAsync(FtpService.TransferAttempts, async c =>
                    {
                        try { originalMode = await c.GetChmod(target, ct); } catch { originalMode = -1; }
                        return await FtpService.StreamDownloadOnClientAsync(c, target, backupPartial, ct);
                    });
                    File.Move(backupPartial, backupPath, overwrite: true);
                    backupSha = dl.Sha256;
                }
                catch (Exception ex)
                {
                    try { if (File.Exists(backupPartial)) File.Delete(backupPartial); } catch { }
                    return (false, "پشتیبان‌گیری پیش از تغییر ناموفق بود: " + FtpService.DescribeError(ex), null);
                }

                if (!string.IsNullOrWhiteSpace(expectedSha256) &&
                    !string.Equals(expectedSha256, "absent", StringComparison.OrdinalIgnoreCase) &&
                    !string.Equals(backupSha, expectedSha256, StringComparison.OrdinalIgnoreCase))
                {
                    try { if (File.Exists(backupPath)) File.Delete(backupPath); } catch { }
                    return (false, "فایل روی هاست پس از بازشدن ویرایشگر تغییر کرده است؛ تغییرات شما ارسال نشد. فایل را دوباره باز کنید.", null);
                }
            }

            // Step 3: Staged resumable atomic upload on the same session

            await RunStepAsync(FtpService.TransferAttempts, async c =>
            {
                await FtpService.EnsureParentDirectoryAsync(c, target, ct);
                stageTouched = true;
                bool resumed = await FtpService.StreamUploadOnClientAsync(c, localPath, stagePath, localBytes, allowResume: true, ct);

                long stagedSize = -1;
                try { stagedSize = await TransferMeasurement.Remote(() => c.GetFileSize(stagePath, -1, ct)); }
                catch { stagedSize = -1; }

                if (stagedSize >= 0 && stagedSize != localBytes)
                {
                    try { await c.DeleteFile(stagePath, ct); } catch { }
                    throw new IOException($"حجم فایل موقت ({stagedSize}) با فایل مبدا ({localBytes}) برابر نیست.");
                }

                // If resumed across a drop, verify full staged SHA-256 BEFORE touching the live file.
                if (resumed)
                {
                    if (File.Exists(stageVerifyTemp)) File.Delete(stageVerifyTemp);
                    var stagedCheck = await FtpService.StreamDownloadOnClientAsync(c, stagePath, stageVerifyTemp, ct);
                    if (stagedCheck.Bytes != localBytes || !string.Equals(stagedCheck.Sha256, localHash, StringComparison.OrdinalIgnoreCase))
                    {
                        try { await c.DeleteFile(stagePath, ct); } catch { }
                        throw new IOException("فایل موقت ادامه‌یافته با SHA-256 مبدا تطابق نداشت؛ انتقال از ابتدا تکرار می‌شود.");
                    }
                }

                if (originalMode is 644 or 640 or 664 or 600 or 755)
                {
                    try { await c.SetFilePermissions(stagePath, originalMode, ct); } catch { }
                }

                // Re-check the destination after staging, including changes by other writers.
                var latest = await FtpService.CheckRemotePathOnClientAsync(c, target, ct);
                if (latest.isDirectory || latest.exists != state.exists)
                    throw new InvalidDataException("وضعیت مقصد پیش از ثبت نهایی تغییر کرد.");
                if (latest.exists)
                {
                    File.Delete(stageVerifyTemp);
                    var check = await FtpService.StreamDownloadOnClientAsync(c, target, stageVerifyTemp, ct);
                    if (!string.Equals(check.Sha256, backupSha, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException("محتوای مقصد پس از پشتیبان‌گیری تغییر کرد.");
                }
                guard.Dispatch();
                await TransferMeasurement.Remote(() => c.Rename(stagePath, target, ct));
                guard.Acknowledge();
                stageTouched = false;
                return true;
            });

            // Step 4: Readback verification on the same open session (resumes partial verifyTemp on mid-stream drop)
            bool match = false;
            string? observed = null;
            long? observedBytes = null;
            try
            {
                if (File.Exists(verifyTemp)) File.Delete(verifyTemp);
                var verify = await RunStepAsync(FtpService.TransferAttempts, c =>
                    FtpService.StreamDownloadOnClientAsync(c, target, verifyTemp, ct));
                observed = verify.Sha256.ToLowerInvariant();
                observedBytes = verify.Bytes;
                match = verify.Bytes == localBytes && string.Equals(verify.Sha256, localHash, StringComparison.OrdinalIgnoreCase);
            }
            catch
            {
                match = false;
            }

            var result = new FtpMutationResult
            {
                RemotePath = target,
                Bytes = localBytes,
                Sha256 = localHash,
                Verified = match, ContentMatched = match, ObservedSha256 = observed, ObservedBytes = observedBytes,
                PreviousExisted = backupPath != null,
                PreviousSha256 = backupSha,
                BackupPath = backupPath
            };

            if (match)
            {
                ActivityLogger.Log("success", $"نوشتن و readback فایل {target} با SHA-256 برابر تأیید شد.", siteId,
                    details: new { result.Bytes, result.Sha256, result.BackupPath, atomic = true });
                return (true, "فایل نوشته شد و خواندن مجدد بایت‌ها تطابق کامل داشت.", result);
            }

            return (false, "بایت‌های مقصد تأیید نشد. نسخهٔ پشتیبان نگهداری شد و مقصد قفل ماند.", result);
        }
        catch (Exception ex)
        {
            if (guard.Dispatched)
            {
                // Even a matching readback is not an acknowledgement of this write.
                var check = await VerifyRemoteAsync(siteId, target);
                return (false, "تأیید ارسال دریافت نشد. مقصد برای بررسی قفل ماند.", new FtpMutationResult
                {
                    RemotePath = target, Bytes = localBytes, Sha256 = localHash, PreviousSha256 = backupSha,
                    PreviousExisted = backupPath != null, BackupPath = backupPath,
                    ObservedSha256 = check.success ? check.sha256 : null, ObservedBytes = check.success ? check.bytes : null,
                    ContentMatched = check.success && check.bytes == localBytes && check.sha256 == localHash
                });
            }
            return (false, "خطا در آپلود فایل: " + FtpService.DescribeError(ex), null);
        }
        finally
        {
            if (stageTouched)
            {
                try
                {
                    using var cleanCts = new CancellationTokenSource(TimeSpan.FromSeconds(15));
                    var active = client != null && client.IsConnected ? client : (await FtpService.OpenSessionAsync(site.Ftp!, cleanCts.Token)).Client;
                    client = active;
                    if (await active.FileExists(stagePath, cleanCts.Token))
                        await active.DeleteFile(stagePath, cleanCts.Token);
                }
                catch { }
            }
            await FtpService.SafeDisconnectAsync(client);
            try { if (File.Exists(verifyTemp)) File.Delete(verifyTemp); } catch { }
            try { if (File.Exists(stageVerifyTemp)) File.Delete(stageVerifyTemp); } catch { }
        }
    }

    public static Task<(bool success, string message, FtpMutationResult? result)> UploadVerifiedAsync(
        string siteId, string localPath, string remotePath, string? expectedSha256 = null, string? operationId = null, string? expectedContentSha256 = null)
        => MutateAsync(siteId, remotePath, "upload", operationId, (guard, target) =>
            UploadCoreAsync(siteId, localPath, target, expectedSha256, guard, expectedContentSha256));

    private static async Task<(bool success, string message, FtpMutationResult? result)> UploadCoreAsync(
        string siteId, string localPath, string target, string? expectedSha256, TransferGuard guard, string? expectedContentSha256 = null)
    {
        if (!Path.IsPathFullyQualified(localPath) || !File.Exists(localPath))
            return (false, "فایل محلی معتبر و قابل خواندن نیست.", null);
        // Keep the input stable during hashing, staging and final readback.
        await using var stable = File.OpenRead(localPath);
        if (expectedContentSha256 != null &&
            !string.Equals(await HashFileAsync(localPath), expectedContentSha256, StringComparison.OrdinalIgnoreCase))
            return (false, "فایل محلی پیش از ارسال تغییر کرده است.", null);
        if (!FtpService.IsSftpSite(siteId))
            return await UploadVerifiedFtpSessionAsync(siteId, localPath, target, expectedSha256, guard);

        string localHash = await HashFileAsync(localPath);
        long localBytes = stable.Length;
        var backup = await BackupIfPresentAsync(siteId, target);
        if (!backup.success) return (false, backup.message, null);
        if (!string.IsNullOrEmpty(expectedSha256) &&
            !string.Equals(backup.sha256 ?? "absent", expectedSha256, StringComparison.OrdinalIgnoreCase))
            return (false, "مقصد پیش از ارسال تغییر کرده است.", null);

        var (uploaded, uploadMessage) = await SftpService.UploadFileAsync(siteId, localPath, target, guard, backup.sha256);
        if (!guard.Dispatched) return (false, uploadMessage, null);
        var verify = await VerifyRemoteAsync(siteId, target);
        bool match = verify.success && verify.bytes == localBytes && string.Equals(verify.sha256, localHash, StringComparison.OrdinalIgnoreCase);
        var result = new FtpMutationResult
        {
            RemotePath = target, Bytes = localBytes, Sha256 = localHash, Verified = uploaded && match,
            ContentMatched = match, ObservedSha256 = verify.success ? verify.sha256 : null, ObservedBytes = verify.success ? verify.bytes : null,
            PreviousExisted = backup.path != null, PreviousSha256 = backup.sha256, BackupPath = backup.path
        };
        return (result.Verified, result.Verified ? "فایل نوشته شد و خواندن مجدد بایت‌ها تطابق کامل داشت."
            : "تأیید ارسال و تطابق بایت‌ها کامل نیست. مقصد تا بررسی قفل است.", result);
    }

    public static async Task<(bool success, string message, FtpMutationResult? result)> WriteTextVerifiedAsync(string siteId, string remotePath, string content, string? expectedSha256 = null, string? operationId = null)
    {
        byte[] bytes = new UTF8Encoding(false).GetBytes(content);
        if (bytes.Length > MaxEditableBytes) return (false, "فایل متنی از سقف ۴ مگابایت ویرایش مستقیم بزرگ‌تر است؛ از آپلود فایل استفاده کنید.", null);

        string temp = OperationFile("staging", siteId, remotePath, ".upload");
        try
        {
            await File.WriteAllBytesAsync(temp, bytes);
            return await MutateAsync(siteId, remotePath, "write", operationId,
                (guard, target) => UploadCoreAsync(siteId, temp, target, expectedSha256, guard));
        }
        finally { try { if (File.Exists(temp)) File.Delete(temp); } catch { } }
    }

    public static Task<(bool success, string message, FtpDownloadResult? download)> DownloadAsync(string siteId, string remotePath, string? localPath = null)
        => FtpService.DownloadFileAsync(siteId, remotePath, localPath);

    public static Task<(bool success, string message, FtpMutationResult? result)> DeleteWithBackupAsync(
        string siteId, string remotePath, bool isDirectory, string? expectedSha256 = null, string? operationId = null)
        => MutateAsync(siteId, remotePath, "delete", operationId, (guard, target) =>
            DeleteCoreAsync(siteId, target, isDirectory, expectedSha256, guard));

    private static async Task<(bool success, string message, FtpMutationResult? result)> DeleteCoreAsync(
        string siteId, string target, bool isDirectory, string? expectedSha256, TransferGuard guard)
    {
        if (isDirectory && !string.IsNullOrEmpty(expectedSha256) && expectedSha256 != "directory")
            return (false, "نوع مقصد تغییر کرده است.", null);
        if (!FtpService.IsSftpSite(siteId))
        {
            var (ok, msg, site) = FtpService.ResolveFtpSite(siteId);
            if (!ok || site?.Ftp == null) return (false, msg, null);

            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(180));
            var ct = cts.Token;
            AsyncFtpClient? client = null;
            try
            {
                client = (await TransferMeasurement.Remote(() => FtpService.OpenSessionAsync(site.Ftp!, ct))).Client;
                var state = await FtpService.CheckRemotePathOnClientAsync(client, target, ct);
                if (!state.exists) return (false, "مسیر روی هاست یافت نشد.", null);
                if (state.isDirectory != isDirectory) return (false, "نوع فایل/پوشه با درخواست حذف تطابق ندارد.", null);

                string? backupPath = null, backupSha = null;
                long bytes = 0;
                if (isDirectory)
                {
                    var items = await TransferMeasurement.Remote(() => client.GetListing(target, FtpListOption.Auto, ct));
                    if (items.Length != 0) return (false, "برای جلوگیری از حذف ناخواسته، فقط پوشهٔ خالی از این رابط حذف می‌شود.", null);
                    guard.DispatchDelete(target);
                    // FluentFTP.DeleteDirectory recursively deletes newly added children.
                    var reply = await TransferMeasurement.Remote(() => client.Execute("RMD " + target, ct));
                    if (!reply.Success) return (false, "حذف پوشه تأیید نشد.", null);
                    guard.Acknowledge();
                }
                else
                {
                    backupPath = OperationFile("backups", siteId, target, ".bak");
                    var dl = await FtpService.StreamDownloadOnClientAsync(client, target, backupPath, ct);
                    backupSha = dl.Sha256;
                    bytes = dl.Bytes;
                    if (!string.IsNullOrEmpty(expectedSha256) && !string.Equals(expectedSha256, backupSha, StringComparison.OrdinalIgnoreCase))
                        return (false, "فایل پیش از حذف تغییر کرده است.", null);
                    guard.DispatchDelete(target);
                    await TransferMeasurement.Remote(() => client.DeleteFile(target, ct));
                    guard.Acknowledge();
                }

                var after = await TransferMeasurement.Remote(() => client.GetListing(Parent(target), FtpListOption.Auto, ct));
                if (after.Any(item => item.Name == FileName(target))) return (false, "حذف ارسال شد اما نبودن مسیر در readback تأیید نشد.", null);

                ActivityLogger.Log("warn", $"حذف {(isDirectory ? "پوشه" : "فایل")} {target} از هاست انجام شد.", siteId);
                var result = new FtpMutationResult { RemotePath = target, Bytes = bytes, PreviousExisted = true, PreviousSha256 = backupSha, BackupPath = backupPath, Verified = true, ContentMatched = true, ObservedSha256 = "absent" };
                return (true, isDirectory ? "پوشهٔ خالی حذف و نبودن آن تأیید شد." : "فایل پس از پشتیبان‌گیری حذف و نبودن آن تأیید شد.", result);
            }
            catch (Exception ex)
            {
                string reason = FtpService.DescribeError(ex);
                ActivityLogger.Log("error", $"خطا در حذف {target}: {reason}", siteId);
                return (false, "خطا در حذف از سرور: " + reason, null);
            }
            finally
            {
                await FtpService.SafeDisconnectAsync(client);
            }
        }

        var sftpState = await ExistsAsync(siteId, target);
        if (!sftpState.success) return (false, sftpState.message, null);
        if (!sftpState.exists) return (false, "مسیر روی هاست یافت نشد.", null);
        if (sftpState.directory != isDirectory) return (false, "نوع فایل/پوشه با درخواست حذف تطابق ندارد.", null);

        string? sftpBackupPath = null, sftpBackupSha = null;
        long sftpBytes = 0;
        if (isDirectory)
        {
            var (ok, message, items) = await FtpService.ListDirectoryAsync(siteId, target);
            if (!ok) return (false, message, null);
            if ((items?.Count ?? 0) != 0) return (false, "برای جلوگیری از حذف ناخواسته، فقط پوشهٔ خالی از این رابط حذف می‌شود.", null);
        }
        else
        {
            var backup = await BackupIfPresentAsync(siteId, target);
            if (!backup.success || backup.path == null) return (false, backup.message, null);
            sftpBackupPath = backup.path; sftpBackupSha = backup.sha256; sftpBytes = new FileInfo(sftpBackupPath).Length;
        }

        if (!isDirectory && !string.IsNullOrEmpty(expectedSha256) && !string.Equals(expectedSha256, sftpBackupSha, StringComparison.OrdinalIgnoreCase))
            return (false, "فایل پیش از حذف تغییر کرده است.", null);
        var (deleted, deleteMessage) = await SftpService.DeleteAsync(siteId, target, isDirectory, guard);
        if (!deleted) return (false, deleteMessage, null);
        var verify = await ExistsAsync(siteId, target);
        if (!verify.success || verify.exists) return (false, "حذف ارسال شد اما نبودن مسیر در readback تأیید نشد.", null);
        var sftpResult = new FtpMutationResult { RemotePath = target, Bytes = sftpBytes, PreviousExisted = true, PreviousSha256 = sftpBackupSha, BackupPath = sftpBackupPath, Verified = true, ContentMatched = true, ObservedSha256 = "absent" };
        return (true, isDirectory ? "پوشهٔ خالی حذف و نبودن آن تأیید شد." : "فایل پس از پشتیبان‌گیری حذف و نبودن آن تأیید شد.", sftpResult);
    }

    public static async Task<(bool success, string message)> CreateDirectoryVerifiedAsync(string siteId, string remotePath)
    {
        var outcome = await CreateDirectoryReceiptAsync(siteId, remotePath);
        return (outcome.success, outcome.message);
    }

    internal static Task<(bool success, string message, FtpMutationResult? result)> CreateDirectoryReceiptAsync(
        string siteId, string remotePath, string? expectedSha256 = null, string? operationId = null)
        => MutateAsync(siteId, remotePath, "mkdir", operationId, async (guard, target) =>
        {
            if (!string.IsNullOrEmpty(expectedSha256) && expectedSha256 != "absent")
                return (false, "انتظار مقصد برای ایجاد پوشه باید absent باشد.", null);
            var (ok, message) = await CreateDirectoryCoreAsync(siteId, target, guard);
            return (ok, message, new FtpMutationResult { RemotePath = target, Verified = ok, ContentMatched = ok,
                ObservedSha256 = ok ? "directory" : null });
        });

    private static async Task<(bool success, string message)> CreateDirectoryCoreAsync(string siteId, string target, TransferGuard guard)
    {
        if (!FtpService.IsSftpSite(siteId))
        {
            var (ok, msg, site) = FtpService.ResolveFtpSite(siteId);
            if (!ok || site?.Ftp == null) return (false, msg);

            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(120));
            var ct = cts.Token;
            AsyncFtpClient? client = null;
            try
            {
                client = (await TransferMeasurement.Remote(() => FtpService.OpenSessionAsync(site.Ftp!, ct))).Client;
                var before = await FtpService.CheckRemotePathOnClientAsync(client, target, ct);
                if (before.exists) return (false, "این مسیر از قبل وجود دارد.");
                guard.Dispatch();
                if (!await TransferMeasurement.Remote(() => client.CreateDirectory(target, ct)))
                    return (false, "ایجاد پوشه تأیید نشد.");
                guard.Acknowledge();
                var after = await FtpService.CheckRemotePathOnClientAsync(client, target, ct);
                if (after.exists && after.isDirectory)
                {
                    ActivityLogger.Log("success", $"پوشه جدید {target} در هاست ایجاد شد.", siteId);
                    return (true, "پوشه ساخته شد و در readback دیده شد.");
                }
                return (false, "ساخت پوشه ارسال شد اما در readback تأیید نشد.");
            }
            catch (Exception ex)
            {
                string reason = FtpService.DescribeError(ex);
                ActivityLogger.Log("error", $"خطا در ساخت پوشه {target}: {reason}", siteId);
                return (false, "خطا در ساخت پوشه: " + reason);
            }
            finally
            {
                await FtpService.SafeDisconnectAsync(client);
            }
        }

        var beforeSftp = await ExistsAsync(siteId, target);
        if (!beforeSftp.success) return (false, beforeSftp.message);
        if (beforeSftp.exists) return (false, "این مسیر از قبل وجود دارد.");
        var created = await SftpService.CreateDirectoryAsync(siteId, target, guard);
        if (!created.success) return created;
        var afterSftp = await ExistsAsync(siteId, target);
        return afterSftp.success && afterSftp.exists && afterSftp.directory
            ? (true, "پوشه ساخته شد و در readback دیده شد.")
            : (false, "ساخت پوشه ارسال شد اما در readback تأیید نشد.");
    }

    public static Task<(bool success, string message, FtpMutationResult? result)> CopyFileAsync(
        string siteId, string sourcePath, string destinationPath, string? expectedSha256 = null,
        string? operationId = null, string? expectedSourceSha256 = null)
        => CopyOrMoveAsync(siteId, sourcePath, destinationPath, expectedSha256, operationId, expectedSourceSha256, false);

    public static Task<(bool success, string message, FtpMutationResult? result)> MoveFileAsync(
        string siteId, string sourcePath, string destinationPath, string? expectedSha256 = null,
        string? operationId = null, string? expectedSourceSha256 = null)
        => CopyOrMoveAsync(siteId, sourcePath, destinationPath, expectedSha256, operationId, expectedSourceSha256, true);

    private static Task<(bool success, string message, FtpMutationResult? result)> CopyOrMoveAsync(
        string siteId, string sourcePath, string destinationPath, string? expectedSha256,
        string? operationId, string? expectedSourceSha256, bool move)
        => MutateAsync(siteId, destinationPath, move ? "move" : "copy", operationId, async (guard, destination) =>
        {
            string source = Target(sourcePath);
            if (source == destination) return (false, "مسیر مبدأ و مقصد یکسان است.", null);
            guard.BindSource(source);
            string temp = OperationFile("staging", siteId, source, ".copy");
            try
            {
                var download = await FtpService.DownloadFileAsync(siteId, source, temp);
                if (!download.success || download.download == null) return (false, download.message, null);
                string sourceHash = download.download.Sha256.ToLowerInvariant();
                if (!string.IsNullOrEmpty(expectedSourceSha256) &&
                    !string.Equals(sourceHash, expectedSourceSha256, StringComparison.OrdinalIgnoreCase))
                    return (false, "مبدأ تغییر کرده است.", null);
                var copy = await UploadCoreAsync(siteId, temp, destination, expectedSha256, guard);
                if (!move || !copy.success || copy.result == null) return copy;
                var removed = await DeleteCoreAsync(siteId, source, false, sourceHash, guard);
                if (!removed.success) return (false, "مقصد کپی شد اما حذف مبدأ تأیید نشد.", removed.result);
                return (true, "کپی مقصد و حذف مبدأ تأیید شدند.", copy.result);
            }
            finally { try { File.Delete(temp); } catch { } }
        });
}
