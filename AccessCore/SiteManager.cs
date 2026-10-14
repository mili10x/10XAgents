using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace TenXAccess.Core;

// 10XAgents owns its site registry. Existing 10xAccess data is an import source only.
// The old vault entries are copied, never deleted or changed.
public static class SiteManager
{
    private static readonly object Sync = new();
    private static readonly Dictionary<string, SiteProfile> Sites = new(StringComparer.OrdinalIgnoreCase);
    private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true, WriteIndented = true };
    private static string? _configFile;

    public static string ConfigFilePath
    {
        get { EnsureConfigured(); return _configFile!; }
    }

    public static void Configure(string dataRoot)
    {
        string target = Path.Combine(Path.GetFullPath(dataRoot), "access", "sites.json");
        lock (Sync)
        {
            if (_configFile != null)
            {
                if (!string.Equals(_configFile, target, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("مخزن دسترسی با مسیر دیگری باز شده است.");
                return;
            }

            ActivityLogger.Configure(dataRoot);
            string legacy = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "10xAccess", "sites.json");
            string source = File.Exists(target) ? target : legacy;
            var loaded = File.Exists(source)
                ? JsonSerializer.Deserialize<Dictionary<string, SiteProfile>>(File.ReadAllText(source), Json)
                : new Dictionary<string, SiteProfile>();
            if (loaded == null) throw new InvalidDataException("فایل سایت‌ها معتبر نیست.");

            var staged = new Dictionary<string, SiteProfile>(StringComparer.OrdinalIgnoreCase);
            bool changed = !File.Exists(target);
            foreach (var (key, profile) in loaded)
            {
                ValidateId(key);
                profile.Id = key;
                changed |= MigrateSecret(profile.Ftp?.Password, key, "ftp", profile.Ftp?.User);
                changed |= MigrateSecret(profile.Cpanel?.ApiToken, key, "cpanel_api", profile.Cpanel?.Username);
                changed |= MigrateSecret(profile.Ssh?.Password, key, "ssh", profile.Ssh?.Username);
                changed |= MigrateSecret(profile.Database?.Password, key, "db", profile.Database?.User);
                if (profile.Ftp != null) profile.Ftp.Password = null;
                if (profile.Cpanel != null) profile.Cpanel.ApiToken = null;
                if (profile.Ssh != null) profile.Ssh.Password = null;
                if (profile.Database != null) profile.Database.Password = null;
                RefreshCredentialFlags(profile);
                staged.Add(key, profile);
            }

            // Activate only after every available credential has an owned vault entry.
            if (changed) Persist(target, staged);
            Sites.Clear();
            foreach (var (key, value) in staged) Sites.Add(key, value);
            _configFile = target;
        }
    }

    private static void EnsureConfigured()
    {
        if (_configFile == null)
            Configure(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "10XAgents"));
    }

    private static void ValidateId(string id)
    {
        if (!Regex.IsMatch(id ?? "", @"\A[a-zA-Z0-9_-]{1,80}\z"))
            throw new ArgumentException("شناسهٔ سایت معتبر نیست.", nameof(id));
    }

    private static string Target(string id, string kind) => $"10XAgents:{id}:{kind}";

    private static bool MigrateSecret(string? embedded, string id, string kind, string? user)
    {
        string owned = Target(id, kind);
        if (WindowsCredentialManager.GetCredential(owned).exists) return false;
        string? secret = !string.IsNullOrEmpty(embedded) ? embedded : null;
        string? name = user;
        if (secret == null)
        {
            var previous = WindowsCredentialManager.GetCredential($"10xAccess:{id}:{kind}");
            if (!previous.exists) return false;
            secret = previous.secret;
            name ??= previous.userName;
        }
        if (!WindowsCredentialManager.SetCredential(owned, name ?? "", secret, $"10XAgents {kind} for {id}"))
            throw new IOException("انتقال اعتبارنامهٔ سایت به Windows Credential Manager ناموفق بود.");
        if (!WindowsCredentialManager.GetCredential(owned).exists)
            throw new IOException("اعتبارنامهٔ منتقل‌شده قابل بازیابی نیست.");
        return true;
    }

    private static void RefreshCredentialFlags(SiteProfile site)
    {
        if (site.Ftp != null) site.Ftp.HasCredential = WindowsCredentialManager.GetCredential(Target(site.Id, "ftp")).exists;
        if (site.Cpanel != null) site.Cpanel.HasCredential = WindowsCredentialManager.GetCredential(Target(site.Id, "cpanel_api")).exists;
        if (site.Ssh != null) site.Ssh.HasCredential = WindowsCredentialManager.GetCredential(Target(site.Id, "ssh")).exists;
        if (site.Database != null) site.Database.HasCredential = WindowsCredentialManager.GetCredential(Target(site.Id, "db")).exists;
    }

    private static SiteProfile Clone(SiteProfile site) =>
        JsonSerializer.Deserialize<SiteProfile>(JsonSerializer.Serialize(site, Json), Json)!;

    public static Dictionary<string, SiteProfile> GetAllSites()
    {
        EnsureConfigured();
        lock (Sync)
        {
            foreach (var site in Sites.Values) RefreshCredentialFlags(site);
            return Sites.ToDictionary(pair => pair.Key, pair => Clone(pair.Value), StringComparer.OrdinalIgnoreCase);
        }
    }

    public static SiteProfile? GetSite(string id)
    {
        EnsureConfigured();
        lock (Sync)
        {
            if (!Sites.TryGetValue(id, out var site)) return null;
            RefreshCredentialFlags(site);
            return Clone(site);
        }
    }

    public static SiteProfile? GetResolvedSite(string id)
    {
        var site = GetSite(id);
        if (site == null) return null;
        if (site.Ftp != null) site.Ftp.Password = WindowsCredentialManager.GetCredential(Target(id, "ftp")).secret;
        if (site.Cpanel != null) site.Cpanel.ApiToken = WindowsCredentialManager.GetCredential(Target(id, "cpanel_api")).secret;
        if (site.Ssh != null) site.Ssh.Password = WindowsCredentialManager.GetCredential(Target(id, "ssh")).secret;
        if (site.Database != null) site.Database.Password = WindowsCredentialManager.GetCredential(Target(id, "db")).secret;
        return site;
    }

    public static SiteProfile SaveSite(string id, SiteProfile incoming)
    {
        EnsureConfigured();
        ValidateId(id);
        if (incoming == null) throw new ArgumentNullException(nameof(incoming));
        lock (Sync)
        {
            var site = Clone(incoming);
            site.Id = id.ToLowerInvariant();
            site.UpdatedAt = DateTime.Now;
            StoreSecret(site.Ftp?.Password, site.Id, "ftp", site.Ftp?.User);
            StoreSecret(site.Cpanel?.ApiToken, site.Id, "cpanel_api", site.Cpanel?.Username);
            StoreSecret(site.Ssh?.Password, site.Id, "ssh", site.Ssh?.Username);
            StoreSecret(site.Database?.Password, site.Id, "db", site.Database?.User);
            if (site.Ftp != null) site.Ftp.Password = null;
            if (site.Cpanel != null) site.Cpanel.ApiToken = null;
            if (site.Ssh != null) site.Ssh.Password = null;
            if (site.Database != null) site.Database.Password = null;
            RefreshCredentialFlags(site);
            var staged = new Dictionary<string, SiteProfile>(Sites, StringComparer.OrdinalIgnoreCase) { [site.Id] = site };
            Persist(_configFile!, staged);
            Sites[site.Id] = site;
            return Clone(site);
        }
    }

    private static void StoreSecret(string? secret, string id, string kind, string? user)
    {
        if (!string.IsNullOrEmpty(secret) &&
            !WindowsCredentialManager.SetCredential(Target(id, kind), user ?? "", secret, $"10XAgents {kind} for {id}"))
            throw new IOException("ذخیرهٔ اعتبارنامه در Windows Credential Manager ناموفق بود.");
    }

    private static void Persist(string file, Dictionary<string, SiteProfile> sites)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        string temp = file + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            File.WriteAllText(temp, JsonSerializer.Serialize(sites, Json));
            File.Move(temp, file, true);
        }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }
}
