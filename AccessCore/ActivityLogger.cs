using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;

namespace TenXAccess.Core;

public class LogEntry
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string Timestamp { get; set; } = DateTime.Now.ToString("yyyy-MM-ddTHH:mm:ss.fff");
    public string Actor { get; set; } = "10XAgents";
    public string Type { get; set; } = "info"; // info, success, warn, error
    public string? SiteId { get; set; }
    public string Message { get; set; } = string.Empty;
    public object? Details { get; set; }
}

public static class ActivityLogger
{
    private static readonly ConcurrentQueue<LogEntry> _recentLogs = new();
    private const int MaxMemoryLogs = 400;
    private static readonly object _fileLock = new();

    public static string LogFilePath { get; private set; } = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "10XAgents", "access", "activity.log");

    public static void Configure(string dataRoot)
    {
        lock (_fileLock)
        {
            LogFilePath = Path.Combine(Path.GetFullPath(dataRoot), "access", "activity.log");
            Directory.CreateDirectory(Path.GetDirectoryName(LogFilePath)!);
            while (_recentLogs.TryDequeue(out _)) { }
            if (File.Exists(LogFilePath))
                foreach (var line in File.ReadLines(LogFilePath).TakeLast(100))
                    try
                    {
                        var entry = JsonSerializer.Deserialize<LogEntry>(line);
                        if (entry != null) _recentLogs.Enqueue(entry);
                    }
                    catch { }
        }
    }

    public static void Log(string type, string message, string? siteId = null, string actor = "10XAgents", object? details = null)
    {
        var entry = new LogEntry
        {
            Type = type,
            Message = message,
            SiteId = siteId,
            Actor = actor,
            Details = details
        };

        _recentLogs.Enqueue(entry);
        while (_recentLogs.Count > MaxMemoryLogs)
        {
            _recentLogs.TryDequeue(out _);
        }

        try
        {
            string jsonLine = JsonSerializer.Serialize(entry) + Environment.NewLine;
            lock (_fileLock)
            {
                File.AppendAllText(LogFilePath, jsonLine);
            }
        }
        catch { }
    }

    public static List<LogEntry> GetLogs(int limit = 100, string? siteId = null)
    {
        var query = _recentLogs.AsEnumerable();
        if (!string.IsNullOrEmpty(siteId))
        {
            query = query.Where(l => string.Equals(l.SiteId, siteId, StringComparison.OrdinalIgnoreCase));
        }
        return query.TakeLast(limit).Reverse().ToList();
    }

    public static void ClearLogs()
    {
        while (_recentLogs.TryDequeue(out _)) { }
        try
        {
            lock (_fileLock)
            {
                if (File.Exists(LogFilePath)) File.WriteAllText(LogFilePath, string.Empty);
            }
        }
        catch { }
    }
}
