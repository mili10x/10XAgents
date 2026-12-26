using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

namespace TenXAccess.Core;

// The OS handle proves liveness. The flushed intent survives disconnects and
// process exit. Never infer that a slow writer has stopped from a timeout.
internal sealed class TransferGuard : IDisposable
{
    internal sealed record Intent(string SiteId, string Endpoint, string RemotePath, string Kind,
        string OperationId, string LockId, DateTimeOffset StartedAt, string? SecondaryPath = null, string? SecondaryObservedSha256 = null);
    private readonly FileStream gate;
    internal Func<bool>? StillCurrent { get; init; }
    private readonly string path;
    internal string SiteId { get; }
    internal string Endpoint { get; }
    internal Intent? Current { get; private set; }
    internal string? SecondaryPath { get; private set; }
    internal string? SecondaryObservedSha256 { get; private set; }
    internal bool Dispatched { get; private set; }
    internal bool Acknowledged { get; private set; }

    internal static string Scope(SiteFtpConfig site) => (site.Host ?? throw new InvalidDataException()).Trim().TrimEnd('.').ToLowerInvariant() + ":" + site.Port;
    internal static string Digest(string text) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text))).ToLowerInvariant();
    internal static string Id(string? id) => id != null && Regex.IsMatch(id, @"\A[A-Za-z0-9._:-]{6,128}\z")
        ? id : throw new InvalidDataException("شناسهٔ عملیات یا قفل معتبر نیست.");

    internal TransferGuard(string root, string siteId, string endpoint)
    {
        SiteId = siteId.ToLowerInvariant();
        Endpoint = endpoint;
        string folder = Path.Combine(root, "transfers");
        Directory.CreateDirectory(folder);
        path = Path.Combine(folder, Digest(endpoint));
        try { gate = new FileStream(path + ".gate", FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
        catch (IOException) { throw new IOException("مقصد در حال استفاده است. پایان عملیات قبلی هنوز احراز نشده است."); }
    }

    private string Receipt(string operationId) => path + "." + Digest(Id(operationId)) + ".json";
    private string Marker => path + ".lock";

    internal Intent? Pending()
    {
        try
        {
            var pending = JsonSerializer.Deserialize<Intent>(File.ReadAllBytes(Marker));
            if (pending == null || pending.Endpoint != Endpoint || string.IsNullOrWhiteSpace(pending.SiteId) ||
                string.IsNullOrWhiteSpace(pending.RemotePath) || string.IsNullOrWhiteSpace(pending.Kind))
                throw new InvalidDataException();
            Id(pending.LockId);
            Id(pending.OperationId);
            return pending;
        }
        catch (FileNotFoundException) { return null; }
        catch (JsonException) { throw new InvalidDataException("رسید قفل قابل خواندن نیست. تغییر متوقف شد."); }
    }

    internal void RequireFree()
    {
        if (Pending() != null) throw new IOException("مقصد به علت نامشخص بودن نتیجهٔ عملیات پیشین قفل است.");
    }

    internal void Prepare(string remotePath, string kind, string? operationId)
    {
        RequireFree();
        string operation = Id(operationId ?? Guid.NewGuid().ToString("N"));
        if (File.Exists(Receipt(operation))) throw new IOException("این عملیات قبلاً پردازش شده است.");
        Current = new(SiteId, Endpoint, remotePath, kind, operation, Guid.NewGuid().ToString("N"), DateTimeOffset.UtcNow);
        Dispatched = Acknowledged = false;
    }

    // Called immediately before the first non-repeatable remote effect.
    internal void Dispatch()
    {
        if (Dispatched || Current == null) throw new InvalidOperationException();
        if (StillCurrent?.Invoke() == false) throw new IOException("پروفایل یا شبکه پس از شروع تغییر کرد.");
        Publish(Marker, Current);
        Dispatched = true;
    }

    internal void BindSource(string source)
    {
        if (Dispatched || Current == null || Current.Kind is not ("copy" or "move")) throw new InvalidOperationException();
        Current = Current with { SecondaryPath = source };
    }

    internal void DispatchDelete(string target)
    {
        if (Current?.Kind != "move") { Dispatch(); return; }
        if (!Acknowledged || Pending() != Current || StillCurrent?.Invoke() == false) throw new IOException();
        // A move has two effects. Do not expose a gap between the verified
        // copy and the delete. Persist the exact path now at risk.
        if (Current.SecondaryPath != target) throw new IOException();
        var next = Current with { RemotePath = target, SecondaryPath = Current.RemotePath };
        Publish(Marker, next, replace: true);
        Current = next;
        Acknowledged = false;
    }

    internal void Acknowledge() => Acknowledged = true;

    private static void Publish(string file, object value, bool replace = false)
    {
        string temp = file + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                JsonSerializer.Serialize(stream, value);
                stream.Flush(true);
            }
            File.Move(temp, file, replace);
        }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }

    internal void Complete(string observed)
    {
        if (!Dispatched || !Acknowledged || Current == null || Pending() != Current)
            throw new IOException("تطابق رسید عملیات با قفل تأیید نشد.");
        Publish(Receipt(Current.OperationId), new { intent = Current, verified = true, observed, at = DateTimeOffset.UtcNow });
        File.Delete(Marker);
    }

    internal async Task<bool> ReleaseAsync(string remotePath, string operationId, string lockId, string expected,
        string reason, bool adapterOnly, Func<Task<string?>> observe, Func<Intent, string, Task<bool>> approve,
        Func<string, Task<string?>>? observeOther = null, string? secondaryPath = null, string? expectedOther = null)
    {
        Id(operationId);
        Id(lockId);
        if (string.IsNullOrWhiteSpace(reason) || reason.Length > 512 ||
            !Regex.IsMatch(expected, @"\A(?:absent|directory|[a-fA-F0-9]{64})\z")) return false;
        var pending = Pending();
        if (adapterOnly != (pending == null)) return false;
        var binding = pending ?? new Intent(SiteId, Endpoint, remotePath, "adapter", operationId, lockId, DateTimeOffset.UtcNow, secondaryPath);
        if (secondaryPath != null && binding.SecondaryPath != secondaryPath) return false;
        if (binding.SiteId != SiteId || binding.OperationId != operationId || binding.LockId != lockId ||
            binding.RemotePath != remotePath || Dispatched) return false;
        string file = Receipt(operationId);
        if (File.Exists(file))
        {
            using var previous = JsonDocument.Parse(File.ReadAllBytes(file));
            var old = previous.RootElement.GetProperty("intent").Deserialize<Intent>();
            // A verified native receipt may have lost its reply to the adapter.
            if (previous.RootElement.TryGetProperty("released", out _) || !adapterOnly ||
                old?.SecondaryPath != secondaryPath || old?.Kind == "adapter" || old?.SiteId != SiteId || old.RemotePath != remotePath ||
                old.OperationId != operationId || old.Endpoint != Endpoint) return false;
            file += ".adapter";
            if (File.Exists(file)) return false;
        }
        string normalized = expected.ToLowerInvariant();
        if (StillCurrent?.Invoke() == false || await observe() != normalized) return false;
        if (binding.SecondaryPath != null)
        {
            if (binding.SecondaryPath == remotePath || observeOther == null) return false;
            string? observedOther = await observeOther(binding.SecondaryPath);
            if (observedOther == null || (expectedOther != null && expectedOther.ToLowerInvariant() != observedOther)) return false;
            binding = binding with { SecondaryObservedSha256 = observedOther };
        }
        else if (expectedOther != null) return false;
        if (!await approve(binding, normalized) || StillCurrent?.Invoke() == false ||
            await observe() != normalized || (binding.SecondaryPath != null &&
                await observeOther!(binding.SecondaryPath) != binding.SecondaryObservedSha256) ||
            Pending() != pending || StillCurrent?.Invoke() == false) return false;
        // Preserve the decision without persisting arbitrary chat text.
        Publish(file, new { intent = binding, released = true, observed = normalized, reasonDigest = Digest(reason),
            approval = "local-windows", at = DateTimeOffset.UtcNow });
        if (!adapterOnly) File.Delete(Marker);
        SecondaryPath = binding.SecondaryPath;
        SecondaryObservedSha256 = binding.SecondaryObservedSha256;
        return true;
    }

    public void Dispose() => gate.Dispose();
}
