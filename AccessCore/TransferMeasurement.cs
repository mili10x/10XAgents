using System.Diagnostics;
using System.Threading;

namespace TenXAccess.Core;

// Each native bridge request has its own async context, including nested backup and verification reads.
internal sealed class TransferMeasurement : IDisposable
{
    private static readonly AsyncLocal<TransferMeasurement?> Current = new();
    private readonly TransferMeasurement? previous;
    private double? remoteMs;
    private long? received, sent;
    internal string Id { get; }
    internal static string? RequestId => Current.Value?.Id;

    internal TransferMeasurement(Guid id)
    {
        Id = id.ToString();
        previous = Current.Value;
        Current.Value = this;
    }

    public void Dispose() => Current.Value = previous;
    internal object Snapshot() => new { remoteMs, received, sent };
    internal static void Received(long bytes) { if (Current.Value is {} m) m.received = (m.received ?? 0) + bytes; }
    internal static void Sent(long bytes) { if (Current.Value is {} m) m.sent = (m.sent ?? 0) + bytes; }

    internal static async Task<T> Remote<T>(Func<Task<T>> work)
    {
        var m = Current.Value;
        if (m == null) return await work();
        long start = Stopwatch.GetTimestamp();
        try { return await work(); }
        finally { m.remoteMs = (m.remoteMs ?? 0) + Stopwatch.GetElapsedTime(start).TotalMilliseconds; }
    }

    internal static Task Remote(Func<Task> work) => Remote(async () => { await work(); return true; });
}
