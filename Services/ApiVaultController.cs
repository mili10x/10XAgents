using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using TenXAccess.Core;

namespace TenXMultiSpace.Services;

// Secrets are owned by the Windows host. The loopback runtime only receives safe metadata.
public static class ApiVaultController
{
    private static ApiKeyStore? store;
    public static void Configure(string dataRoot) => store ??= new ApiKeyStore(dataRoot);
    private static ApiKeyStore Store => store ??= new ApiKeyStore(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "10XAgents"));
    private static readonly HttpClient Client = new(new HttpClientHandler { AllowAutoRedirect = false })
        { Timeout = TimeSpan.FromMinutes(10) };

    private static HttpRequestMessage Request(HttpMethod method, string endpoint, string key, string baseUrl)
    {
        var request = new HttpRequestMessage(method, baseUrl + endpoint);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        request.Headers.Add("X-Title", "10XAgents private API vault");
        return request;
    }

    private static async Task<JObject> SendAsync(HttpRequestMessage request)
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromMinutes(10));
        using (request)
        using (var response = await Client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, deadline.Token))
        {
            if (response.StatusCode == HttpStatusCode.Unauthorized || response.StatusCode == HttpStatusCode.Forbidden)
                throw new InvalidDataException("کلید سرویس پذیرفته نشد (HTTP " + (int)response.StatusCode + ").");
            if (!response.IsSuccessStatusCode)
            {
                var errorBody=await response.Content.ReadAsStringAsync(deadline.Token);
                string detail="";
                try{detail=JObject.Parse(errorBody)["error"]?["message"]?.ToString()??"";}catch(JsonException){}
                var secret=request.Headers.Authorization?.Parameter;
                if(!string.IsNullOrEmpty(secret))detail=detail.Replace(secret,"[redacted]",StringComparison.Ordinal);
                detail=detail.Replace('\r',' ').Replace('\n',' ');
                if(detail.Length>300)detail=detail[..300];
                var retry=response.Headers.RetryAfter?.ToString();
                throw new InvalidDataException("سرویس API پاسخ موفق نداد (HTTP " + (int)response.StatusCode + ")."+(detail.Length>0?" "+detail:"")+(!string.IsNullOrEmpty(retry)?" Retry-After: "+retry:"") );
            }
            var bytes = await response.Content.ReadAsByteArrayAsync(deadline.Token);
            try { return JObject.Parse(Encoding.UTF8.GetString(bytes)); }
            catch (JsonException) { throw new InvalidDataException("پاسخ JSON سرویس معتبر نیست."); }
        }
    }

    private static object RecordChange(object result, string message)
    {
        ActivityLogger.Log("success",message);
        return result;
    }

    public static async Task<object> HandleAsync(string? action, JObject payload)
    {
        if (action == "api_status")
            return Store.Status();

        if (action == "api_save_key")
        {
            return RecordChange(Store.Add(payload["name"]?.ToString() ?? "", payload["key"]?.ToString() ?? "", payload["provider"]?.ToString() ?? "openrouter", payload["baseUrl"]?.ToString(), payload["freeOnly"]?.Value<bool?>() ?? true),"اتصال API ثبت شد.");
        }

        if (action == "api_remove_key")
        {
            return RecordChange(Store.Remove(payload["keyId"]?.ToString() ?? ""),"اتصال API حذف شد.");
        }
        if (action == "api_rename_key") return RecordChange(Store.Rename(payload["keyId"]?.ToString() ?? "", payload["name"]?.ToString() ?? ""),"عنوان اتصال API تغییر کرد.");
        if (action == "api_select_key") return RecordChange(Store.Select(payload["keyId"]?.ToString() ?? ""),"اتصال پیش‌فرض API تغییر کرد.");
        var selectedKeyId = Store.SelectedId(payload["keyId"]?.ToString());
        var connection = Store.Connection(selectedKeyId);
        if(connection.Provider=="cline-cli")
            throw new InvalidDataException("ورود این اتصال در Cline CLI مدیریت می‌شود.");
        var storedKey = Store.ReadSecret(selectedKeyId);
        if (action == "api_test")
        {
            var response = await SendAsync(Request(HttpMethod.Get, connection.Provider=="openrouter"?"key":"models", storedKey, connection.BaseUrl));
            if(connection.Provider!="openrouter")return new {connected=true,provider=connection.Provider,authenticationVerified=false,source="models endpoint; completion auth remains unproven"};
            return new { connected = true, provider = connection.Provider, isFreeTier = response["data"]?["is_free_tier"]?.Value<bool>(),
                limitRemaining=response["data"]?["limit_remaining"]?.Value<decimal?>(),limit=response["data"]?["limit"]?.Value<decimal?>(),rateLimit=response["data"]?["rate_limit"] };
        }
        throw new InvalidDataException("عملیات مخزن API معتبر نیست.");
    }
}
