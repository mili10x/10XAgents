using System;
using System.Text.Json.Serialization;

namespace TenXAccess.Core;

public class SiteFtpConfig
{
    public string? Host { get; set; }
    public int Port { get; set; } = 21;
    public string? User { get; set; }
    public bool Secure { get; set; } = false;
    // Null preserves the pre-selector behavior: Secure=true means explicit FTPS,
    // otherwise FluentFTP auto-detects FTP/explicit FTPS.
    public string? Protocol { get; set; }
    public string? HostKeySha256 { get; set; }
    public string? PrivateKeyPath { get; set; }

    // Transient password used only during write/transfer, never serialized to disk
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Password { get; set; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? PrivateKeyPassphrase { get; set; }

    public bool HasCredential { get; set; }
    public bool HasPrivateKeyPassphrase { get; set; }
}

public class SiteCpanelConfig
{
    public string? Url { get; set; }
    public string? Username { get; set; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? ApiToken { get; set; }

    public bool HasCredential { get; set; }
}

public class SiteSshConfig
{
    public string? Host { get; set; }
    public int Port { get; set; } = 22;
    public string? Username { get; set; }
    public string? PrivateKeyPath { get; set; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Password { get; set; }

    public bool HasCredential { get; set; }
}

public class SiteDatabaseConfig
{
    public string? Host { get; set; }
    public int Port { get; set; } = 3306;
    public string? Name { get; set; }
    public string? User { get; set; }
    public bool UseWpCli { get; set; } = true;

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Password { get; set; }

    public bool HasCredential { get; set; }
}

public class SiteWordPressConfig
{
    public string? ApiUrl { get; set; }
    public string? Path { get; set; }
    // Older site records also contain these fields; preserve them exactly.
    public string? Url { get; set; }
    public string? AdminUser { get; set; }
}

public class SiteProfile
{
    public string Id { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string Domain { get; set; } = string.Empty;
    public string LocalPath { get; set; } = string.Empty;
    public string RemotePath { get; set; } = "public_html";
    public string Protocol { get; set; } = "ftp";

    public SiteFtpConfig? Ftp { get; set; }
    public SiteCpanelConfig? Cpanel { get; set; }
    public SiteSshConfig? Ssh { get; set; }
    public SiteDatabaseConfig? Database { get; set; }
    public SiteWordPressConfig? WordPress { get; set; }
    public DateTime? UpdatedAt { get; set; } = DateTime.Now;
}
