using System.IO;
using System.Text.Json;

namespace TenXAccess.Core;

public static class SiteMetadata
{
    private static readonly HashSet<string> Privileges = new(StringComparer.Ordinal) {
        "ALL PRIVILEGES", "ALTER", "ALTER ROUTINE", "CREATE", "CREATE ROUTINE", "CREATE TEMPORARY TABLES",
        "CREATE VIEW", "DELETE", "DROP", "EVENT", "EXECUTE", "INDEX", "INSERT", "LOCK TABLES",
        "REFERENCES", "SELECT", "SHOW VIEW", "TRIGGER", "UPDATE", "USAGE"
    };

    // Only these reads may share an approval. Targets come from the owned site
    // registry. Extra account-wide UAPI fields are discarded before IPC.
    public static async Task<object> ReadAsync(SiteProfile site, string operation,
        Func<string,string,Dictionary<string,string>,Task<JsonDocument>> call)
    {
        var parameters = new Dictionary<string,string>();
        string module, function;
        switch (operation)
        {
            case "cpanel.domain" when !string.IsNullOrWhiteSpace(site.Domain):
                module = "DomainInfo"; function = "list_domains"; break;
            case "database.schema" when !string.IsNullOrWhiteSpace(site.Database?.Name):
                module = "Mysql"; function = "list_databases"; break;
            case "database.privileges" when !string.IsNullOrWhiteSpace(site.Database?.Name) && !string.IsNullOrWhiteSpace(site.Database.User):
                module = "Mysql"; function = "get_privileges_on_database";
                parameters.Add("database", site.Database.Name);
                parameters.Add("user", site.Database.User);
                break;
            default: throw new InvalidDataException("This metadata read is unavailable for the registered site.");
        }
        using var response = await call(module, function, parameters);
        var body = response.RootElement;
        if (!body.TryGetProperty("status", out _) && body.TryGetProperty("result", out var result)) body = result;
        if (!body.TryGetProperty("status", out var status) || status.GetInt32() != 1 || !body.TryGetProperty("data", out var data))
            throw new InvalidDataException("Invalid hosting metadata response.");

        if (operation == "cpanel.domain")
        {
            foreach (var type in new[] {"main_domain","addon_domains","sub_domains","parked_domains"})
            {
                if (!data.TryGetProperty(type, out var field)) continue;
                bool matches = field.ValueKind == JsonValueKind.Array
                    ? field.EnumerateArray().Any(domain => string.Equals(domain.GetString(), site.Domain, StringComparison.OrdinalIgnoreCase))
                    : field.ValueKind == JsonValueKind.String && string.Equals(field.GetString(), site.Domain, StringComparison.OrdinalIgnoreCase);
                if (matches) return new { domain = site.Domain, type };
            }
            throw new InvalidDataException("The registered domain was not found in cPanel.");
        }
        if (operation == "database.schema")
        {
            foreach (var entry in data.EnumerateArray())
                if (entry.TryGetProperty("database", out var db) && db.GetString() == site.Database!.Name)
                {
                    long? bytes = entry.TryGetProperty("disk_usage", out var size) && size.ValueKind == JsonValueKind.Number &&
                        size.TryGetInt64(out var count) && count >= 0 ? count : null;
                    return new { schema = site.Database.Name, diskBytes = bytes };
                }
            throw new InvalidDataException("The registered database was not found in cPanel.");
        }
        var grants = data.EnumerateArray().Select(value => value.GetString()).ToArray();
        if (grants.Any(value => value == null || !Privileges.Contains(value)))
            throw new InvalidDataException("Unrecognized database privilege response.");
        return new { schema = site.Database!.Name, user = site.Database.User, privileges = grants };
    }
}
