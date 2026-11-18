using System.IO;
using System.Text.Json;
using TenXAccess.Core;

namespace TenXMultiSpace.Services;

// Only labels and Credential Manager target names are persisted here. Never secret values.
public sealed class ApiKeyStore
{
    private sealed class Entry
    {
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
        public string Target { get; set; } = "";
        public string CreatedAt { get; set; } = "";
        public string Provider { get; set; } = "openrouter";
        public string? BaseUrl { get; set; }
        public bool FreeOnly { get; set; } = true;
    }
    private sealed class Registry
    {
        public string? ActiveKeyId { get; set; }
        public List<Entry> Keys { get; set; } = new();
    }
    private readonly object sync = new();
    private readonly string file, prefix, legacyTarget;
    private readonly JsonSerializerOptions json = new() { WriteIndented = true };
    private Registry state;

    public ApiKeyStore(string dataRoot, string prefix = "10XAgents:API:", string legacyTarget = "10XAgents:API:openrouter")
    {
        this.prefix = prefix; this.legacyTarget = legacyTarget;
        file = Path.Combine(Path.GetFullPath(dataRoot), "api-vault.json");
        state = File.Exists(file) ? JsonSerializer.Deserialize<Registry>(File.ReadAllText(file), json)
            ?? throw new InvalidDataException("فهرست کلیدها معتبر نیست.") : new Registry();
        if (state.Keys.Any(k => !Guid.TryParse(k.Id, out _) || string.IsNullOrWhiteSpace(k.Name) || k.Name.Length > 80
            || k.Target != prefix + k.Id && k.Target != legacyTarget) || state.Keys.Select(k => k.Id).Distinct().Count() != state.Keys.Count
            || state.ActiveKeyId != null && !state.Keys.Any(k => k.Id == state.ActiveKeyId))
            throw new InvalidDataException("فهرست کلیدها معتبر نیست؛ کلیدها تغییر نکردند.");
        if (!File.Exists(file))
        {
            var legacy = WindowsCredentialManager.ListCredentials(prefix).FirstOrDefault(k => k.TargetName == legacyTarget);
            if (legacy != null)
            {
                var entry = new Entry { Id = Guid.NewGuid().ToString(), Name = "کلید قبلی OpenRouter", Target = legacyTarget,
                    CreatedAt = legacy.LastWritten.ToUniversalTime().ToString("o") };
                state.Keys.Add(entry); state.ActiveKeyId = entry.Id;
            }
            Save();
        }
    }

    private void Save()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        var temp = file + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try { File.WriteAllText(temp, JsonSerializer.Serialize(state, json)); File.Move(temp, file, true); }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }
    private Entry Find(string id) => state.Keys.Find(k => k.Id == id)
        ?? throw new InvalidDataException("کلید انتخاب‌شده در فهرست نیست.");
    private static string Name(string value)
    {
        var name = value.Trim();
        if (name.Length is < 1 or > 80) throw new InvalidDataException("عنوان کلید را وارد کنید؛ حداکثر ۸۰ نویسه.");
        return name;
    }
    public object Status()
    {
        lock (sync)
        {
            var present = WindowsCredentialManager.ListCredentials(prefix).Select(k => k.TargetName).ToHashSet(StringComparer.Ordinal);
            return new { provider = "openrouter", configured = state.Keys.Any(k => k.Id == state.ActiveKeyId && present.Contains(k.Target)),
                activeKeyId = state.ActiveKeyId,
                keys = state.Keys.Select(k => new { id = k.Id, name = k.Name, provider = k.Provider, baseUrl = k.BaseUrl, freeOnly = k.FreeOnly, active = k.Id == state.ActiveKeyId,
                    configured = k.Provider == "cline-cli" || present.Contains(k.Target), createdAt = k.CreatedAt }).ToArray() };
        }
    }
    public string SelectedId(string? id = null)
    {
        lock (sync) return Find(id ?? state.ActiveKeyId ?? "").Id;
    }
    public string ReadSecret(string? id = null)
    {
        lock (sync)
        {
            var entry = Find(id ?? state.ActiveKeyId ?? "");
            var credential = WindowsCredentialManager.GetCredential(entry.Target);
            if (!credential.exists || string.IsNullOrWhiteSpace(credential.secret))
                throw new InvalidDataException("کلید در Windows Credential Manager در دسترس نیست.");
            return credential.secret;
        }
    }
    public (string Provider, string BaseUrl, bool FreeOnly) Connection(string id)
    {
        lock(sync) { var entry=Find(id); return (entry.Provider, entry.Provider switch { "openrouter" => "https://openrouter.ai/api/v1/", "cline-cli" => "", _ => entry.BaseUrl ?? throw new InvalidDataException("آدرس API ثبت نشده است.") }, entry.FreeOnly); }
    }
    public object Add(string name, string key, string provider = "openrouter", string? baseUrl = null, bool freeOnly = true)
    {
        name = Name(name); key = key.Trim();
        if (provider is not ("openrouter" or "cline-cli" or "openai-compatible")) throw new InvalidDataException("نوع سرویس معتبر نیست.");
        if(provider=="openai-compatible") {
            if(!Uri.TryCreate(baseUrl,UriKind.Absolute,out var uri) || (uri.Scheme!="https" && !(uri.Scheme=="http" && uri.IsLoopback)) || uri.UserInfo.Length>0 || uri.Query.Length>0 || uri.Fragment.Length>0) throw new InvalidDataException("آدرس پایهٔ HTTPS معتبر وارد کنید؛ HTTP فقط برای سرویس محلی مجاز است.");
            baseUrl=uri.AbsoluteUri.TrimEnd('/')+"/";
        } else { baseUrl=null; freeOnly=true; }
        if (provider!="cline-cli" && (key.Length is < 1 or > 2048 || key.Any(char.IsWhiteSpace))) throw new InvalidDataException("ساختار کلید API معتبر نیست.");
        lock (sync)
        {
            var entry = new Entry { Id = Guid.NewGuid().ToString(), Name = name, CreatedAt = DateTimeOffset.UtcNow.ToString("o"), Provider=provider, BaseUrl=baseUrl, FreeOnly=freeOnly };
            entry.Target = prefix + entry.Id;
            if (provider!="cline-cli" && !WindowsCredentialManager.SetCredential(entry.Target, provider, key, "10XAgents API: " + entry.Name))
                throw new InvalidDataException("ذخیرهٔ کلید در Windows Credential Manager ناموفق بود.");
            var previous = state.ActiveKeyId;
            state.Keys.Add(entry); state.ActiveKeyId ??= entry.Id;
            try { Save(); }
            catch { state.Keys.Remove(entry); state.ActiveKeyId = previous; if(provider!="cline-cli")WindowsCredentialManager.DeleteCredential(entry.Target); throw; }
            return new { saved = true, id = entry.Id, name = entry.Name, active = state.ActiveKeyId == entry.Id };
        }
    }
    public object Rename(string id, string name)
    {
        name = Name(name);
        lock (sync) { var entry = Find(id); var previous = entry.Name; entry.Name = name;
            try { Save(); } catch { entry.Name = previous; throw; } return new { saved = true, id, name }; }
    }
    public object Select(string id)
    {
        lock (sync) { if(Find(id).Provider!="cline-cli")ReadSecret(id); var previous = state.ActiveKeyId; state.ActiveKeyId = Find(id).Id;
            try { Save(); } catch { state.ActiveKeyId = previous; throw; } return new { selected = true, id }; }
    }
    public object Remove(string id)
    {
        lock (sync)
        {
            var entry = Find(id); var credential = WindowsCredentialManager.GetCredential(entry.Target);
            if (credential.exists && !WindowsCredentialManager.DeleteCredential(entry.Target))
                throw new InvalidDataException("حذف کلید از Windows Credential Manager ناموفق بود.");
            var previous = state.ActiveKeyId; var index = state.Keys.IndexOf(entry); state.Keys.Remove(entry);
            if (state.ActiveKeyId == id) state.ActiveKeyId = null;
            try { Save(); }
            catch { state.Keys.Insert(index, entry); state.ActiveKeyId = previous;
                if (credential.exists) WindowsCredentialManager.SetCredential(entry.Target, credential.userName, credential.secret); throw; }
            return new { removed = true, id };
        }
    }
}
