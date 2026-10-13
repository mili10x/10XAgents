using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using TenXMultiSpace.Models;

namespace TenXMultiSpace.Services
{
    public class IsolationEngine
    {
        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);

        private const int SW_RESTORE = 9;
        private const string AgyOAuthClientId = "1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com";
        private const string AgyOAuthClientSecret = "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";
        private static readonly Encoding Utf8NoBom = new UTF8Encoding(false);
        private static readonly HttpClient _insecureHttpClient = CreateInsecureHttpClient();
        private static readonly HttpClient _cloudHttpClient = new HttpClient { Timeout = TimeSpan.FromSeconds(7) };

        private readonly string _hostUserProfile;
        private readonly string _hostAppData;
        private readonly string _hostLocalAppData;
        private readonly string _storageRoot;
        private readonly string _profilesDir;
        private readonly string _profilesJsonPath;
        private readonly string _quotaCachePath;
        private readonly ConcurrentDictionary<string, int> _trackedPids = new();
        private readonly ConcurrentDictionary<string, CachedAntigravityQuota> _agyQuotasByEmail = new(StringComparer.OrdinalIgnoreCase);
        private readonly ConcurrentDictionary<string, CachedAntigravityQuota> _agyQuotasByProfileId = new(StringComparer.OrdinalIgnoreCase);
        private readonly ConcurrentDictionary<int, CachedAntigravityQuota> _agyQuotasByPid = new();
        private DateTime _lastAgyProbeUtc = DateTime.MinValue;
        private int _agyProbeInFlight = 0;
        private readonly object _lock = new();
        private (string desktopExe, string cliExe)? _cachedCodexBinaries;

        private sealed class CachedAntigravityQuota
        {
            public string Email { get; set; } = string.Empty;
            public string Tier { get; set; } = string.Empty;
            public string Source { get; set; } = "CloudCode OAuth";
            public List<QuotaBucketItem> Buckets { get; set; } = new();
            public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
        }

        private static HttpClient CreateInsecureHttpClient()
        {
            var handler = new HttpClientHandler
            {
                ServerCertificateCustomValidationCallback = (_, _, _, _) => true
            };
            return new HttpClient(handler)
            {
                Timeout = TimeSpan.FromMilliseconds(2500)
            };
        }

        public IsolationEngine()
        {
            _hostUserProfile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            _hostAppData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            _hostLocalAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);

            string preferredLibraryRoot = @"E:\project-library-v1\projects\21-10X-MultiSpace";
            if (Directory.Exists(@"E:\project-library-v1\projects"))
            {
                _storageRoot = preferredLibraryRoot;
            }
            else
            {
                _storageRoot = Path.Combine(_hostLocalAppData, "10XMultiSpace");
            }

            _profilesDir = Path.Combine(_storageRoot, "profiles");
            _profilesJsonPath = Path.Combine(_storageRoot, "profiles.json");
            _quotaCachePath = Path.Combine(_storageRoot, "quota_cache.json");

            Directory.CreateDirectory(_storageRoot);
            Directory.CreateDirectory(_profilesDir);

            LoadQuotaCacheFromDisk();
            EnsureDefaultProfilesSeeded();
            EnsureAntigravityQuotasFresh();
        }

        public string StorageRoot => _storageRoot;
        public string ProfilesDir => _profilesDir;

        private void EnsureDefaultProfilesSeeded()
        {
            lock (_lock)
            {
                if (File.Exists(_profilesJsonPath))
                    return;

                var defaults = new List<IsolatedProfile>
                {
                    new IsolatedProfile
                    {
                        Id = "codex-acc-1",
                        Name = "Codex — حساب اول (شخصی / اصلی)",
                        AppKind = "codex",
                        ColorHex = "#10b981",
                        AccountHint = "حساب اول ChatGPT / OpenAI",
                        Notes = "ایزوله کامل با CODEX_HOME و دیتابیس مستقل",
                        DefaultWorkspace = @"E:\project-library-v1\projects",
                        ShareSkillsAndMcp = true
                    },
                    new IsolatedProfile
                    {
                        Id = "codex-acc-2",
                        Name = "Codex — حساب دوم (کاری / تیم)",
                        AppKind = "codex",
                        ColorHex = "#06b6d4",
                        AccountHint = "حساب دوم ChatGPT Plus / Team",
                        Notes = "اجرای همزمان در کنار کدکس اول بدون تداخل نشست",
                        DefaultWorkspace = @"E:\project-library-v1\projects",
                        ShareSkillsAndMcp = true
                    },
                    new IsolatedProfile
                    {
                        Id = "agy-acc-1",
                        Name = "Antigravity — حساب اول (گوگل ۱)",
                        AppKind = "antigravity",
                        ColorHex = "#6366f1",
                        AccountHint = "حساب اول Google Workspace / Gmail",
                        Notes = "ایزوله کامل با توکن فایل‌محور و پورت مستقل",
                        DefaultWorkspace = @"E:\project-library-v1\projects",
                        ShareSkillsAndMcp = true
                    },
                    new IsolatedProfile
                    {
                        Id = "agy-acc-2",
                        Name = "Antigravity — حساب دوم (گوگل ۲)",
                        AppKind = "antigravity",
                        ColorHex = "#ec4899",
                        AccountHint = "حساب دوم Google / پروژه مجزا",
                        Notes = "اجرای همزمان در کنار آنتی‌گراویتی اصلی با اسکیل‌های مشترک 10X",
                        DefaultWorkspace = @"E:\project-library-v1\projects",
                        ShareSkillsAndMcp = true
                    }
                };

                SaveProfilesInternal(defaults);
                foreach (var p in defaults)
                {
                    EnsureProfileProvisioned(p);
                }
            }
        }

        public List<IsolatedProfile> LoadProfiles()
        {
            lock (_lock)
            {
                try
                {
                    if (!File.Exists(_profilesJsonPath))
                        return new List<IsolatedProfile>();

                    string json = File.ReadAllText(_profilesJsonPath, Encoding.UTF8);
                    return JsonConvert.DeserializeObject<List<IsolatedProfile>>(json) ?? new List<IsolatedProfile>();
                }
                catch
                {
                    return new List<IsolatedProfile>();
                }
            }
        }

        private void SaveProfilesInternal(List<IsolatedProfile> profiles)
        {
            string json = JsonConvert.SerializeObject(profiles, Formatting.Indented);
            File.WriteAllText(_profilesJsonPath, json, Utf8NoBom);
        }

        public string GetProfileRootPath(string profileId)
        {
            string safeId = Regex.Replace(profileId ?? "default", @"[^a-zA-Z0-9_\-]", "-");
            return Path.Combine(_profilesDir, safeId);
        }

        public (string desktopExe, string cliExe) ResolveCodexBinaries()
        {
            if (_cachedCodexBinaries.HasValue && !string.IsNullOrEmpty(_cachedCodexBinaries.Value.desktopExe))
                return _cachedCodexBinaries.Value;

            string desktopExe = string.Empty;
            string cliExe = string.Empty;

            try
            {
                string windowsApps = @"C:\Program Files\WindowsApps";
                if (Directory.Exists(windowsApps))
                {
                    var dirs = Directory.GetDirectories(windowsApps, "OpenAI.Codex_*")
                        .OrderByDescending(d => Directory.GetLastWriteTimeUtc(d))
                        .ToList();

                    foreach (var dir in dirs)
                    {
                        string candidateGui = Path.Combine(dir, "app", "ChatGPT.exe");
                        string candidateCli = Path.Combine(dir, "app", "resources", "codex.exe");
                        if (File.Exists(candidateGui))
                        {
                            desktopExe = candidateGui;
                            if (File.Exists(candidateCli))
                                cliExe = candidateCli;
                            break;
                        }
                    }
                }
            }
            catch
            {
                // Fallback via PowerShell Appx query if WindowsApps folder listing is restricted
            }

            if (string.IsNullOrEmpty(desktopExe))
            {
                try
                {
                    var psi = new ProcessStartInfo
                    {
                        FileName = "powershell.exe",
                        Arguments = "-NoProfile -Command \"(Get-AppxPackage -Name 'OpenAI.Codex' | Sort-Object Version -Descending | Select-Object -First 1).InstallLocation\"",
                        RedirectStandardOutput = true,
                        UseShellExecute = false,
                        CreateNoWindow = true
                    };
                    using var proc = Process.Start(psi);
                    string loc = proc?.StandardOutput.ReadToEnd().Trim() ?? string.Empty;
                    proc?.WaitForExit(3000);
                    if (!string.IsNullOrEmpty(loc))
                    {
                        string candidateGui = Path.Combine(loc, "app", "ChatGPT.exe");
                        string candidateCli = Path.Combine(loc, "app", "resources", "codex.exe");
                        if (File.Exists(candidateGui))
                            desktopExe = candidateGui;
                        if (File.Exists(candidateCli))
                            cliExe = candidateCli;
                    }
                }
                catch { }
            }

            if (string.IsNullOrEmpty(cliExe))
            {
                string localCodexBins = Path.Combine(_hostLocalAppData, "OpenAI", "Codex", "bin");
                if (Directory.Exists(localCodexBins))
                {
                    var found = Directory.GetFiles(localCodexBins, "codex.exe", SearchOption.AllDirectories)
                        .OrderByDescending(f => File.GetLastWriteTimeUtc(f))
                        .FirstOrDefault();
                    if (!string.IsNullOrEmpty(found))
                        cliExe = found;
                }
            }

            if (!string.IsNullOrEmpty(desktopExe))
            {
                _cachedCodexBinaries = (desktopExe, cliExe);
            }
            return (desktopExe, cliExe);
        }

        public string ResolveAntigravityBinary(bool ideVariant = false)
        {
            if (ideVariant)
            {
                string idePath = Path.Combine(_hostLocalAppData, "Programs", "Antigravity IDE", "Antigravity IDE.exe");
                return File.Exists(idePath) ? idePath : string.Empty;
            }

            string agyPath = Path.Combine(_hostLocalAppData, "Programs", "Antigravity", "Antigravity.exe");
            return File.Exists(agyPath) ? agyPath : string.Empty;
        }

        public string ResolveBrowserBinary()
        {
            string[] candidates =
            {
                @"C:\Program Files\Google\Chrome\Application\chrome.exe",
                @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
                Path.Combine(_hostLocalAppData, @"Google\Chrome\Application\chrome.exe"),
                @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Microsoft\Edge\Application\msedge.exe"
            };
            return candidates.FirstOrDefault(File.Exists) ?? string.Empty;
        }

        public void EnsureProfileProvisioned(IsolatedProfile profile)
        {
            string root = GetProfileRootPath(profile.Id);
            string homeDir = Path.Combine(root, "home");
            string appDataDir = Path.Combine(root, "appdata");
            string browserDir = Path.Combine(root, "browser-profile");

            Directory.CreateDirectory(homeDir);
            Directory.CreateDirectory(appDataDir);
            Directory.CreateDirectory(browserDir);

            if (profile.AppKind == "codex")
            {
                string codexHome = Path.Combine(homeDir, ".codex");
                string codexElectronData = Path.Combine(appDataDir, "Codex");
                Directory.CreateDirectory(codexHome);
                Directory.CreateDirectory(codexElectronData);

                // Seed base config.toml and AGENTS.md from host if not present yet
                string hostCodexHome = Path.Combine(_hostUserProfile, ".codex");
                string targetConfig = Path.Combine(codexHome, "config.toml");
                string hostConfig = Path.Combine(hostCodexHome, "config.toml");
                if (!File.Exists(targetConfig) && File.Exists(hostConfig))
                {
                    try { File.Copy(hostConfig, targetConfig, false); } catch { }
                }

                string targetAgents = Path.Combine(codexHome, "AGENTS.md");
                string hostAgents = Path.Combine(hostCodexHome, "AGENTS.md");
                if (!File.Exists(targetAgents) && File.Exists(hostAgents))
                {
                    try { File.Copy(hostAgents, targetAgents, false); } catch { }
                }

                if (profile.ShareSkillsAndMcp)
                {
                    EnsureDirectoryJunction(Path.Combine(codexHome, "skills"), Path.Combine(hostCodexHome, "skills"));
                    EnsureDirectoryJunction(Path.Combine(codexHome, "rules"), Path.Combine(hostCodexHome, "rules"));
                }
            }
            else
            {
                string geminiRoot = Path.Combine(homeDir, ".gemini");
                string agyDataName = profile.AppKind == "antigravity-ide" ? "antigravity-ide" : "antigravity";
                string agyGeminiDir = Path.Combine(geminiRoot, agyDataName);
                string agyElectronData = Path.Combine(appDataDir, profile.AppKind == "antigravity-ide" ? "Antigravity IDE" : "Antigravity");

                Directory.CreateDirectory(geminiRoot);
                Directory.CreateDirectory(agyGeminiDir);
                Directory.CreateDirectory(agyElectronData);

                // Create keyring-unavailable marker so language_server uses file-based token storage
                try
                {
                    File.WriteAllText(Path.Combine(geminiRoot, "keyring-unavailable"), "1", Utf8NoBom);
                    File.WriteAllText(Path.Combine(agyGeminiDir, "keyring-unavailable"), "1", Utf8NoBom);
                }
                catch { }

                // Pre-seed app_storage.json without BOM so Node.js JSON.parse succeeds and IDE install wizard is skipped
                string appStoragePath = Path.Combine(agyElectronData, "app_storage.json");
                if (!File.Exists(appStoragePath))
                {
                    var initialStorage = new JObject
                    {
                        ["ide-install-wizard-shown"] = "true",
                        ["didAskForNotificationPermission"] = "true",
                        ["runInBackground"] = "false"
                    };
                    File.WriteAllText(appStoragePath, initialStorage.ToString(Formatting.Indented), Utf8NoBom);
                }
                else
                {
                    // Heal any existing UTF-8 BOM in app_storage.json
                    try
                    {
                        byte[] rawBytes = File.ReadAllBytes(appStoragePath);
                        if (rawBytes.Length >= 3 && rawBytes[0] == 0xEF && rawBytes[1] == 0xBB && rawBytes[2] == 0xBF)
                        {
                            string cleanText = Encoding.UTF8.GetString(rawBytes, 3, rawBytes.Length - 3);
                            File.WriteAllText(appStoragePath, cleanText, Utf8NoBom);
                        }
                    }
                    catch { }
                }

                // Seed GEMINI.md and settings.json from host .gemini if not present
                string hostGemini = Path.Combine(_hostUserProfile, ".gemini");
                foreach (string file in new[] { "GEMINI.md", "settings.json", "trustedFolders.json", "projects.json" })
                {
                    string src = Path.Combine(hostGemini, file);
                    string dst = Path.Combine(geminiRoot, file);
                    if (!File.Exists(dst) && File.Exists(src))
                    {
                        try { File.Copy(src, dst, false); } catch { }
                    }
                }

                if (profile.ShareSkillsAndMcp)
                {
                    EnsureDirectoryJunction(Path.Combine(geminiRoot, "config"), Path.Combine(hostGemini, "config"));
                    EnsureDirectoryJunction(Path.Combine(agyGeminiDir, "mcp"), Path.Combine(hostGemini, "antigravity", "mcp"));
                }
            }
        }

        private void EnsureDirectoryJunction(string linkPath, string targetPath)
        {
            try
            {
                if (!Directory.Exists(targetPath))
                    return;

                if (Directory.Exists(linkPath))
                    return;

                string? parent = Path.GetDirectoryName(linkPath);
                if (!string.IsNullOrEmpty(parent))
                    Directory.CreateDirectory(parent);

                var psi = new ProcessStartInfo
                {
                    FileName = "cmd.exe",
                    Arguments = $"/c mklink /J \"{linkPath}\" \"{targetPath}\"",
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true
                };
                using var proc = Process.Start(psi);
                proc?.WaitForExit(3000);
            }
            catch { }
        }

        public SystemOverviewState GetSystemOverview()
        {
            EnsureAntigravityQuotasFresh();

            var (codexGui, codexCli) = ResolveCodexBinaries();
            string agyExe = ResolveAntigravityBinary(false);
            string agyIdeExe = ResolveAntigravityBinary(true);

            string hostCodexDir = Path.Combine(_hostUserProfile, ".codex");
            var hostCodexAuth = InspectCodexAuthFolder(hostCodexDir);
            var hostCodexQuotas = ProbeCodexQuotas(hostCodexDir);

            string hostAgyAccount = InspectHostAntigravityAccount();
            string hostAgyPlan = "Google AI Pro";
            var hostAgyQuotas = new List<QuotaBucketItem>();

            if (_agyQuotasByEmail.TryGetValue(hostAgyAccount, out var matchedHostAgy) ||
                _agyQuotasByEmail.TryGetValue("__latest__", out matchedHostAgy))
            {
                if (!string.IsNullOrWhiteSpace(matchedHostAgy.Email))
                    hostAgyAccount = matchedHostAgy.Email;
                if (!string.IsNullOrWhiteSpace(matchedHostAgy.Tier))
                    hostAgyPlan = matchedHostAgy.Tier;
                hostAgyQuotas = RefreshBucketCountdowns(matchedHostAgy.Buckets);
            }

            var profiles = LoadProfiles();
            var states = new List<ProfileRuntimeState>();

            foreach (var p in profiles)
            {
                var st = BuildProfileRuntimeState(p);
                AttachProfileQuotas(st, hostCodexAuth.email, hostCodexQuotas, hostAgyAccount, hostAgyPlan, hostAgyQuotas);
                states.Add(st);
            }

            return new SystemOverviewState
            {
                ProfilesRoot = _profilesDir,
                CodexDesktopInstalled = !string.IsNullOrEmpty(codexGui),
                CodexExePath = codexGui,
                CodexCliPath = codexCli,
                AntigravityInstalled = !string.IsNullOrEmpty(agyExe),
                AntigravityExePath = agyExe,
                AntigravityIdeInstalled = !string.IsNullOrEmpty(agyIdeExe),
                AntigravityIdeExePath = agyIdeExe,
                HostDefaultCodexAccount = hostCodexAuth.email,
                HostDefaultCodexPlan = hostCodexAuth.plan,
                HostDefaultAntigravityAccount = hostAgyAccount,
                HostDefaultAntigravityPlan = hostAgyPlan,
                HostCodexQuotas = hostCodexQuotas,
                HostAntigravityQuotas = hostAgyQuotas,
                Profiles = states
            };
        }

        private void AttachProfileQuotas(
            ProfileRuntimeState state,
            string hostCodexEmail,
            List<QuotaBucketItem> hostCodexQuotas,
            string hostAgyEmail,
            string hostAgyPlan,
            List<QuotaBucketItem> hostAgyQuotas)
        {
            if (state.Profile.AppKind == "codex")
            {
                string codexHome = Path.Combine(state.ProfileRootPath, "home", ".codex");
                var isolatedQuotas = ProbeCodexQuotas(codexHome);
                if (isolatedQuotas.Count > 0)
                {
                    state.Quotas = isolatedQuotas;
                    state.QuotaSource = "نشست ایزوله پروفایل";
                }
                else if (state.AuthStatus == "logged_in" && hostCodexQuotas.Count > 0 &&
                         (string.IsNullOrWhiteSpace(state.DetectedEmail) ||
                          string.Equals(state.DetectedEmail, hostCodexEmail, StringComparison.OrdinalIgnoreCase)))
                {
                    state.Quotas = RefreshBucketCountdowns(hostCodexQuotas);
                    state.QuotaSource = "سهمیه اکانت متصل";
                }
            }
            else
            {
                CachedAntigravityQuota? matched = null;
                if (state.RunningPid.HasValue && _agyQuotasByPid.TryGetValue(state.RunningPid.Value, out var byPid))
                {
                    matched = byPid;
                }
                else if (!string.IsNullOrWhiteSpace(state.DetectedEmail) &&
                         _agyQuotasByEmail.TryGetValue(state.DetectedEmail, out var byEmail))
                {
                    matched = byEmail;
                }
                else if (_agyQuotasByProfileId.TryGetValue(state.Profile.Id, out var byProfId) ||
                         _agyQuotasByEmail.TryGetValue("profile:" + state.Profile.Id, out byProfId))
                {
                    matched = byProfId;
                }
                else if (!string.IsNullOrWhiteSpace(state.Profile.AccountHint) &&
                         _agyQuotasByEmail.TryGetValue(state.Profile.AccountHint.Trim(), out var byHint))
                {
                    matched = byHint;
                }
                else if (state.AuthStatus == "logged_in" &&
                         _agyQuotasByEmail.TryGetValue("__latest__", out var latest))
                {
                    matched = latest;
                }

                if (matched != null && matched.Buckets.Count > 0)
                {
                    state.Quotas = RefreshBucketCountdowns(matched.Buckets);
                    state.QuotaSource = string.IsNullOrWhiteSpace(matched.Source) ? "CloudCode OAuth" : matched.Source;
                    if (!string.IsNullOrWhiteSpace(matched.Tier))
                        state.DetectedPlan = matched.Tier;
                    if ((string.IsNullOrWhiteSpace(state.DetectedEmail) || state.DetectedEmail == "حساب گوگل متصل") &&
                        !string.IsNullOrWhiteSpace(matched.Email))
                    {
                        state.DetectedEmail = matched.Email;
                    }
                }
                else if (state.AuthStatus == "logged_in" && hostAgyQuotas.Count > 0)
                {
                    state.Quotas = RefreshBucketCountdowns(hostAgyQuotas);
                    state.QuotaSource = "سهمیه اکانت متصل";
                    if (!string.IsNullOrWhiteSpace(hostAgyPlan))
                        state.DetectedPlan = hostAgyPlan;
                }
            }
        }

        private void EnsureAntigravityQuotasFresh()
        {
            if (_lastAgyProbeUtc == DateTime.MinValue || (DateTime.UtcNow - _lastAgyProbeUtc).TotalSeconds >= 12)
            {
                if (Interlocked.CompareExchange(ref _agyProbeInFlight, 1, 0) == 0)
                {
                    System.Threading.Tasks.Task.Run(() =>
                    {
                        try { RefreshAntigravityQuotasInternal(); }
                        finally { Interlocked.Exchange(ref _agyProbeInFlight, 0); }
                    });
                }
            }
        }

        private void RefreshAntigravityQuotasInternal()
        {
            _lastAgyProbeUtc = DateTime.UtcNow;
            bool anyUpdated = false;

            // 1) Probe each isolated Antigravity profile's jetski-standalone-oauth-token in parallel (works even when stopped!)
            try
            {
                var agyProfiles = LoadProfiles().Where(p => p.AppKind != "codex").ToList();
                System.Threading.Tasks.Parallel.ForEach(agyProfiles, p =>
                {
                    try
                    {
                        string root = GetProfileRootPath(p.Id);
                        string tokenPath = Path.Combine(root, "home", ".gemini", "jetski-standalone-oauth-token");
                        string appFolder = p.AppKind == "antigravity-ide" ? "Antigravity IDE" : "Antigravity";
                        string storagePath = Path.Combine(root, "appdata", appFolder, "app_storage.json");

                        string knownEmail = string.Empty;
                        if (File.Exists(storagePath))
                        {
                            try
                            {
                                var stObj = JObject.Parse(File.ReadAllText(storagePath, Encoding.UTF8));
                                knownEmail = stObj["jetski.onboarding.lastLoginUsername"]?.ToString() ?? string.Empty;
                            }
                            catch { }
                        }

                        var cloudQuota = ProbeAntigravityTokenFile(tokenPath, knownEmail);
                        if (cloudQuota != null && cloudQuota.Buckets.Count > 0)
                        {
                            _agyQuotasByProfileId[p.Id] = cloudQuota;
                            _agyQuotasByEmail["profile:" + p.Id] = cloudQuota;
                            if (!string.IsNullOrWhiteSpace(cloudQuota.Email))
                                _agyQuotasByEmail[cloudQuota.Email] = cloudQuota;
                            if (!_agyQuotasByEmail.ContainsKey("__latest__"))
                                _agyQuotasByEmail["__latest__"] = cloudQuota;
                            anyUpdated = true;
                        }
                    }
                    catch { }
                });
            }
            catch { }

            // Also probe host .gemini/jetski-standalone-oauth-token if present
            try
            {
                string hostTokenPath = Path.Combine(_hostUserProfile, ".gemini", "jetski-standalone-oauth-token");
                if (File.Exists(hostTokenPath))
                {
                    var hostCloudQuota = ProbeAntigravityTokenFile(hostTokenPath, InspectHostAntigravityAccount());
                    if (hostCloudQuota != null && hostCloudQuota.Buckets.Count > 0)
                    {
                        if (!string.IsNullOrWhiteSpace(hostCloudQuota.Email))
                            _agyQuotasByEmail[hostCloudQuota.Email] = hostCloudQuota;
                        _agyQuotasByEmail["__latest__"] = hostCloudQuota;
                        anyUpdated = true;
                    }
                }
            }
            catch { }

            // 2) Probe any running local language_server via Connect-RPC (gives Weekly + 5h buckets) using Base64 -EncodedCommand
            try
            {
                string psScript = "Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'language_server*' } | ForEach-Object { $p = $_.ProcessId; $ports = @(Get-NetTCPConnection -OwningProcess $p -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty LocalPort -Unique); [pscustomobject]@{ pid=$p; ppid=$_.ParentProcessId; cmd=$_.CommandLine; ports=$ports } } | ConvertTo-Json -Compress";
                string encoded = Convert.ToBase64String(Encoding.Unicode.GetBytes(psScript));

                var psi = new ProcessStartInfo
                {
                    FileName = "powershell.exe",
                    Arguments = $"-NoProfile -NonInteractive -EncodedCommand {encoded}",
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true
                };

                using var proc = Process.Start(psi);
                if (proc != null)
                {
                    string raw = proc.StandardOutput.ReadToEnd().Trim();
                    proc.WaitForExit(3500);

                    if (!string.IsNullOrWhiteSpace(raw))
                    {
                        var token = JToken.Parse(raw);
                        var items = token is JArray arr ? arr : new JArray(token);

                        foreach (var item in items)
                        {
                            int pid = item["pid"]?.Value<int>() ?? 0;
                            int ppid = item["ppid"]?.Value<int>() ?? 0;
                            string cmd = item["cmd"]?.ToString() ?? string.Empty;
                            var csrfMatch = Regex.Match(cmd, @"--csrf_token\s+([a-fA-F0-9\-]+)", RegexOptions.IgnoreCase);
                            if (!csrfMatch.Success) continue;
                            string csrf = csrfMatch.Groups[1].Value;

                            var portsToken = item["ports"];
                            var ports = new List<int>();
                            if (portsToken is JArray pArr)
                            {
                                foreach (var pt in pArr)
                                {
                                    int pv = pt.Value<int>();
                                    if (pv > 0) ports.Add(pv);
                                }
                            }
                            else if (portsToken != null && int.TryParse(portsToken.ToString(), out int singlePort) && singlePort > 0)
                            {
                                ports.Add(singlePort);
                            }

                            foreach (int port in ports)
                            {
                                var statusJson = PostConnectRpc(port, csrf, "GetUserStatus");
                                var userStatus = statusJson?["userStatus"] as JObject;
                                if (userStatus == null) continue;

                                var summaryJson = PostConnectRpc(port, csrf, "RetrieveUserQuotaSummary");
                                string email = userStatus["email"]?.ToString() ?? string.Empty;
                                string tier = userStatus["userTier"]?["name"]?.ToString()
                                              ?? userStatus["planStatus"]?["planInfo"]?["planName"]?.ToString()
                                              ?? "Google AI Pro";

                                var buckets = ParseAntigravityBuckets(summaryJson, userStatus);
                                if (buckets.Count > 0)
                                {
                                    var cached = new CachedAntigravityQuota
                                    {
                                        Email = email,
                                        Tier = tier,
                                        Source = "LanguageServer RPC",
                                        Buckets = buckets,
                                        UpdatedAtUtc = DateTime.UtcNow
                                    };

                                    if (!string.IsNullOrWhiteSpace(email))
                                        _agyQuotasByEmail[email] = cached;

                                    _agyQuotasByEmail["__latest__"] = cached;
                                    if (pid > 0) _agyQuotasByPid[pid] = cached;
                                    if (ppid > 0) _agyQuotasByPid[ppid] = cached;
                                    anyUpdated = true;
                                }
                                break;
                            }
                        }
                    }
                }
            }
            catch { }

            if (anyUpdated)
                SaveQuotaCacheToDisk();
        }

        private static JObject ParseJsonObject(string json)
        {
            return JsonConvert.DeserializeObject<JObject>(
                json,
                new JsonSerializerSettings { DateParseHandling = DateParseHandling.None }) ?? new JObject();
        }

        private static string? TryRefreshAntigravityToken(string refreshToken, JObject rootObj, JObject tokObj, string tokenFilePath)
        {
            if (string.IsNullOrWhiteSpace(refreshToken))
                return null;
            try
            {
                using var form = new FormUrlEncodedContent(new Dictionary<string, string>
                {
                    ["client_id"] = AgyOAuthClientId,
                    ["client_secret"] = AgyOAuthClientSecret,
                    ["refresh_token"] = refreshToken,
                    ["grant_type"] = "refresh_token"
                });
                using var refreshResp = _cloudHttpClient.PostAsync("https://oauth2.googleapis.com/token", form).GetAwaiter().GetResult();
                if (!refreshResp.IsSuccessStatusCode)
                    return null;

                string refBody = refreshResp.Content.ReadAsStringAsync().GetAwaiter().GetResult();
                var refJson = ParseJsonObject(refBody);
                string? newAccess = refJson["access_token"]?.ToString();
                int expiresIn = refJson["expires_in"]?.Value<int>() ?? 3600;
                if (!string.IsNullOrWhiteSpace(newAccess))
                {
                    tokObj["access_token"] = newAccess;
                    tokObj["expiry"] = DateTimeOffset.UtcNow.AddSeconds(expiresIn).ToString("o");
                    try { File.WriteAllText(tokenFilePath, rootObj.ToString(Formatting.None), Utf8NoBom); } catch { }
                    return newAccess;
                }
            }
            catch { }
            return null;
        }

        private CachedAntigravityQuota? ProbeAntigravityTokenFile(string tokenFilePath, string fallbackEmail)
        {
            try
            {
                if (!File.Exists(tokenFilePath))
                    return null;

                var rootObj = ParseJsonObject(File.ReadAllText(tokenFilePath, Encoding.UTF8));
                var tokObj = rootObj["token"] as JObject;
                if (tokObj == null)
                    return null;

                string accessToken = tokObj["access_token"]?.ToString() ?? string.Empty;
                string refreshToken = tokObj["refresh_token"]?.ToString() ?? string.Empty;
                string expiryStr = tokObj["expiry"]?.ToString() ?? string.Empty;
                string email = fallbackEmail;

                string? idToken = rootObj["id_token"]?.ToString();
                if (string.IsNullOrWhiteSpace(email) && !string.IsNullOrWhiteSpace(idToken))
                {
                    var parts = idToken.Split('.');
                    if (parts.Length >= 2)
                    {
                        try
                        {
                            var payload = ParseJsonObject(DecodeBase64Url(parts[1]));
                            email = payload["email"]?.ToString() ?? fallbackEmail;
                        }
                        catch { }
                    }
                }

                bool needsRefresh = string.IsNullOrWhiteSpace(accessToken);
                if (!needsRefresh && DateTimeOffset.TryParse(expiryStr, System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.RoundtripKind, out var expDto))
                {
                    if (expDto <= DateTimeOffset.UtcNow.AddMinutes(2))
                        needsRefresh = true;
                }

                if (needsRefresh)
                {
                    string? refreshed = TryRefreshAntigravityToken(refreshToken, rootObj, tokObj, tokenFilePath);
                    if (!string.IsNullOrWhiteSpace(refreshed))
                        accessToken = refreshed;
                }

                if (string.IsNullOrWhiteSpace(accessToken))
                    return null;

                // 1) loadCodeAssist (with automatic 401 retry refresh)
                string tier = "Google AI Pro";
                string projectId = "aicode-consumers";
                for (int attempt = 0; attempt < 2; attempt++)
                {
                    using var loadReq = new HttpRequestMessage(HttpMethod.Post, "https://daily-cloudcode-pa.googleapis.com/v1internal:loadCodeAssist");
                    loadReq.Headers.Add("Authorization", $"Bearer {accessToken}");
                    loadReq.Headers.Add("User-Agent", "antigravity");
                    loadReq.Content = new StringContent("{\"metadata\":{\"ideType\":\"ANTIGRAVITY\"}}", Utf8NoBom, "application/json");
                    using var loadResp = _cloudHttpClient.SendAsync(loadReq).GetAwaiter().GetResult();
                    if (loadResp.StatusCode == System.Net.HttpStatusCode.Unauthorized && attempt == 0)
                    {
                        string? refreshed = TryRefreshAntigravityToken(refreshToken, rootObj, tokObj, tokenFilePath);
                        if (!string.IsNullOrWhiteSpace(refreshed))
                        {
                            accessToken = refreshed;
                            continue;
                        }
                        return null;
                    }
                    if (loadResp.IsSuccessStatusCode)
                    {
                        var loadJson = ParseJsonObject(loadResp.Content.ReadAsStringAsync().GetAwaiter().GetResult());
                        tier = loadJson["paidTier"]?["name"]?.ToString()
                               ?? loadJson["currentTier"]?["name"]?.ToString()
                               ?? "Google AI Pro";
                        var projTok = loadJson["cloudaicompanionProject"];
                        if (projTok != null)
                        {
                            projectId = projTok.Type == JTokenType.String
                                ? (projTok.ToString() ?? "aicode-consumers")
                                : (projTok["id"]?.ToString() ?? "aicode-consumers");
                        }
                    }
                    break;
                }

                // 2) fetchAvailableModels
                using var modReq = new HttpRequestMessage(HttpMethod.Post, "https://daily-cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels");
                modReq.Headers.Add("Authorization", $"Bearer {accessToken}");
                modReq.Headers.Add("User-Agent", "antigravity");
                modReq.Content = new StringContent(JsonConvert.SerializeObject(new { project = projectId }), Utf8NoBom, "application/json");

                using var modResp = _cloudHttpClient.SendAsync(modReq).GetAwaiter().GetResult();
                if (!modResp.IsSuccessStatusCode)
                    return null;

                var modJson = ParseJsonObject(modResp.Content.ReadAsStringAsync().GetAwaiter().GetResult());
                var modelsObj = modJson["models"] as JObject;
                if (modelsObj == null)
                    return null;

                var buckets = new List<QuotaBucketItem>();
                var targetModels = new (string key, string label)[]
                {
                    ("gemini-3.1-pro-high", "Gemini 3.1 Pro (5h)"),
                    ("gemini-3-flash", "Gemini 3 Flash (5h)"),
                    ("claude-sonnet-4-6", "Claude Sonnet 4.6"),
                    ("claude-opus-4-6-thinking", "Claude Opus 4.6")
                };

                foreach (var (key, label) in targetModels)
                {
                    var m = modelsObj[key];
                    var qi = m?["quotaInfo"];
                    if (qi == null) continue;
                    double remFrac = qi["remainingFraction"]?.Value<double>() ?? 1.0;
                    int remPct = Math.Clamp((int)Math.Round(remFrac * 100.0), 0, 100);
                    string? resetIso = qi["resetTime"]?.ToString();

                    buckets.Add(new QuotaBucketItem
                    {
                        Id = key,
                        Label = label,
                        RemainingPercent = remPct,
                        UsedPercent = 100 - remPct,
                        ResetsAt = resetIso,
                        ResetCountdown = FormatCountdown(resetIso)
                    });
                }

                if (buckets.Count == 0)
                    return null;

                return new CachedAntigravityQuota
                {
                    Email = email,
                    Tier = tier,
                    Source = "CloudCode OAuth",
                    Buckets = buckets,
                    UpdatedAtUtc = DateTime.UtcNow
                };
            }
            catch
            {
                return null;
            }
        }

        private static JObject? PostConnectRpc(int port, string csrfToken, string method)
        {
            string body = "{\"metadata\":{\"ideName\":\"antigravity\",\"extensionName\":\"antigravity\",\"ideVersion\":\"unknown\",\"locale\":\"en\"}}";
            foreach (string scheme in new[] { "https", "http" })
            {
                try
                {
                    using var req = new HttpRequestMessage(HttpMethod.Post, $"{scheme}://127.0.0.1:{port}/exa.language_server_pb.LanguageServerService/{method}");
                    req.Headers.Add("x-codeium-csrf-token", csrfToken);
                    req.Headers.Add("Connect-Protocol-Version", "1");
                    req.Content = new StringContent(body, Utf8NoBom, "application/json");

                    using var resp = _insecureHttpClient.Send(req);
                    if (!resp.IsSuccessStatusCode) continue;
                    using var sr = new StreamReader(resp.Content.ReadAsStream(), Encoding.UTF8);
                    string text = sr.ReadToEnd();
                    if (!string.IsNullOrWhiteSpace(text))
                        return ParseJsonObject(text);
                }
                catch { }
            }
            return null;
        }

        private static List<QuotaBucketItem> ParseAntigravityBuckets(JObject? summaryJson, JObject userStatus)
        {
            var result = new List<QuotaBucketItem>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            var groups = (summaryJson?["groups"] ?? summaryJson?["response"]?["groups"] ?? summaryJson?["summary"]?["groups"]) as JArray;
            if (groups != null)
            {
                var labelMap = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
                {
                    ["gemini-5h"] = "Gemini (5h Session)",
                    ["gemini-session"] = "Gemini (5h Session)",
                    ["gemini-weekly"] = "Gemini (Weekly)",
                    ["3p-5h"] = "Claude / GPT (5h Session)",
                    ["3p-session"] = "Claude / GPT (5h Session)",
                    ["3p-weekly"] = "Claude / GPT (Weekly)"
                };

                foreach (var g in groups)
                {
                    var bArr = g["buckets"] as JArray;
                    if (bArr == null) continue;
                    foreach (var b in bArr)
                    {
                        string bid = b["bucketId"]?.ToString() ?? b["id"]?.ToString() ?? g["groupId"]?.ToString() ?? string.Empty;
                        if (string.IsNullOrEmpty(bid) || seen.Contains(bid)) continue;
                        seen.Add(bid);

                        double remFrac = b["remainingFraction"]?.Value<double>() ?? 1.0;
                        int remPct = Math.Clamp((int)Math.Round(remFrac * 100.0), 0, 100);
                        string? resetIso = b["resetTime"]?.ToString();

                        result.Add(new QuotaBucketItem
                        {
                            Id = bid,
                            Label = labelMap.TryGetValue(bid, out string? mapped) ? mapped : bid,
                            RemainingPercent = remPct,
                            UsedPercent = 100 - remPct,
                            ResetsAt = resetIso,
                            ResetCountdown = FormatCountdown(resetIso)
                        });
                    }
                }
            }

            if (result.Count == 0)
            {
                var configs = userStatus["cascadeModelConfigData"]?["clientModelConfigs"] as JArray;
                if (configs != null)
                {
                    var preferred = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
                    {
                        "Gemini 3.1 Pro (High)",
                        "Gemini 3.8 Flash (High)",
                        "Claude Sonnet 4.6 (Thinking)",
                        "Claude Opus 4.6 (Thinking)"
                    };

                    foreach (var c in configs)
                    {
                        var qi = c["quotaInfo"];
                        if (qi == null) continue;
                        string label = c["label"]?.ToString() ?? "Model";
                        if (!preferred.Contains(label) || seen.Contains(label)) continue;
                        seen.Add(label);

                        double remFrac = qi["remainingFraction"]?.Value<double>() ?? 1.0;
                        int remPct = Math.Clamp((int)Math.Round(remFrac * 100.0), 0, 100);
                        string? resetIso = qi["resetTime"]?.ToString();

                        result.Add(new QuotaBucketItem
                        {
                            Id = label,
                            Label = label,
                            RemainingPercent = remPct,
                            UsedPercent = 100 - remPct,
                            ResetsAt = resetIso,
                            ResetCountdown = FormatCountdown(resetIso)
                        });
                    }
                }
            }

            return result;
        }

        private List<QuotaBucketItem> ProbeCodexQuotas(string codexHome)
        {
            var list = new List<QuotaBucketItem>();
            try
            {
                string sessionsDir = Path.Combine(codexHome, "sessions");
                if (!Directory.Exists(sessionsDir))
                    return list;

                var files = Directory.EnumerateFiles(sessionsDir, "*.jsonl", SearchOption.AllDirectories)
                    .Select(f => new FileInfo(f))
                    .OrderByDescending(fi => fi.LastWriteTimeUtc)
                    .Take(4)
                    .ToList();

                foreach (var fi in files)
                {
                    using var fs = new FileStream(fi.FullName, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
                    using var sr = new StreamReader(fs, Encoding.UTF8);
                    var lines = new List<string>();
                    string? line;
                    while ((line = sr.ReadLine()) != null)
                    {
                        if (line.Contains("\"rate_limits\"", StringComparison.Ordinal))
                            lines.Add(line);
                    }

                    for (int i = lines.Count - 1; i >= 0; i--)
                    {
                        try
                        {
                            var obj = ParseJsonObject(lines[i]);
                            var rl = obj["payload"]?["rate_limits"] as JObject;
                            if (rl == null) continue;

                            void AddWindow(JObject? win, string fallbackId)
                            {
                                if (win == null || win["used_percent"] == null) return;
                                double used = win["used_percent"]!.Value<double>();
                                int rem = Math.Clamp((int)Math.Round(100.0 - used), 0, 100);
                                int winMins = win["window_minutes"]?.Value<int>() ?? 0;
                                long? resetsUnix = win["resets_at"]?.Value<long>();
                                string? resetIso = resetsUnix.HasValue
                                    ? DateTimeOffset.FromUnixTimeSeconds(resetsUnix.Value).UtcDateTime.ToString("o")
                                    : null;

                                string label = winMins == 300
                                    ? "Codex (5h Session)"
                                    : (winMins == 10080 ? "Codex (Weekly)" : $"Codex ({fallbackId})");

                                list.Add(new QuotaBucketItem
                                {
                                    Id = $"codex-{winMins}",
                                    Label = label,
                                    RemainingPercent = rem,
                                    UsedPercent = 100 - rem,
                                    ResetsAt = resetIso,
                                    ResetCountdown = FormatCountdown(resetIso)
                                });
                            }

                            AddWindow(rl["primary"] as JObject, "Primary");
                            AddWindow(rl["secondary"] as JObject, "Secondary");

                            if (list.Count > 0)
                                return list;
                        }
                        catch { }
                    }
                }
            }
            catch { }
            return list;
        }

        private static List<QuotaBucketItem> RefreshBucketCountdowns(List<QuotaBucketItem> source)
        {
            return source.Select(b => new QuotaBucketItem
            {
                Id = b.Id,
                Label = b.Label,
                RemainingPercent = b.RemainingPercent,
                UsedPercent = b.UsedPercent,
                ResetsAt = b.ResetsAt,
                ResetCountdown = FormatCountdown(b.ResetsAt)
            }).ToList();
        }

        private static string FormatCountdown(string? isoTimestamp)
        {
            if (string.IsNullOrWhiteSpace(isoTimestamp))
                return "نامشخص";

            if (!DateTimeOffset.TryParse(
                    isoTimestamp,
                    System.Globalization.CultureInfo.InvariantCulture,
                    System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal,
                    out var target))
            {
                return "نامشخص";
            }

            var diff = target - DateTimeOffset.UtcNow;
            if (diff.TotalSeconds <= 0)
                return "هم‌اکنون ریست می‌شود";

            int days = (int)diff.TotalDays;
            int hours = diff.Hours;
            int mins = diff.Minutes;

            if (days > 0) return $"{days}d {hours}h";
            if (hours > 0) return $"{hours}h {mins}m";
            return $"{mins}m";
        }

        private void LoadQuotaCacheFromDisk()
        {
            try
            {
                if (!File.Exists(_quotaCachePath)) return;
                string json = File.ReadAllText(_quotaCachePath, Encoding.UTF8);
                var dict = JsonConvert.DeserializeObject<Dictionary<string, CachedAntigravityQuota>>(json);
                if (dict != null)
                {
                    foreach (var kv in dict)
                        _agyQuotasByEmail[kv.Key] = kv.Value;
                }
            }
            catch { }
        }

        private void SaveQuotaCacheToDisk()
        {
            try
            {
                string json = JsonConvert.SerializeObject(_agyQuotasByEmail, Formatting.Indented);
                File.WriteAllText(_quotaCachePath, json, Utf8NoBom);
            }
            catch { }
        }

        private string InspectHostAntigravityAccount()
        {
            try
            {
                string storagePath = Path.Combine(_hostAppData, "Antigravity", "app_storage.json");
                if (File.Exists(storagePath))
                {
                    var obj = JObject.Parse(File.ReadAllText(storagePath, Encoding.UTF8));
                    string? user = obj["jetski.onboarding.lastLoginUsername"]?.ToString();
                    if (!string.IsNullOrWhiteSpace(user))
                        return user;
                }

                string gaPath = Path.Combine(_hostUserProfile, ".gemini", "google_accounts.json");
                if (File.Exists(gaPath))
                {
                    var obj = JObject.Parse(File.ReadAllText(gaPath, Encoding.UTF8));
                    string? active = obj["active"]?.ToString();
                    if (!string.IsNullOrWhiteSpace(active))
                        return active;
                }
            }
            catch { }
            return "Active Windows Session";
        }

        public ProfileRuntimeState BuildProfileRuntimeState(IsolatedProfile profile)
        {
            EnsureProfileProvisioned(profile);
            string root = GetProfileRootPath(profile.Id);
            string homeDir = Path.Combine(root, "home");
            string appDataDir = Path.Combine(root, "appdata");
            string browserDir = Path.Combine(root, "browser-profile");

            var state = new ProfileRuntimeState
            {
                Profile = profile,
                ProfileRootPath = root,
                HasIsolatedBrowser = Directory.Exists(Path.Combine(browserDir, "Default"))
            };

            // Check running process
            var (isRunning, pid, memMb) = CheckProfileProcess(profile.Id, root);
            state.IsRunning = isRunning;
            state.RunningPid = pid;
            state.MemoryMb = Math.Round(memMb, 1);

            if (profile.AppKind == "codex")
            {
                string codexHome = Path.Combine(homeDir, ".codex");
                var (email, plan, loggedIn, summary) = InspectCodexAuthFolder(codexHome);
                state.DetectedEmail = email;
                state.DetectedPlan = plan;
                state.AuthStatus = loggedIn ? "logged_in" : "needs_login";
                state.AuthSummary = summary;
            }
            else
            {
                var (email, plan, loggedIn, summary, pendingUrl) = InspectAntigravityProfile(homeDir, appDataDir, profile.AppKind == "antigravity-ide");
                state.DetectedEmail = email;
                state.DetectedPlan = plan;
                state.AuthStatus = loggedIn ? "logged_in" : "needs_login";
                state.AuthSummary = summary;
                state.PendingOAuthUrl = pendingUrl;
            }

            return state;
        }

        private (string email, string plan, bool loggedIn, string summary) InspectCodexAuthFolder(string codexHome)
        {
            try
            {
                string authPath = Path.Combine(codexHome, "auth.json");
                if (!File.Exists(authPath))
                    return (string.Empty, string.Empty, false, "آماده ورود (Log in with ChatGPT)");

                var authObj = JObject.Parse(File.ReadAllText(authPath, Encoding.UTF8));
                string? idToken = authObj["tokens"]?["id_token"]?.ToString();
                if (!string.IsNullOrWhiteSpace(idToken))
                {
                    var parts = idToken.Split('.');
                    if (parts.Length >= 2)
                    {
                        string payloadJson = DecodeBase64Url(parts[1]);
                        var payload = JObject.Parse(payloadJson);
                        string email = payload["email"]?.ToString() ?? payload["name"]?.ToString() ?? "ChatGPT Account";
                        string plan = payload["https://api.openai.com/auth"]?["chatgpt_plan_type"]?.ToString() ?? "ChatGPT OAuth";
                        return (email, plan.ToUpperInvariant(), true, $"لاگین شده ({email})");
                    }
                }

                string? apiKey = authObj["OPENAI_API_KEY"]?.ToString();
                if (!string.IsNullOrWhiteSpace(apiKey))
                {
                    string masked = apiKey.Length > 10 ? apiKey[..7] + "..." + apiKey[^4..] : "API Key";
                    return (masked, "API KEY", true, $"متصل با کلید API ({masked})");
                }
            }
            catch { }

            return (string.Empty, string.Empty, false, "نیازمند لاگین در پنجره Codex");
        }

        private (string email, string plan, bool loggedIn, string summary, string? pendingUrl) InspectAntigravityProfile(string homeDir, string appDataDir, bool isIde)
        {
            string email = string.Empty;
            string plan = "Google OAuth";
            bool loggedIn = false;
            string? pendingUrl = null;

            try
            {
                string appFolder = isIde ? "Antigravity IDE" : "Antigravity";
                string storagePath = Path.Combine(appDataDir, appFolder, "app_storage.json");
                if (File.Exists(storagePath))
                {
                    var obj = JObject.Parse(File.ReadAllText(storagePath, Encoding.UTF8));
                    string? username = obj["jetski.onboarding.lastLoginUsername"]?.ToString();
                    if (!string.IsNullOrWhiteSpace(username))
                    {
                        email = username;
                        loggedIn = true;
                    }
                }

                string geminiDir = Path.Combine(homeDir, ".gemini");
                string gaPath = Path.Combine(geminiDir, "google_accounts.json");
                if (File.Exists(gaPath))
                {
                    var ga = JObject.Parse(File.ReadAllText(gaPath, Encoding.UTF8));
                    string? active = ga["active"]?.ToString();
                    if (!string.IsNullOrWhiteSpace(active))
                    {
                        email = active;
                        loggedIn = true;
                    }
                }

                string oauthPath = Path.Combine(geminiDir, "oauth_creds.json");
                string standaloneTokenPath = Path.Combine(geminiDir, "jetski-standalone-oauth-token");
                if ((File.Exists(oauthPath) && new FileInfo(oauthPath).Length > 20) ||
                    (File.Exists(standaloneTokenPath) && new FileInfo(standaloneTokenPath).Length > 20))
                {
                    loggedIn = true;
                }

                // Check top-level .gemini/antigravity for file-based token files (never recurse into mcp junction)
                string agySubDir = Path.Combine(geminiDir, isIde ? "antigravity-ide" : "antigravity");
                if (Directory.Exists(agySubDir))
                {
                    var topTokenFiles = Directory.GetFiles(agySubDir, "*token*", SearchOption.TopDirectoryOnly);
                    if (topTokenFiles.Length > 0)
                        loggedIn = true;
                }

                // Check language_server.log for pending OAuth URL
                string lsLogPath = Path.Combine(appDataDir, appFolder, "logs", "language_server.log");
                if (File.Exists(lsLogPath))
                {
                    using var fs = new FileStream(lsLogPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
                    using var sr = new StreamReader(fs, Encoding.UTF8);
                    string logText = sr.ReadToEnd();

                    var urlMatches = Regex.Matches(logText, @"https://accounts\.google\.com/o/oauth2/auth\S+");
                    if (urlMatches.Count > 0 && !loggedIn)
                    {
                        pendingUrl = urlMatches[^1].Value;
                    }
                }
            }
            catch { }

            if (loggedIn)
            {
                string display = string.IsNullOrWhiteSpace(email) ? "حساب گوگل متصل" : email;
                return (display, plan, true, $"لاگین شده ({display})", null);
            }

            return (string.Empty, string.Empty, false, "آماده ورود به حساب گوگل", pendingUrl);
        }

        private static string DecodeBase64Url(string input)
        {
            string s = input.Replace('-', '+').Replace('_', '/');
            switch (s.Length % 4)
            {
                case 2: s += "=="; break;
                case 3: s += "="; break;
            }
            byte[] bytes = Convert.FromBase64String(s);
            return Encoding.UTF8.GetString(bytes);
        }

        private (bool isRunning, int? pid, double memoryMb) CheckProfileProcess(string profileId, string profileRoot)
        {
            string pidFile = Path.Combine(profileRoot, "running.pid");
            int candidatePid = 0;

            if (_trackedPids.TryGetValue(profileId, out int tracked))
            {
                candidatePid = tracked;
            }
            else if (File.Exists(pidFile))
            {
                int.TryParse(File.ReadAllText(pidFile).Trim(), out candidatePid);
            }

            if (candidatePid > 0)
            {
                try
                {
                    var proc = Process.GetProcessById(candidatePid);
                    if (!proc.HasExited)
                    {
                        _trackedPids[profileId] = candidatePid;
                        double memMb = proc.WorkingSet64 / (1024.0 * 1024.0);
                        return (true, candidatePid, memMb);
                    }
                }
                catch { }
            }

            _trackedPids.TryRemove(profileId, out _);
            return (false, null, 0);
        }

        public (bool ok, string message, int? pid) LaunchProfile(string profileId)
        {
            var profiles = LoadProfiles();
            var profile = profiles.FirstOrDefault(p => p.Id == profileId);
            if (profile == null)
                return (false, "پروفایل مورد نظر یافت نشد.", null);

            EnsureProfileProvisioned(profile);

            string root = GetProfileRootPath(profile.Id);
            var (alreadyRunning, existingPid, _) = CheckProfileProcess(profile.Id, root);
            if (alreadyRunning && existingPid.HasValue)
            {
                FocusProfileWindow(profile.Id);
                return (true, $"پروفایل «{profile.Name}» در حال اجراست (PID: {existingPid}) و به جلو آورده شد.", existingPid);
            }

            string homeDir = Path.Combine(root, "home");
            string appDataDir = Path.Combine(root, "appdata");
            string workDir = !string.IsNullOrWhiteSpace(profile.DefaultWorkspace) && Directory.Exists(profile.DefaultWorkspace)
                ? profile.DefaultWorkspace
                : _hostUserProfile;

            var psi = new ProcessStartInfo
            {
                WorkingDirectory = workDir,
                UseShellExecute = false
            };

            if (profile.AppKind == "codex")
            {
                var (desktopExe, cliExe) = ResolveCodexBinaries();
                if (string.IsNullOrEmpty(desktopExe))
                    return (false, "برنامه OpenAI Codex Desktop در سیستم یافت نشد.", null);

                string codexHome = Path.Combine(homeDir, ".codex");
                string codexElectronData = Path.Combine(appDataDir, "Codex");

                psi.FileName = desktopExe;
                psi.Arguments = $"\"--user-data-dir={codexElectronData}\"";
                psi.EnvironmentVariables["CODEX_HOME"] = codexHome;
                psi.EnvironmentVariables["CODEX_ELECTRON_USER_DATA_PATH"] = codexElectronData;
                if (!string.IsNullOrEmpty(cliExe))
                {
                    psi.EnvironmentVariables["CODEX_CLI_PATH"] = cliExe;
                }
            }
            else
            {
                bool isIde = profile.AppKind == "antigravity-ide";
                string agyExe = ResolveAntigravityBinary(isIde);
                if (string.IsNullOrEmpty(agyExe))
                    return (false, $"فایل اجرایی {(isIde ? "Antigravity IDE" : "Antigravity")} یافت نشد.", null);

                string agyElectronData = Path.Combine(appDataDir, isIde ? "Antigravity IDE" : "Antigravity");
                psi.FileName = agyExe;
                psi.Arguments = $"\"--user-data-dir={agyElectronData}\"";

                if (isIde && !string.IsNullOrWhiteSpace(profile.DefaultWorkspace) && Directory.Exists(profile.DefaultWorkspace))
                {
                    string extDir = Path.Combine(homeDir, ".antigravity-extensions");
                    Directory.CreateDirectory(extDir);
                    psi.Arguments += $" \"--extensions-dir={extDir}\" \"{profile.DefaultWorkspace}\"";
                }

                // Isolate home directory & trigger fileTokenStorage via SSH_CONNECTION while keeping real APPDATA/LOCALAPPDATA
                psi.EnvironmentVariables["USERPROFILE"] = homeDir;
                psi.EnvironmentVariables["HOME"] = homeDir;
                psi.EnvironmentVariables["SSH_CONNECTION"] = "127.0.0.1 12345 127.0.0.1 22";
                psi.EnvironmentVariables["APPDATA"] = _hostAppData;
                psi.EnvironmentVariables["LOCALAPPDATA"] = _hostLocalAppData;
            }

            try
            {
                var proc = Process.Start(psi);
                if (proc == null)
                    return (false, "خطا در راه‌اندازی پروسه.", null);

                _trackedPids[profile.Id] = proc.Id;
                File.WriteAllText(Path.Combine(root, "running.pid"), proc.Id.ToString(), Utf8NoBom);

                profile.LastLaunchedAt = DateTime.Now.ToString("yyyy-MM-dd HH:mm");
                SaveProfilesInternal(profiles);

                // Bring the Electron window to foreground as soon as it finishes creating its window
                int launchedPid = proc.Id;
                System.Threading.Tasks.Task.Run(async () =>
                {
                    for (int i = 0; i < 16; i++)
                    {
                        await System.Threading.Tasks.Task.Delay(400);
                        if (BringPidWindowToFront(launchedPid))
                            break;
                    }
                });

                return (true, $"پروفایل ایزوله «{profile.Name}» با موفقیت اجرا شد (PID: {proc.Id}).", proc.Id);
            }
            catch (Exception ex)
            {
                return (false, $"خطا هنگام اجرا: {ex.Message}", null);
            }
        }

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc enumProc, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        private bool BringPidWindowToFront(int targetPid)
        {
            try
            {
                var proc = Process.GetProcessById(targetPid);
                proc.Refresh();
                if (proc.MainWindowHandle != IntPtr.Zero)
                {
                    ShowWindowAsync(proc.MainWindowHandle, IsIconic(proc.MainWindowHandle) ? SW_RESTORE : 1);
                    SetForegroundWindow(proc.MainWindowHandle);
                    return true;
                }

                IntPtr foundHwnd = IntPtr.Zero;
                EnumWindows((hWnd, _) =>
                {
                    GetWindowThreadProcessId(hWnd, out uint winPid);
                    if (winPid == (uint)targetPid && IsWindowVisible(hWnd))
                    {
                        foundHwnd = hWnd;
                        return false;
                    }
                    return true;
                }, IntPtr.Zero);

                if (foundHwnd != IntPtr.Zero)
                {
                    ShowWindowAsync(foundHwnd, IsIconic(foundHwnd) ? SW_RESTORE : 1);
                    SetForegroundWindow(foundHwnd);
                    return true;
                }
            }
            catch { }
            return false;
        }

        public (bool ok, string message) StopProfile(string profileId)
        {
            string root = GetProfileRootPath(profileId);
            var (isRunning, pid, _) = CheckProfileProcess(profileId, root);
            if (!isRunning || !pid.HasValue)
                return (false, "این پروفایل در حال حاضر در حال اجرا نیست.");

            try
            {
                var psi = new ProcessStartInfo
                {
                    FileName = "taskkill.exe",
                    Arguments = $"/PID {pid.Value} /T /F",
                    UseShellExecute = false,
                    CreateNoWindow = true
                };
                using var killProc = Process.Start(psi);
                killProc?.WaitForExit(4000);

                _trackedPids.TryRemove(profileId, out _);
                string pidFile = Path.Combine(root, "running.pid");
                if (File.Exists(pidFile))
                    File.Delete(pidFile);

                return (true, $"پروسه پروفایل (PID: {pid.Value}) به صورت کامل متوقف شد.");
            }
            catch (Exception ex)
            {
                return (false, $"خطا در توقف پروسه: {ex.Message}");
            }
        }

        public (bool ok, string message) FocusProfileWindow(string profileId)
        {
            string root = GetProfileRootPath(profileId);
            var (isRunning, pid, _) = CheckProfileProcess(profileId, root);
            if (!isRunning || !pid.HasValue)
                return (false, "پنجره‌ای برای این پروفایل در حال اجرا نیست.");

            if (BringPidWindowToFront(pid.Value))
                return (true, "پنجره به جلوی صفحه آورده شد.");

            return (false, "پنجره اصلی هنوز آماده نشده یا در System Tray است.");
        }

        public (bool ok, string message) OpenIsolatedTerminal(string profileId)
        {
            var profiles = LoadProfiles();
            var profile = profiles.FirstOrDefault(p => p.Id == profileId);
            if (profile == null)
                return (false, "پروفایل یافت نشد.");

            EnsureProfileProvisioned(profile);
            string root = GetProfileRootPath(profile.Id);
            string homeDir = Path.Combine(root, "home");
            string codexHome = Path.Combine(homeDir, ".codex");
            string workDir = !string.IsNullOrWhiteSpace(profile.DefaultWorkspace) && Directory.Exists(profile.DefaultWorkspace)
                ? profile.DefaultWorkspace
                : _hostUserProfile;

            try
            {
                string promptTitle = $"[10X MultiSpace: {profile.Name}]";
                string initScript = profile.AppKind == "codex"
                    ? $"$env:CODEX_HOME='{codexHome}'; $Host.UI.RawUI.WindowTitle='{promptTitle}'; Write-Host '=== 10X Isolated Codex Terminal ({profile.Name}) ===' -ForegroundColor Cyan; Write-Host 'CODEX_HOME = ' $env:CODEX_HOME -ForegroundColor DarkGray"
                    : $"$env:USERPROFILE='{homeDir}'; $env:HOME='{homeDir}'; $env:SSH_CONNECTION='127.0.0.1 12345 127.0.0.1 22'; $Host.UI.RawUI.WindowTitle='{promptTitle}'; Write-Host '=== 10X Isolated Antigravity/Gemini Terminal ({profile.Name}) ===' -ForegroundColor Magenta; Write-Host 'USERPROFILE = ' $env:USERPROFILE -ForegroundColor DarkGray";

                var psi = new ProcessStartInfo
                {
                    FileName = "powershell.exe",
                    Arguments = $"-NoExit -Command \"{initScript}\"",
                    WorkingDirectory = workDir,
                    UseShellExecute = true
                };
                Process.Start(psi);
                return (true, $"ترمینال ایزوله برای «{profile.Name}» باز شد.");
            }
            catch (Exception ex)
            {
                return (false, $"خطا در باز کردن ترمینال: {ex.Message}");
            }
        }

        public (bool ok, string message) OpenIsolatedBrowser(string profileId, string? targetUrl = null)
        {
            var profiles = LoadProfiles();
            var profile = profiles.FirstOrDefault(p => p.Id == profileId);
            if (profile == null)
                return (false, "پروفایل یافت نشد.");

            EnsureProfileProvisioned(profile);
            string browserExe = ResolveBrowserBinary();
            if (string.IsNullOrEmpty(browserExe))
                return (false, "مرورگر Chrome یا Edge برای اجرای پروفایل ایزوله یافت نشد.");

            string root = GetProfileRootPath(profile.Id);
            string browserDataDir = Path.Combine(root, "browser-profile");
            Directory.CreateDirectory(browserDataDir);

            string url = targetUrl ?? string.Empty;
            if (string.IsNullOrWhiteSpace(url))
            {
                var runtimeState = BuildProfileRuntimeState(profile);
                if (!string.IsNullOrWhiteSpace(runtimeState.PendingOAuthUrl))
                {
                    url = runtimeState.PendingOAuthUrl!;
                }
                else
                {
                    url = profile.AppKind == "codex"
                        ? "https://chatgpt.com"
                        : "https://accounts.google.com";
                }
            }

            try
            {
                var psi = new ProcessStartInfo
                {
                    FileName = browserExe,
                    Arguments = $"\"--user-data-dir={browserDataDir}\" --no-first-run --no-default-browser-check \"{url}\"",
                    UseShellExecute = false
                };
                Process.Start(psi);
                return (true, $"مرورگر ایزوله اختصاصی «{profile.Name}» باز شد. در این مرورگر با اکانت مورد نظر لاگین کنید.");
            }
            catch (Exception ex)
            {
                return (false, $"خطا در باز کردن مرورگر ایزوله: {ex.Message}");
            }
        }

        public (bool ok, string message) StartDirectIsolatedOAuthLogin(string profileId)
        {
            var profiles = LoadProfiles();
            var profile = profiles.FirstOrDefault(p => p.Id == profileId);
            if (profile == null)
                return (false, "پروفایل یافت نشد.");

            EnsureProfileProvisioned(profile);
            string root = GetProfileRootPath(profile.Id);
            string homeDir = Path.Combine(root, "home");

            if (profile.AppKind == "codex")
            {
                var (_, cliExe) = ResolveCodexBinaries();
                if (string.IsNullOrEmpty(cliExe))
                    return OpenIsolatedBrowser(profileId, "https://chatgpt.com");

                string codexHome = Path.Combine(homeDir, ".codex");
                try
                {
                    var psi = new ProcessStartInfo
                    {
                        FileName = cliExe,
                        Arguments = "login",
                        UseShellExecute = false,
                        CreateNoWindow = true,
                        RedirectStandardOutput = true,
                        RedirectStandardError = true
                    };
                    psi.EnvironmentVariables["CODEX_HOME"] = codexHome;
                    psi.EnvironmentVariables["BROWSER"] = "cmd.exe /c echo SKIP_DEFAULT_BROWSER";

                    var loginProc = Process.Start(psi);
                    if (loginProc == null)
                        return OpenIsolatedBrowser(profileId, "https://chatgpt.com");

                    var sb = new StringBuilder();
                    DataReceivedEventHandler handler = (_, e) =>
                    {
                        if (!string.IsNullOrEmpty(e.Data))
                            lock (sb) { sb.AppendLine(e.Data); }
                    };
                    loginProc.OutputDataReceived += handler;
                    loginProc.ErrorDataReceived += handler;
                    loginProc.BeginOutputReadLine();
                    loginProc.BeginErrorReadLine();

                    string? authUrl = null;
                    var sw = Stopwatch.StartNew();
                    while (sw.ElapsedMilliseconds < 4000)
                    {
                        string current;
                        lock (sb) { current = sb.ToString(); }
                        var m = Regex.Match(current, @"https://auth\.openai\.com/\S+");
                        if (m.Success)
                        {
                            authUrl = m.Value.Trim();
                            break;
                        }
                        System.Threading.Thread.Sleep(120);
                    }

                    if (!string.IsNullOrEmpty(authUrl))
                    {
                        OpenIsolatedBrowser(profileId, authUrl);
                        return (true, $"سرور لاگین Codex فعال شد و لینک احراز هویت در مرورگر ایزوله «{profile.Name}» باز گردید. پس از لاگین در مرورگر، اکانت به صورت خودکار متصل می‌شود.");
                    }

                    return OpenIsolatedBrowser(profileId, "https://chatgpt.com");
                }
                catch (Exception ex)
                {
                    return (false, $"خطا در راه‌اندازی لاگین ایزوله Codex: {ex.Message}");
                }
            }
            else
            {
                var state = BuildProfileRuntimeState(profile);
                if (!string.IsNullOrWhiteSpace(state.PendingOAuthUrl))
                {
                    return OpenIsolatedBrowser(profileId, state.PendingOAuthUrl);
                }

                if (!state.IsRunning)
                {
                    LaunchProfile(profileId);
                }
                return OpenIsolatedBrowser(profileId, "https://accounts.google.com");
            }
        }

        public (bool ok, string message) CloneHostAuthToProfile(string profileId)
        {
            var profiles = LoadProfiles();
            var profile = profiles.FirstOrDefault(p => p.Id == profileId);
            if (profile == null)
                return (false, "پروفایل یافت نشد.");

            EnsureProfileProvisioned(profile);
            string root = GetProfileRootPath(profile.Id);
            string homeDir = Path.Combine(root, "home");
            string appDataDir = Path.Combine(root, "appdata");

            try
            {
                if (profile.AppKind == "codex")
                {
                    string hostAuth = Path.Combine(_hostUserProfile, ".codex", "auth.json");
                    if (!File.Exists(hostAuth))
                        return (false, "فایل auth.json در اکانت اصلی ویندوز یافت نشد.");

                    string targetAuth = Path.Combine(homeDir, ".codex", "auth.json");
                    File.Copy(hostAuth, targetAuth, true);
                    return (true, "نشست (auth.json) اکانت فعلی Codex با موفقیت به این پروفایل ایزوله کپی شد.");
                }
                else
                {
                    string hostGemini = Path.Combine(_hostUserProfile, ".gemini");
                    string targetGemini = Path.Combine(homeDir, ".gemini");
                    int copied = 0;

                    foreach (string f in new[] { "oauth_creds.json", "google_accounts.json", "state.json" })
                    {
                        string src = Path.Combine(hostGemini, f);
                        if (File.Exists(src))
                        {
                            File.Copy(src, Path.Combine(targetGemini, f), true);
                            copied++;
                        }
                    }

                    string hostStatePb = Path.Combine(hostGemini, "antigravity", "antigravity_state.pbtxt");
                    string targetStatePb = Path.Combine(targetGemini, profile.AppKind == "antigravity-ide" ? "antigravity-ide" : "antigravity", "antigravity_state.pbtxt");
                    if (File.Exists(hostStatePb))
                    {
                        File.Copy(hostStatePb, targetStatePb, true);
                        copied++;
                    }

                    return copied > 0
                        ? (true, "اطلاعات احراز هویت `.gemini` از اکانت اصلی به این پروفایل کپی شد.")
                        : (false, "فایل توکنی در `.gemini` اکانت اصلی یافت نشد.");
                }
            }
            catch (Exception ex)
            {
                return (false, $"خطا در کپی نشست: {ex.Message}");
            }
        }

        public (bool ok, string message) ClearProfileAuth(string profileId)
        {
            var profiles = LoadProfiles();
            var profile = profiles.FirstOrDefault(p => p.Id == profileId);
            if (profile == null)
                return (false, "پروفایل یافت نشد.");

            StopProfile(profileId);
            string root = GetProfileRootPath(profile.Id);
            string homeDir = Path.Combine(root, "home");
            string appDataDir = Path.Combine(root, "appdata");

            try
            {
                if (profile.AppKind == "codex")
                {
                    string authFile = Path.Combine(homeDir, ".codex", "auth.json");
                    if (File.Exists(authFile))
                        File.Delete(authFile);
                }
                else
                {
                    string geminiDir = Path.Combine(homeDir, ".gemini");
                    foreach (string f in new[] { "jetski-standalone-oauth-token", "oauth_creds.json", "google_accounts.json" })
                    {
                        string p = Path.Combine(geminiDir, f);
                        if (File.Exists(p))
                            File.Delete(p);
                    }

                    string appFolder = profile.AppKind == "antigravity-ide" ? "Antigravity IDE" : "Antigravity";
                    string storagePath = Path.Combine(appDataDir, appFolder, "app_storage.json");
                    if (File.Exists(storagePath))
                    {
                        var obj = JObject.Parse(File.ReadAllText(storagePath, Encoding.UTF8));
                        obj.Remove("jetski.onboarding.lastLoginUsername");
                        File.WriteAllText(storagePath, obj.ToString(Formatting.Indented), Utf8NoBom);
                    }
                }

                return (true, $"نشست لاگین پروفایل «{profile.Name}» ریست شد. اکنون می‌توانید با اکانت جدید وارد شوید.");
            }
            catch (Exception ex)
            {
                return (false, $"خطا در ریست نشست: {ex.Message}");
            }
        }

        public (bool ok, string message, IsolatedProfile? profile) SaveProfile(IsolatedProfile input)
        {
            lock (_lock)
            {
                var profiles = LoadProfiles();
                if (string.IsNullOrWhiteSpace(input.Id))
                {
                    string prefix = input.AppKind == "codex" ? "codex" : "agy";
                    input.Id = $"{prefix}-{Guid.NewGuid().ToString("N")[..6]}";
                }

                var existingIdx = profiles.FindIndex(p => p.Id == input.Id);
                if (existingIdx >= 0)
                {
                    profiles[existingIdx] = input;
                }
                else
                {
                    input.CreatedAt = DateTime.Now.ToString("yyyy-MM-dd HH:mm");
                    profiles.Add(input);
                }

                SaveProfilesInternal(profiles);
                EnsureProfileProvisioned(input);
                return (true, $"پروفایل «{input.Name}» ذخیره و آماده‌سازی شد.", input);
            }
        }

        public (bool ok, string message) DeleteProfile(string profileId, bool deleteDiskData = false)
        {
            lock (_lock)
            {
                StopProfile(profileId);
                var profiles = LoadProfiles();
                var target = profiles.FirstOrDefault(p => p.Id == profileId);
                if (target == null)
                    return (false, "پروفایل یافت نشد.");

                profiles.RemoveAll(p => p.Id == profileId);
                SaveProfilesInternal(profiles);

                if (deleteDiskData)
                {
                    try
                    {
                        string root = GetProfileRootPath(profileId);
                        if (Directory.Exists(root))
                            Directory.Delete(root, true);
                    }
                    catch { }
                }

                return (true, $"پروفایل «{target.Name}» حذف شد.");
            }
        }

        public void OpenProfileFolder(string profileId)
        {
            string root = GetProfileRootPath(profileId);
            Directory.CreateDirectory(root);
            Process.Start(new ProcessStartInfo
            {
                FileName = "explorer.exe",
                Arguments = $"\"{root}\"",
                UseShellExecute = true
            });
        }
    }
}
