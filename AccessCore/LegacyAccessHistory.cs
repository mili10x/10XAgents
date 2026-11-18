using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text.Json;

namespace TenXAccess.Core;

// Immutable byte-for-byte copies preserve the old audit trail independently of
// the live log. Imports never change the old app or the owned current log.
public static class LegacyAccessHistory
{
    public static string DefaultSource => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "10xAccess", "logs", "activity.log");

    public record Receipt(string Sha256, long Bytes, int Lines, int Valid, int Invalid, string Archive);
    public record SiteReceipt(string Sha256, long Bytes, int Sites, string Archive);

    // Archive conflicting legacy profiles as historical evidence rather than
    // silently overwriting newer owned profiles. Never copy embedded secrets.
    public static SiteReceipt ArchiveSites(string dataRoot, string source)
    {
        byte[] bytes = File.ReadAllBytes(source);
        using var json = JsonDocument.Parse(bytes);
        if (json.RootElement.ValueKind != JsonValueKind.Object) throw new InvalidDataException("Invalid legacy site registry.");
        void Check(JsonElement element)
        {
            if (element.ValueKind == JsonValueKind.Object)
                foreach (var property in element.EnumerateObject())
                {
                    if (new[] {"password", "apiToken", "secret", "privateKeyPassphrase"}.Contains(property.Name, StringComparer.OrdinalIgnoreCase)
                        && property.Value.ValueKind == JsonValueKind.String && !String.IsNullOrEmpty(property.Value.GetString()))
                        throw new InvalidDataException("Legacy registry contains an embedded secret; use Credential Manager migration instead.");
                    Check(property.Value);
                }
            else if (element.ValueKind == JsonValueKind.Array) foreach (var item in element.EnumerateArray()) Check(item);
        }
        Check(json.RootElement);
        string hash=Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
        if (Hash(source)!=hash) throw new IOException("Legacy site registry changed during import.");
        string dir=Path.Combine(Path.GetFullPath(dataRoot),"access","legacy-sites");
        Directory.CreateDirectory(dir);
        string archive=Path.Combine(dir,hash+".json"), tmp=archive+"."+Guid.NewGuid().ToString("N")+".tmp";
        try
        {
            if (!File.Exists(archive)) { File.WriteAllBytes(tmp,bytes); File.Move(tmp,archive); }
            if (Hash(archive)!=hash) throw new IOException("Legacy site archive failed hash verification.");
        }
        finally { if (File.Exists(tmp)) File.Delete(tmp); }
        string pointer=Path.Combine(dir,"current.txt"), pointerTemp=pointer+"."+Guid.NewGuid().ToString("N")+".tmp";
        try { File.WriteAllText(pointerTemp,hash); File.Move(pointerTemp,pointer,true); }
        finally { if (File.Exists(pointerTemp)) File.Delete(pointerTemp); }
        return new SiteReceipt(hash,bytes.LongLength,json.RootElement.EnumerateObject().Count(),archive);
    }

    public static Dictionary<string, SiteProfile> ReadArchivedSites(string dataRoot)
    {
        string dir=Path.Combine(Path.GetFullPath(dataRoot),"access","legacy-sites"), pointer=Path.Combine(dir,"current.txt");
        if (!File.Exists(pointer)) return new Dictionary<string,SiteProfile>();
        string hash=File.ReadAllText(pointer).Trim();
        if (hash.Length!=64 || hash.Any(c=>!Uri.IsHexDigit(c))) throw new InvalidDataException("Invalid site archive pointer.");
        string archive=Path.Combine(dir,hash+".json");
        if (!File.Exists(archive) || !String.Equals(Hash(archive),hash,StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("Site archive is missing or has changed.");
        var sites=JsonSerializer.Deserialize<Dictionary<string,SiteProfile>>(File.ReadAllText(archive),new JsonSerializerOptions { PropertyNameCaseInsensitive=true }) ?? throw new InvalidDataException("Invalid site archive.");
        foreach (var site in sites.Values)
        {
            if(site.Ftp!=null) {site.Ftp.Password=null;site.Ftp.PrivateKeyPassphrase=null;}
            if(site.Cpanel!=null)site.Cpanel.ApiToken=null;
            if(site.Ssh!=null)site.Ssh.Password=null;
            if(site.Database!=null)site.Database.Password=null;
        }
        return sites;
    }

    public static Receipt Import(string dataRoot, string source)
    {
        if (!File.Exists(source)) throw new FileNotFoundException("Legacy history not found.");
        var dir = Path.Combine(Path.GetFullPath(dataRoot), "access", "legacy-history");
        Directory.CreateDirectory(dir);
        string tmp = Path.Combine(dir, Guid.NewGuid().ToString("N") + ".tmp");
        try
        {
            // A shared read allows the old application to remain running; the
            // second hash rejects a changed source instead of accepting a torn copy.
            using (var input = new FileStream(source, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            using (var output = new FileStream(tmp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                input.CopyTo(output);
            string captured = Hash(tmp), current = Hash(source);
            if (!String.Equals(captured, current, StringComparison.Ordinal))
                throw new IOException("Legacy history changed during import; retry after writes settle.");
            string archive = Path.Combine(dir, captured + ".jsonl");
            if (!File.Exists(archive)) File.Move(tmp, archive);
            else if (Hash(archive) != captured) throw new IOException("Existing history archive failed hash verification.");
            int lines = 0, valid = 0, invalid = 0;
            foreach (string line in File.ReadLines(archive))
            {
                if (String.IsNullOrWhiteSpace(line)) continue;
                lines++;
                try { if (JsonSerializer.Deserialize<LogEntry>(line) is null) invalid++; else valid++; }
                catch (JsonException) { invalid++; }
            }
            // Only select the archive after its bytes and records were examined.
            string pointer = Path.Combine(dir, "current.txt"), pointerTemp = pointer + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try { File.WriteAllText(pointerTemp, captured); File.Move(pointerTemp, pointer, true); }
            finally { if (File.Exists(pointerTemp)) File.Delete(pointerTemp); }
            return new Receipt(captured, new FileInfo(archive).Length, lines, valid, invalid, archive);
        }
        finally { if (File.Exists(tmp)) File.Delete(tmp); }
    }

    private static string Hash(string path)
    {
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        return Convert.ToHexString(SHA256.HashData(stream)).ToLowerInvariant();
    }

    public static IReadOnlyList<LogEntry> Read(string dataRoot, string? siteId = null)
    {
        string dir = Path.Combine(Path.GetFullPath(dataRoot), "access", "legacy-history"), pointer = Path.Combine(dir, "current.txt");
        if (!File.Exists(pointer)) return Array.Empty<LogEntry>();
        string hash = File.ReadAllText(pointer).Trim();
        if (hash.Length != 64 || hash.Any(c => !Uri.IsHexDigit(c))) throw new InvalidDataException("Invalid history archive pointer.");
        string archive = Path.Combine(dir, hash + ".jsonl");
        if (!File.Exists(archive) || !String.Equals(Hash(archive), hash, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("History archive is missing or has changed.");
        var result = new List<LogEntry>();
        foreach (string line in File.ReadLines(archive))
        {
            if (String.IsNullOrWhiteSpace(line)) continue;
            try
            {
                var entry = JsonSerializer.Deserialize<LogEntry>(line);
                if (entry != null && (String.IsNullOrEmpty(siteId) || String.Equals(entry.SiteId, siteId, StringComparison.OrdinalIgnoreCase))) result.Add(entry);
            }
            catch (JsonException) { /* raw bytes remain in the verified archive */ }
        }
        return result;
    }
}
