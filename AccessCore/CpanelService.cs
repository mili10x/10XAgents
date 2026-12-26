using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Authentication;
using System.Text.Json;
using System.Threading.Tasks;

namespace TenXAccess.Core;

public static class CpanelService
{
    private static readonly HttpClient _httpClient;

    static CpanelService()
    {
        var handler = new SocketsHttpHandler
        {
            UseProxy = false,
            AllowAutoRedirect = false,
            ConnectTimeout = TimeSpan.FromSeconds(30),
            ConnectCallback = DirectAccessNetwork.ConnectHttpAsync
        };
        _httpClient = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(60) };
    }

    public static async Task<(bool success, string message, JsonDocument? data)> CallUapiAsync(string siteId, string module, string function, Dictionary<string, string>? parameters = null)
    {
        var site = SiteManager.GetResolvedSite(siteId);
        if (site?.Cpanel == null || string.IsNullOrEmpty(site.Cpanel.Url) || string.IsNullOrEmpty(site.Cpanel.Username))
        {
            return (false, "تنظیمات cPanel برای این سایت ناقص است.", null);
        }

        string baseUrl = site.Cpanel.Url.TrimEnd('/');
        // Older 10xAccess profiles can contain a bare server IP while the host has a
        // valid certificate for the site's domain. Use that domain only when DNS
        // confirms it points to the exact configured IP; TLS still validates it.
        if (Uri.TryCreate(baseUrl, UriKind.Absolute, out var configured) &&
            IPAddress.TryParse(configured.Host, out var configuredIp) &&
            !string.IsNullOrWhiteSpace(site.Domain))
        {
            try
            {
                var addresses = await TransferMeasurement.Remote(() => Dns.GetHostAddressesAsync(site.Domain));
                if (addresses.Any(address => address.Equals(configuredIp)))
                    baseUrl = new UriBuilder(configured) { Host = site.Domain }.Uri.ToString().TrimEnd('/');
            }
            catch { /* Keep the configured endpoint and let normal TLS validation report failure. */ }
        }
        string user = site.Cpanel.Username;
        string token = site.Cpanel.ApiToken ?? "";

        var query = new List<string>();
        if (parameters != null)
        {
            foreach (var (k, v) in parameters)
            {
                query.Add($"{Uri.EscapeDataString(k)}={Uri.EscapeDataString(v)}");
            }
        }
        string queryString = query.Count > 0 ? "?" + string.Join("&", query) : "";
        string url = $"{baseUrl}/execute/{module}/{function}{queryString}";

        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        request.Headers.TryAddWithoutValidation("Authorization", $"cpanel {user}:{token}");

        try
        {
            using var response = await TransferMeasurement.Remote(() => _httpClient.SendAsync(request));
            var bytes = await response.Content.ReadAsByteArrayAsync();
            TransferMeasurement.Received(bytes.LongLength);
            // The UAPI request is a GET with an empty body.
            TransferMeasurement.Sent(0);
            var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            var envelope = doc.RootElement;
            if (!envelope.TryGetProperty("status", out _) && envelope.TryGetProperty("result", out var nested)) envelope = nested;
            if (response.IsSuccessStatusCode && envelope.ValueKind == JsonValueKind.Object && envelope.TryGetProperty("status", out var statusEl) && statusEl.ValueKind == JsonValueKind.Number && statusEl.TryGetInt32(out int status) && status == 1)
            {
                return (true, "درخواست cPanel UAPI با موفقیت اجرا شد.", doc);
            }
            else
            {
                doc.Dispose();
                return (false, $"درخواست cPanel پذیرفته نشد (HTTP {(int)response.StatusCode}).", null);
            }
        }
        catch (Exception ex)
        {
            ActivityLogger.Log("error", $"ارتباط cPanel ناموفق بود ({ex.GetType().Name}).", siteId);
            return (false, ex is HttpRequestException { InnerException: AuthenticationException }
                ? "گواهی TLS این نشانی معتبر نیست؛ URL دامنهٔ معتبر cPanel را در تنظیمات سایت وارد کنید."
                : "ارتباط cPanel ناموفق بود.", null);
        }
    }

    public static async Task<(bool success, string message)> TestConnectionAsync(string siteId)
    {
        var (ok, msg, _) = await CallUapiAsync(siteId, "DomainInfo", "domains_data", new Dictionary<string, string> { ["format"] = "hash" });
        return (ok, msg);
    }
}
