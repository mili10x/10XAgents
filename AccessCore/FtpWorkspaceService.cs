using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;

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
    public bool PreviousExisted { get; set; }
    public string? PreviousSha256 { get; set; }
    public string? BackupPath { get; set; }
    public bool RolledBack { get; set; }
}

// Safety layer over the protocol clients. File writes preserve the previous
// remote bytes locally and prove the new bytes by downloading them again.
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
        return Path.Combine(folder, $"{DateTime.UtcNow:HHmmssfff}-{pathHash}-{safeName}{suffix}");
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

    public static async Task<(bool success, string message, FtpMutationResult? result)> UploadVerifiedAsync(string siteId, string localPath, string remotePath)
    {
        if (!Path.IsPathFullyQualified(localPath) || !File.Exists(localPath))
            return (false, "فایل محلی معتبر و قابل خواندن نیست.", null);
        string target = FtpService.NormalizeRemotePath(remotePath);
        string localHash = await HashFileAsync(localPath);
        long localBytes = new FileInfo(localPath).Length;
        var backup = await BackupIfPresentAsync(siteId, target);
        if (!backup.success) return (false, backup.message, null);

        var (uploaded, uploadMessage) = await FtpService.UploadFileAsync(siteId, localPath, target);
        if (!uploaded) return (false, uploadMessage, null);
        var verify = await VerifyRemoteAsync(siteId, target);
        bool match = verify.success && verify.bytes == localBytes && string.Equals(verify.sha256, localHash, StringComparison.OrdinalIgnoreCase);
        var result = new FtpMutationResult
        {
            RemotePath = target, Bytes = localBytes, Sha256 = localHash, Verified = match,
            PreviousExisted = backup.path != null, PreviousSha256 = backup.sha256, BackupPath = backup.path
        };
        if (match)
        {
            ActivityLogger.Log("success", $"نوشتن و readback فایل {target} با SHA-256 برابر تأیید شد.", siteId,
                details: new { result.Bytes, result.Sha256, result.BackupPath });
            return (true, "فایل نوشته شد و خواندن مجدد بایت‌ها تطابق کامل داشت.", result);
        }

        if (backup.path != null)
        {
            var (restored, _) = await FtpService.UploadFileAsync(siteId, backup.path, target);
            var restoredVerify = restored ? await VerifyRemoteAsync(siteId, target) : (false, string.Empty, 0L, string.Empty);
            result.RolledBack = restoredVerify.Item1 && string.Equals(restoredVerify.Item4, backup.sha256, StringComparison.OrdinalIgnoreCase);
        }
        else
        {
            var (removed, _) = await FtpService.DeleteAsync(siteId, target, false);
            result.RolledBack = removed;
        }
        ActivityLogger.Log("error", $"readback فایل {target} با ورودی تطابق نداشت؛ rollback={result.RolledBack}.", siteId);
        return (false, result.RolledBack
            ? "readback با ورودی تطابق نداشت؛ نسخهٔ قبلی با موفقیت بازگردانی شد."
            : "readback با ورودی تطابق نداشت و بازگردانی نیز تأیید نشد؛ فایل نیازمند بررسی فوری است.", result);
    }

    public static async Task<(bool success, string message, FtpMutationResult? result)> WriteTextVerifiedAsync(string siteId, string remotePath, string content, string? expectedSha256 = null)
    {
        byte[] bytes = new UTF8Encoding(false).GetBytes(content);
        if (bytes.Length > MaxEditableBytes) return (false, "فایل متنی از سقف ۴ مگابایت ویرایش مستقیم بزرگ‌تر است؛ از آپلود فایل استفاده کنید.", null);
        if (!string.IsNullOrWhiteSpace(expectedSha256))
        {
            var state = await ExistsAsync(siteId, remotePath);
            if (!state.success) return (false, state.message, null);
            if (string.Equals(expectedSha256, "absent", StringComparison.OrdinalIgnoreCase))
            {
                if (state.exists) return (false, "فایل در فاصلهٔ بازکردن فرم ایجاد شده است؛ برای جلوگیری از بازنویسی، ابتدا پوشه را تازه‌خوانی کنید.", null);
            }
            else
            {
                if (!state.exists || state.directory) return (false, "فایل از زمان بازشدن ویرایشگر حذف یا جابه‌جا شده است.", null);
                var current = await ReadTextAsync(siteId, remotePath);
                if (!current.success || current.file == null) return (false, current.message, null);
                if (!string.Equals(current.file.Sha256, expectedSha256, StringComparison.OrdinalIgnoreCase))
                    return (false, "فایل روی هاست پس از بازشدن ویرایشگر تغییر کرده است؛ تغییرات شما ارسال نشد. فایل را دوباره باز کنید.", null);
            }
        }
        string temp = OperationFile("staging", siteId, remotePath, ".upload");
        try
        {
            await File.WriteAllBytesAsync(temp, bytes);
            return await UploadVerifiedAsync(siteId, temp, remotePath);
        }
        finally { try { if (File.Exists(temp)) File.Delete(temp); } catch { } }
    }

    public static Task<(bool success, string message, FtpDownloadResult? download)> DownloadAsync(string siteId, string remotePath, string? localPath = null)
        => FtpService.DownloadFileAsync(siteId, remotePath, localPath);

    public static async Task<(bool success, string message, FtpMutationResult? result)> DeleteWithBackupAsync(string siteId, string remotePath, bool isDirectory)
    {
        string target = FtpService.NormalizeRemotePath(remotePath);
        var state = await ExistsAsync(siteId, target);
        if (!state.success) return (false, state.message, null);
        if (!state.exists) return (false, "مسیر روی هاست یافت نشد.", null);
        if (state.directory != isDirectory) return (false, "نوع فایل/پوشه با درخواست حذف تطابق ندارد.", null);

        string? backupPath = null, backupSha = null;
        long bytes = 0;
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
            backupPath = backup.path; backupSha = backup.sha256; bytes = new FileInfo(backupPath).Length;
        }

        var (deleted, deleteMessage) = await FtpService.DeleteAsync(siteId, target, isDirectory);
        if (!deleted) return (false, deleteMessage, null);
        var verify = await ExistsAsync(siteId, target);
        if (!verify.success || verify.exists) return (false, "حذف ارسال شد اما نبودن مسیر در readback تأیید نشد.", null);
        var result = new FtpMutationResult { RemotePath = target, Bytes = bytes, PreviousExisted = true, PreviousSha256 = backupSha, BackupPath = backupPath, Verified = true };
        return (true, isDirectory ? "پوشهٔ خالی حذف و نبودن آن تأیید شد." : "فایل پس از پشتیبان‌گیری حذف و نبودن آن تأیید شد.", result);
    }

    public static async Task<(bool success, string message)> CreateDirectoryVerifiedAsync(string siteId, string remotePath)
    {
        string target = FtpService.NormalizeRemotePath(remotePath);
        var before = await ExistsAsync(siteId, target);
        if (!before.success) return (false, before.message);
        if (before.exists) return (false, "این مسیر از قبل وجود دارد.");
        var created = await FtpService.CreateDirectoryAsync(siteId, target);
        if (!created.success) return created;
        var after = await ExistsAsync(siteId, target);
        return after.success && after.exists && after.directory
            ? (true, "پوشه ساخته شد و در readback دیده شد.")
            : (false, "ساخت پوشه ارسال شد اما در readback تأیید نشد.");
    }

    public static async Task<(bool success, string message, FtpMutationResult? result)> CopyFileAsync(string siteId, string sourcePath, string destinationPath)
    {
        string source = FtpService.NormalizeRemotePath(sourcePath);
        string temp = OperationFile("staging", siteId, source, ".copy");
        try
        {
            var download = await FtpService.DownloadFileAsync(siteId, source, temp);
            if (!download.success || download.download == null) return (false, download.message, null);
            return await UploadVerifiedAsync(siteId, temp, destinationPath);
        }
        finally { try { if (File.Exists(temp)) File.Delete(temp); } catch { } }
    }

    public static async Task<(bool success, string message, FtpMutationResult? result)> MoveFileAsync(string siteId, string sourcePath, string destinationPath)
    {
        string source = FtpService.NormalizeRemotePath(sourcePath);
        string destination = FtpService.NormalizeRemotePath(destinationPath);
        if (string.Equals(source, destination, StringComparison.Ordinal)) return (false, "مسیر مبدأ و مقصد یکسان است.", null);
        var copied = await CopyFileAsync(siteId, source, destination);
        if (!copied.success || copied.result == null) return copied;
        var removed = await DeleteWithBackupAsync(siteId, source, false);
        if (!removed.success) return (false, "کپی مقصد تأیید شد اما حذف مبدأ ناموفق بود: " + removed.message, copied.result);
        return (true, "فایل به مقصد منتقل شد؛ مقصد و حذف مبدأ هر دو با readback تأیید شدند.", copied.result);
    }
}
