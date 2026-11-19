using System.IO;
using System.Text.Json;

namespace TenXAccess.Core;

public sealed record RequestSample(string Group, string Operation, string Source, string? Harness,
    string? Actor, string? Resource, DateTimeOffset Utc, double DurationMs, double? RemoteMs,
    long? Received, long? Sent, long? RpcIn, long? RpcOut);

internal static class RequestHistory
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly TimeZoneInfo Tehran = TimeZoneInfo.FindSystemTimeZoneById("Iran Standard Time");
    private sealed record Row(LogEntry Entry, LogEntry[] Attempts, double? Ratio);

    internal static string Journal(string root) => Path.Combine(root, "access", "requests");
    private static List<LogEntry> ReadRequests(string root)
    {
        var entries = new List<LogEntry>();
        string dir = Journal(root);
        if (!Directory.Exists(dir)) return entries;
        foreach (var file in Directory.EnumerateFiles(dir, "*.jsonl"))
        {
            using var stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using var reader = new StreamReader(stream);
            while (reader.ReadLine() is { } line)
            {
                try
                {
                    if (JsonSerializer.Deserialize<LogEntry>(line, Json) is { Request: { Group.Length: > 0 } } entry)
                        entries.Add(entry);
                }
                catch (JsonException) { /* A writer may still be completing its last line. */ }
            }
        }
        return entries;
    }

    private static int SizeBand(RequestSample sample)
    {
        long? bytes = sample.Received.HasValue || sample.Sent.HasValue
            ? (sample.Received ?? 0) + (sample.Sent ?? 0) : sample.RpcOut;
        return bytes.HasValue ? (int)Math.Log2(Math.Max(1,bytes.Value)) : -1;
    }

    private static IEnumerable<Row> GroupRequests(List<LogEntry> entries)
    {
        var baselines = new Dictionary<(string?, string, string?, int),Queue<double>>();
        var slow = new Dictionary<string,double>();
        foreach (var entry in entries.OrderBy(e => e.Request!.Utc))
        {
            var s = entry.Request!;
            if (entry.Type != "success") continue;
            var key = (entry.SiteId,s.Operation,s.Operation=="test_connection" || s.Operation=="cpanel_call" ? s.Resource : null,SizeBand(s));
            if (!baselines.TryGetValue(key,out var samples)) baselines[key] = samples = new();
            if (samples.Count >= 8)
            {
                var times = samples.Order().ToArray();
                double median = (times[(times.Length-1)/2]+times[times.Length/2])/2;
                if (median > 0 && s.DurationMs >= 3*median && s.DurationMs-median >= 250)
                    slow[entry.Id] = Math.Round(s.DurationMs/median,1);
            }
            samples.Enqueue(s.DurationMs);
            if (samples.Count > 40) samples.Dequeue();
        }
        foreach (var group in entries.GroupBy(e => e.Request!.Group))
        {
            var attempts = group.OrderBy(e => e.Request!.Utc).ThenBy(e=>e.Id).ToArray();
            var ratios = attempts.Where(e=>slow.ContainsKey(e.Id)).Select(e=>(double?)slow[e.Id]);
            yield return new Row(attempts[^1],attempts,ratios.Max());
        }
    }

    private static long? SumMeasured(IEnumerable<long?> values)
    {
        long? total = null;
        foreach (long? value in values)
            if (value.HasValue) total = (total ?? 0) + value.Value;
        return total;
    }

    internal static object Page(string root, List<LogEntry> activity, int limit, int offset, bool attention,bool forHarness=false,string? siteId=null)
    {
        var samples = ReadRequests(root);
        if(siteId!=null)samples.RemoveAll(e=>!string.Equals(e.SiteId,siteId,StringComparison.OrdinalIgnoreCase));
        var recorded = samples.Select(e=>e.Id).ToHashSet(StringComparer.Ordinal);
        if(forHarness)samples.RemoveAll(e=>e.Request!.Operation=="list_activity");
        var requests = GroupRequests(samples).ToList();
        var ordinary = activity.Where(e=>e.ParentRequest==null || !recorded.Contains(e.ParentRequest))
            .Select(e=>new Row(e,Array.Empty<LogEntry>(),null));
        var rows = ordinary.Concat(requests)
            .Where(r=>!attention || r.Entry.Type=="error" || r.Attempts.Length>1 || r.Ratio.HasValue)
            .OrderByDescending(r=>r.Entry.Timestamp,StringComparer.Ordinal).ThenBy(r=>r.Entry.Id,StringComparer.Ordinal).ToList();
        var today = TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow,Tehran).Date;
        bool Today(LogEntry e) => TimeZoneInfo.ConvertTime(e.Request!.Utc,Tehran).Date == today;
        var measured = samples.Where(Today).Select(e=>e.Request!).ToArray();
        var summary = new {failed=requests.Count(r=>Today(r.Entry) && r.Entry.Type=="error"),count=measured.Length,
            received=SumMeasured(measured.Select(s=>s.Received)),sent=SumMeasured(measured.Select(s=>s.Sent))};
        var logs = rows.Skip(offset).Take(limit).Select(row=>{
            var e=row.Entry;
            return new {id=e.Id,at=e.Request?.Utc.ToString("O") ?? e.Timestamp,type=e.Type,message=forHarness && e.Request==null?null:e.Message,siteId=e.SiteId,
                request=e.Request==null?null:new {operation=e.Request.Operation,source=e.Request.Source,harness=e.Request.Harness,
                    actor=e.Request.Actor,resource=e.Request.Resource,ratio=row.Ratio,
                    durationMs=row.Attempts.Sum(a=>a.Request!.DurationMs),
                    received=SumMeasured(row.Attempts.Select(a=>a.Request!.Received)),sent=SumMeasured(row.Attempts.Select(a=>a.Request!.Sent)),
                    attemptCount=row.Attempts.Length,attempts=(forHarness?row.Attempts.TakeLast(20):row.Attempts.AsEnumerable()).Select(a=>new {at=a.Request!.Utc.ToString("O"),type=a.Type,durationMs=a.Request.DurationMs,
                        remoteMs=a.Request.RemoteMs,received=a.Request.Received,sent=a.Request.Sent,rpcIn=a.Request.RpcIn,rpcOut=a.Request.RpcOut}).ToArray()}};
        }).ToArray();
        return new {success=true,harnessView=forHarness,total=rows.Count,offset,logs,summary};
    }
}
