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
    public string? ParentRequest { get; set; }
    public RequestSample? Request { get; set; }
}

public static class ActivityLogger
{
    private static readonly ConcurrentQueue<LogEntry> _recentLogs = new();
    private const int MaxMemoryLogs = 400;
    private static readonly object _fileLock = new();

    public static string LogFilePath { get; private set; } = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "10XAgents", "access", "activity.log");

    public static string DataRoot { get; private set; } = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "10XAgents");

    public static void Configure(string dataRoot)
    {
        lock (_fileLock)
        {
            DataRoot = Path.GetFullPath(dataRoot);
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
            Details = details,
            ParentRequest = TransferMeasurement.RequestId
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

    private static List<LogEntry> ReadHistory(string? siteId)
    {
        lock (_fileLock)
        {
            var entries = new List<LogEntry>(LegacyAccessHistory.Read(DataRoot, siteId));
            if (File.Exists(LogFilePath))
                foreach (string line in File.ReadLines(LogFilePath))
                    try
                    {
                        var entry = JsonSerializer.Deserialize<LogEntry>(line);
                        if (entry != null && (String.IsNullOrEmpty(siteId) || String.Equals(entry.SiteId, siteId, StringComparison.OrdinalIgnoreCase))) entries.Add(entry);
                    }
                    catch (JsonException) { /* Current log remains untouched. */ }
            // Keep every event, including duplicate IDs or byte-identical lines.
            return entries;
        }
    }

    public static (List<LogEntry> logs, int total) GetHistory(int limit, int offset, string? siteId)
    {
        var entries=ReadHistory(siteId);
        var ordered=entries.OrderByDescending(e=>e.Timestamp,StringComparer.Ordinal).ThenBy(e=>e.Id,StringComparer.Ordinal);
        return (ordered.Skip(offset).Take(limit).ToList(),entries.Count);
    }

    public static object Timeline(int limit,int offset,bool attention,bool forHarness=false,string? siteId=null)
    {
        lock (_fileLock) return RequestHistory.Page(DataRoot,ReadHistory(siteId),limit,offset,attention,forHarness,siteId);
    }

    // Clears the current view only after preserving both the owned activity
    // bytes and the legacy archive pointer. Imported legacy archives remain intact.
    public static string ClearHistoryWithBackup()
    {
        lock (_fileLock)
        {
            string backupDir=Path.Combine(DataRoot,"access","backups","history-clear",Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(backupDir);
            string backupLog=Path.Combine(backupDir,"activity.log"), pointer=Path.Combine(DataRoot,"access","legacy-history","current.txt"), backupPointer=Path.Combine(backupDir,"legacy-current.txt");
            byte[] owned=File.Exists(LogFilePath)?File.ReadAllBytes(LogFilePath):Array.Empty<byte>();
            byte[]? legacyPointer=File.Exists(pointer)?File.ReadAllBytes(pointer):null;
            File.WriteAllBytes(backupLog,owned);
            if(!File.ReadAllBytes(backupLog).SequenceEqual(owned))throw new IOException("پشتیبان رویدادها تأیید نشد.");
            if(legacyPointer!=null) {File.WriteAllBytes(backupPointer,legacyPointer);if(!File.ReadAllBytes(backupPointer).SequenceEqual(legacyPointer))throw new IOException("پشتیبان نشانگر تاریخچه تأیید نشد.");}
            string temp=LogFilePath+"."+Guid.NewGuid().ToString("N")+".tmp";
            try
            {
                File.WriteAllBytes(temp,Array.Empty<byte>());
                if(legacyPointer!=null)File.Delete(pointer);
                File.Move(temp,LogFilePath,true);
                string journal=RequestHistory.Journal(DataRoot);
                if(Directory.Exists(journal))Directory.Move(journal,Path.Combine(backupDir,"requests"));
                while(_recentLogs.TryDequeue(out _)) { }
            }
            catch
            {
                File.Copy(backupLog,LogFilePath,true);
                if(legacyPointer!=null)File.Copy(backupPointer,pointer,true);
                throw;
            }
            finally {if(File.Exists(temp))File.Delete(temp);}
            Log("warn","نمایش رویدادها با پشتیبان محلی پاک شد.");
            return backupDir;
        }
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
