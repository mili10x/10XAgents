using System;
using System.Collections.Generic;
using Newtonsoft.Json;

namespace TenXMultiSpace.Models
{
    public class IsolatedProfile
    {
        [JsonProperty("id")]
        public string Id { get; set; } = Guid.NewGuid().ToString("N")[..8];

        [JsonProperty("name")]
        public string Name { get; set; } = string.Empty;

        /// <summary>
        /// "codex" | "antigravity" | "antigravity-ide"
        /// </summary>
        [JsonProperty("appKind")]
        public string AppKind { get; set; } = "codex";

        [JsonProperty("colorHex")]
        public string ColorHex { get; set; } = "#6366f1";

        [JsonProperty("accountHint")]
        public string AccountHint { get; set; } = string.Empty;

        [JsonProperty("notes")]
        public string Notes { get; set; } = string.Empty;

        [JsonProperty("defaultWorkspace")]
        public string DefaultWorkspace { get; set; } = @"E:\project-library-v1\projects";

        [JsonProperty("shareSkillsAndMcp")]
        public bool ShareSkillsAndMcp { get; set; } = true;

        [JsonProperty("createdAt")]
        public string CreatedAt { get; set; } = DateTime.Now.ToString("yyyy-MM-dd HH:mm");

        [JsonProperty("lastLaunchedAt")]
        public string? LastLaunchedAt { get; set; }
    }

    public class ProfileRuntimeState
    {
        [JsonProperty("profile")]
        public IsolatedProfile Profile { get; set; } = new();

        [JsonProperty("isRunning")]
        public bool IsRunning { get; set; }

        [JsonProperty("runningPid")]
        public int? RunningPid { get; set; }

        [JsonProperty("memoryMb")]
        public double MemoryMb { get; set; }

        [JsonProperty("detectedEmail")]
        public string DetectedEmail { get; set; } = string.Empty;

        [JsonProperty("detectedPlan")]
        public string DetectedPlan { get; set; } = string.Empty;

        /// <summary>
        /// "logged_in" | "needs_login" | "ready"
        /// </summary>
        [JsonProperty("authStatus")]
        public string AuthStatus { get; set; } = "needs_login";

        [JsonProperty("authSummary")]
        public string AuthSummary { get; set; } = "نیازمند ورود به حساب";

        [JsonProperty("pendingOAuthUrl")]
        public string? PendingOAuthUrl { get; set; }

        [JsonProperty("profileRootPath")]
        public string ProfileRootPath { get; set; } = string.Empty;

        [JsonProperty("hasIsolatedBrowser")]
        public bool HasIsolatedBrowser { get; set; }

        [JsonProperty("quotas")]
        public List<QuotaBucketItem> Quotas { get; set; } = new();

        [JsonProperty("quotaSource")]
        public string QuotaSource { get; set; } = string.Empty;
    }

    public class QuotaBucketItem
    {
        [JsonProperty("id")]
        public string Id { get; set; } = string.Empty;

        [JsonProperty("label")]
        public string Label { get; set; } = string.Empty;

        [JsonProperty("remainingPercent")]
        public int RemainingPercent { get; set; }

        [JsonProperty("usedPercent")]
        public int UsedPercent { get; set; }

        [JsonProperty("resetCountdown")]
        public string ResetCountdown { get; set; } = string.Empty;

        [JsonProperty("resetsAt")]
        public string? ResetsAt { get; set; }
    }

    public class SystemOverviewState
    {
        [JsonProperty("profilesRoot")]
        public string ProfilesRoot { get; set; } = string.Empty;

        [JsonProperty("codexDesktopInstalled")]
        public bool CodexDesktopInstalled { get; set; }

        [JsonProperty("codexExePath")]
        public string CodexExePath { get; set; } = string.Empty;

        [JsonProperty("codexCliPath")]
        public string CodexCliPath { get; set; } = string.Empty;

        [JsonProperty("antigravityInstalled")]
        public bool AntigravityInstalled { get; set; }

        [JsonProperty("antigravityExePath")]
        public string AntigravityExePath { get; set; } = string.Empty;

        [JsonProperty("antigravityIdeInstalled")]
        public bool AntigravityIdeInstalled { get; set; }

        [JsonProperty("antigravityIdeExePath")]
        public string AntigravityIdeExePath { get; set; } = string.Empty;

        [JsonProperty("hostDefaultCodexAccount")]
        public string HostDefaultCodexAccount { get; set; } = string.Empty;

        [JsonProperty("hostDefaultCodexPlan")]
        public string HostDefaultCodexPlan { get; set; } = string.Empty;

        [JsonProperty("hostDefaultAntigravityAccount")]
        public string HostDefaultAntigravityAccount { get; set; } = string.Empty;

        [JsonProperty("hostDefaultAntigravityPlan")]
        public string HostDefaultAntigravityPlan { get; set; } = string.Empty;

        [JsonProperty("hostCodexQuotas")]
        public List<QuotaBucketItem> HostCodexQuotas { get; set; } = new();

        [JsonProperty("hostAntigravityQuotas")]
        public List<QuotaBucketItem> HostAntigravityQuotas { get; set; } = new();

        [JsonProperty("profiles")]
        public List<ProfileRuntimeState> Profiles { get; set; } = new();
    }
}
