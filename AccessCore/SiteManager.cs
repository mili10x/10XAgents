using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Security.Cryptography;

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
        => Configure(dataRoot, Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "10xAccess", "sites.json"));

    internal static void Configure(string dataRoot, string legacyFile)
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
            bool firstImport = !File.Exists(target);
            string source = firstImport ? legacyFile : target;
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
                changed |= MigrateSecret(profile.Ftp?.Password, key, "ftp", profile.Ftp?.User, firstImport);
                changed |= MigrateSecret(profile.Ftp?.PrivateKeyPassphrase, key, "sftp_key_passphrase", profile.Ftp?.User, firstImport);
                changed |= MigrateSecret(profile.Cpanel?.ApiToken, key, "cpanel_api", profile.Cpanel?.Username, firstImport);
                changed |= MigrateSecret(profile.Ssh?.Password, key, "ssh", profile.Ssh?.Username, firstImport);
                changed |= MigrateSecret(profile.Database?.Password, key, "db", profile.Database?.User, firstImport);
                if (profile.Ftp != null) profile.Ftp.Password = null;
                if (profile.Ftp != null) profile.Ftp.PrivateKeyPassphrase = null;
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

    private static bool MigrateSecret(string? embedded, string id, string kind, string? user, bool allowLegacy)
    {
        string owned = Target(id, kind);
        if (WindowsCredentialManager.GetCredential(owned).exists) return false;
        string? secret = !string.IsNullOrEmpty(embedded) ? embedded : null;
        string? name = user;
        if (secret == null)
        {
            // After initial import, a missing owned credential is an explicit error.
            // Never silently borrow another application's possibly stale password.
            if (!allowLegacy) return false;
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
        if (site.Ftp != null)
        {
            site.Ftp.HasCredential = WindowsCredentialManager.GetCredential(Target(site.Id, "ftp")).exists;
            site.Ftp.HasPrivateKeyPassphrase = WindowsCredentialManager.GetCredential(Target(site.Id, "sftp_key_passphrase")).exists;
        }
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

    // The owned live registry is the authority. Only blank/missing data is
    // filled from the verified historical snapshot, without changing secrets.
    public static Dictionary<string, string[]> ImportMissingLegacy()
    {
        EnsureConfigured();
        lock (Sync)
        {
            var legacy=LegacyAccessHistory.ReadArchivedSites(ActivityLogger.DataRoot);
            if (legacy.Count==0) throw new InvalidDataException("آرشیو تنظیمات قبلی خالی است یا پیدا نشد.");
            // A typed reserialization would drop unknown fields. Refuse the
            // migration until those fields are explicitly supported.
            using (var persisted=JsonDocument.Parse(File.ReadAllText(_configFile!)))
            {
                var expected=new Dictionary<string,string[]>(StringComparer.OrdinalIgnoreCase) {
                    ["root"]=new[]{"Id","Name","Domain","LocalPath","RemotePath","Protocol","Ftp","Cpanel","Ssh","Database","WordPress","UpdatedAt"},
                    ["Ftp"]=new[]{"Host","Port","User","Secure","Protocol","HostKeySha256","PrivateKeyPath","Password","PrivateKeyPassphrase","HasCredential","HasPrivateKeyPassphrase"},
                    ["Cpanel"]=new[]{"Url","Username","ApiToken","HasCredential"},
                    ["Ssh"]=new[]{"Host","Port","Username","PrivateKeyPath","Password","HasCredential"},
                    ["Database"]=new[]{"Host","Port","Name","User","UseWpCli","Password","HasCredential"},
                    ["WordPress"]=new[]{"Url","AdminUser","ApiUrl","Path"}
                };
                foreach(var site in persisted.RootElement.EnumerateObject())
                {
                    if(site.Value.ValueKind!=JsonValueKind.Object) throw new InvalidDataException("ساختار سایت معتبر نیست.");
                    foreach(var field in site.Value.EnumerateObject())
                    {
                        if(!expected["root"].Contains(field.Name,StringComparer.OrdinalIgnoreCase)) throw new InvalidDataException("فیلد ناشناخته در تنظیمات فعلی؛ ادغام متوقف شد.");
                        if(expected.TryGetValue(field.Name,out var allowed) && field.Value.ValueKind==JsonValueKind.Object)
                            foreach(var child in field.Value.EnumerateObject())
                                if(!allowed.Contains(child.Name,StringComparer.OrdinalIgnoreCase))throw new InvalidDataException("فیلد ناشناخته در تنظیمات فعلی؛ ادغام متوقف شد.");
                    }
                }
            }
            var staged=Sites.ToDictionary(p=>p.Key,p=>Clone(p.Value),StringComparer.OrdinalIgnoreCase);
            var changes=new Dictionary<string,string[]>(StringComparer.OrdinalIgnoreCase);
            foreach(var (id,old) in legacy)
            {
                ValidateId(id);
                var fields=new List<string>();
                if(!staged.TryGetValue(id,out var target))
                {
                    target=Clone(old);target.Id=id;staged.Add(id,target);fields.Add("site");
                }
                else
                {
                    string Fill(string? current,string? previous,string field)
                    {
                        if (String.IsNullOrWhiteSpace(current) && !String.IsNullOrWhiteSpace(previous)) {fields.Add(field);return previous;}
                        return current ?? "";
                    }
                    target.Name=Fill(target.Name,old.Name,"name");target.Domain=Fill(target.Domain,old.Domain,"domain");
                    target.LocalPath=Fill(target.LocalPath,old.LocalPath,"localPath");target.RemotePath=Fill(target.RemotePath,old.RemotePath,"remotePath");
                    if(target.Ftp==null && old.Ftp!=null) {target.Ftp=old.Ftp;fields.Add("ftp");}
                    else if(target.Ftp!=null && old.Ftp!=null) {target.Ftp.Host=Fill(target.Ftp.Host,old.Ftp.Host,"ftp.host");target.Ftp.User=Fill(target.Ftp.User,old.Ftp.User,"ftp.user");}
                    if(target.Cpanel==null && old.Cpanel!=null) {target.Cpanel=old.Cpanel;fields.Add("cpanel");}
                    else if(target.Cpanel!=null && old.Cpanel!=null) {target.Cpanel.Url=Fill(target.Cpanel.Url,old.Cpanel.Url,"cpanel.url");target.Cpanel.Username=Fill(target.Cpanel.Username,old.Cpanel.Username,"cpanel.username");}
                    if(target.Ssh==null && old.Ssh!=null) {target.Ssh=old.Ssh;fields.Add("ssh");}
                    else if(target.Ssh!=null && old.Ssh!=null) {target.Ssh.Host=Fill(target.Ssh.Host,old.Ssh.Host,"ssh.host");target.Ssh.Username=Fill(target.Ssh.Username,old.Ssh.Username,"ssh.username");target.Ssh.PrivateKeyPath=Fill(target.Ssh.PrivateKeyPath,old.Ssh.PrivateKeyPath,"ssh.privateKeyPath");}
                    if(target.Database==null && old.Database!=null) {target.Database=old.Database;fields.Add("database");}
                    else if(target.Database!=null && old.Database!=null) {target.Database.Host=Fill(target.Database.Host,old.Database.Host,"database.host");target.Database.Name=Fill(target.Database.Name,old.Database.Name,"database.name");target.Database.User=Fill(target.Database.User,old.Database.User,"database.user");}
                    if(target.WordPress==null && old.WordPress!=null) {target.WordPress=old.WordPress;fields.Add("wordpress");}
                    else if(target.WordPress!=null && old.WordPress!=null) {target.WordPress.Url=Fill(target.WordPress.Url,old.WordPress.Url,"wordpress.url");target.WordPress.AdminUser=Fill(target.WordPress.AdminUser,old.WordPress.AdminUser,"wordpress.adminUser");target.WordPress.ApiUrl=Fill(target.WordPress.ApiUrl,old.WordPress.ApiUrl,"wordpress.apiUrl");target.WordPress.Path=Fill(target.WordPress.Path,old.WordPress.Path,"wordpress.path");}
                }
                RefreshCredentialFlags(target);
                if(fields.Count>0)changes.Add(id,fields.ToArray());
            }
            if(changes.Count>0)
            {
                byte[] before=File.ReadAllBytes(_configFile!);
                string digest=Convert.ToHexString(SHA256.HashData(before)).ToLowerInvariant();
                string backupDir=Path.Combine(ActivityLogger.DataRoot,"access","backups","legacy-merge");Directory.CreateDirectory(backupDir);
                string backup=Path.Combine(backupDir,digest+".json");
                if(!File.Exists(backup)) {string tmp=backup+"."+Guid.NewGuid().ToString("N")+".tmp";try{File.WriteAllBytes(tmp,before);File.Move(tmp,backup);}finally{if(File.Exists(tmp))File.Delete(tmp);}}
                if(!File.ReadAllBytes(backup).SequenceEqual(before))throw new IOException("پشتیبان سایت‌ها با نسخهٔ اولیه برابر نیست.");
                if(!File.ReadAllBytes(_configFile!).SequenceEqual(before))throw new IOException("فهرست سایت‌ها هم‌زمان تغییر کرد؛ ادغام متوقف شد.");
                Persist(_configFile!,staged);Sites.Clear();foreach(var pair in staged)Sites.Add(pair.Key,pair.Value);
            }
            return changes;
        }
    }

    public static SiteProfile? GetResolvedSite(string id)
    {
        var site = GetSite(id);
        if (site == null) return null;
        if (site.Ftp != null)
        {
            site.Ftp.Password = WindowsCredentialManager.GetCredential(Target(id, "ftp")).secret;
            site.Ftp.PrivateKeyPassphrase = WindowsCredentialManager.GetCredential(Target(id, "sftp_key_passphrase")).secret;
        }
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
            StoreSecret(site.Ftp?.PrivateKeyPassphrase, site.Id, "sftp_key_passphrase", site.Ftp?.User);
            StoreSecret(site.Cpanel?.ApiToken, site.Id, "cpanel_api", site.Cpanel?.Username);
            StoreSecret(site.Ssh?.Password, site.Id, "ssh", site.Ssh?.Username);
            StoreSecret(site.Database?.Password, site.Id, "db", site.Database?.User);
            if (site.Ftp != null) site.Ftp.Password = null;
            if (site.Ftp != null) site.Ftp.PrivateKeyPassphrase = null;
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

    public static bool DeleteSite(string id)
    {
        EnsureConfigured();
        ValidateId(id);
        id = id.ToLowerInvariant();
        lock (Sync)
        {
            if (!Sites.ContainsKey(id)) return false;
            var staged = new Dictionary<string, SiteProfile>(Sites, StringComparer.OrdinalIgnoreCase);
            staged.Remove(id);
            Persist(_configFile!, staged);
            Sites.Remove(id);
            foreach (string kind in new[] { "ftp", "sftp_key_passphrase", "cpanel_api", "ssh", "db" })
                WindowsCredentialManager.DeleteCredential(Target(id, kind));
            string prefix=$"10XAgents:{id}:";
            foreach(var entry in WindowsCredentialManager.ListCredentials(prefix))
                if(entry.TargetName.StartsWith(prefix,StringComparison.OrdinalIgnoreCase))WindowsCredentialManager.DeleteCredential(entry.TargetName);
            ActivityLogger.Log("warn", $"پروفایل سایت {id} و اعتبارنامه‌های متعلق به 10XAgents حذف شد.", id);
            return true;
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
